'use strict';

/**
 * Orders (TK-004, TK-005, TK-008): reserve quota under row locks, price in minor units, settle (issue tickets),
 * expire/release. Lock order is always  order row -> pass type rows (by id) -> coupon row  so settle/expire/refund
 * never deadlock.
 *
 * Mobile v3 booking (M-09a…h, M-08b, M-10a, M-15f): quote with a discount code, one holder per ticket,
 * pay now (15-minute checkout reservation) or pay later (seats held until event start − 48 h, then auto-cancelled).
 */
const { Op } = require('sequelize');
const { models, sequelize } = require('../../database');
const config = require('../../config');
const C = require('../../shared/constants');
const bus = require('../../shared/bus');
const audit = require('../../shared/services/audit');
const analytics = require('../../shared/services/analytics');
const counter = require('../../shared/services/counter');
const { conflict, notFound, unprocessable } = require('../../shared/errors');
const { pick, requestLanguage } = require('../../shared/i18n');
const forms = require('./form.service');
const tickets = require('./ticket.service');
const coupons = require('./coupon.service');
const consents = require('./consent.service');
const access = require('./access.service');
const { activeProvider } = require('./payments/providers');

const ORDER_TTL_MINUTES = 15;
const HOUR_MS = 3_600_000;
/** An `initiated` gateway attempt older than this is treated as abandoned (M-09g stops showing «processing»). */
const PROCESSING_WINDOW_MS = 30 * 60_000;

const { ORDER_STATUS: O, PAYMENT_MODE: MODE, PAYMENT_ATTEMPT_STATUS: A, REFUND_STATUS: RS } = C;
const SETTLED_STATES = [O.PAID, O.PARTIALLY_REFUNDED, O.REFUNDED];
/** Orders shown on «فعالياتي» (M-08b): something the buyer still holds or still has to pay. */
const LIVE_ORDER_STATES = [O.PENDING, O.PAID, O.PARTIALLY_REFUNDED];
const OPEN_REFUND_STATES = [RS.AWAITING_APPROVAL, RS.GATEWAY_PENDING];

const lockedPasses = (ids, t) => models.PassType.findAll({ where: { id: { [Op.in]: ids } }, order: [['id', 'ASC']], transaction: t, lock: t.LOCK.UPDATE });

/** Human order number shown in the app and e-mails: «TX-48213». */
const orderNumberLabel = (order) => `TX-${order.orderNumber}`;

/** Pay-later deadline: 48 h before the event starts (M-09e). */
const payLaterDueAt = (event) => new Date(new Date(event.startsAt).getTime() - config.commerce.payLaterHoursBeforeEvent * HOUR_MS);
/** The buyer may cancel / ask for a refund until 48 h before the event starts (M-10a, M-10c). */
const refundableUntil = (event) => new Date(new Date(event.startsAt).getTime() - config.commerce.refundWindowHoursBeforeEvent * HOUR_MS);

function payLaterInfo(event, totalMinor, now = new Date()) {
  const dueAt = payLaterDueAt(event);
  const available = totalMinor > 0 && dueAt > now;
  return { available, paymentDueAt: available ? dueAt : null };
}

/**
 * Merge repeated lines of the same pass so quota maths and the order lines stay simple.
 * `holders` ends up with exactly one entry per unit (null = the buyer), in the order the client sent them.
 */
function mergeLines(items) {
  const byPass = new Map();
  for (const it of items) {
    const line = byPass.get(it.passTypeId) || { passTypeId: it.passTypeId, quantity: 0, holders: [] };
    const holders = it.holders || [];
    line.quantity += it.quantity;
    line.holders.push(...holders, ...Array(Math.max(it.quantity - holders.length, 0)).fill(null));
    byPass.set(it.passTypeId, line);
  }
  return [...byPass.values()];
}

/** Why a pass cannot be bought right now (null = purchasable). Shared by the picker and order creation. */
function notPurchasableReason(pass, event, now = new Date()) {
  if (event.status !== C.EVENT_STATUS.OPEN) return 'event_not_open';
  if (pass.allocated) return 'allocated';
  if (pass.applicationRequired) return 'application_required';
  if (pass.status === C.PASS_STATUS.PAUSED) return 'paused';
  if (pass.status !== C.PASS_STATUS.ON_SALE) return pass.status === C.PASS_STATUS.SOLD_OUT ? 'sold_out' : 'not_on_sale';
  if (pass.saleStartsAt && pass.saleStartsAt > now) return 'sale_not_started';
  if (pass.saleEndsAt && pass.saleEndsAt < now) return 'sale_ended';
  if (seatsLeft(pass) === 0) return 'sold_out';
  return null;
}

const seatsLeft = (pass) => (pass.quota === null ? null : Math.max(pass.quota - pass.soldCount - pass.reservedCount, 0));

/** Fees and tax are charged on the discounted amount; with no discount this is the original TK-004 maths. */
function priceOrder(lines, passById, settings, coupon = null) {
  const subtotalMinor = lines.reduce((sum, l) => sum + passById.get(l.passTypeId).priceMinor * l.quantity, 0);
  const discountMinor = coupons.discountFor(coupon, subtotalMinor);
  const net = subtotalMinor - discountMinor;
  const feesMinor = Math.round((net * (Number(settings.feesPercent) || 0)) / 100);
  const taxMinor = Math.round(((net + feesMinor) * (Number(settings.taxPercent) || 0)) / 100);
  return { subtotalMinor, discountMinor, feesMinor, taxMinor, totalMinor: net + feesMinor + taxMinor };
}

function assertPurchasable(lines, passes, event) {
  for (const line of lines) {
    const pass = passes.find((p) => p.id === line.passTypeId);
    if (!pass) throw notFound('Pass type');
    const reason = notPurchasableReason(pass, event);
    if (reason === 'sold_out') throw conflict('This pass is sold out', 'SOLD_OUT', { passTypeId: pass.id });
    if (reason) throw conflict(`This pass cannot be purchased (${reason})`, 'PASS_NOT_PURCHASABLE', { passTypeId: pass.id, reason });
    if (line.quantity > pass.maxPerOrder) throw unprocessable(`At most ${pass.maxPerOrder} per order`, 'QUANTITY_EXCEEDS_LIMIT', { passTypeId: pass.id, max: pass.maxPerOrder });
    const left = seatsLeft(pass);
    if (left !== null && line.quantity > left) throw conflict(`Only ${left} left`, 'SOLD_OUT', { passTypeId: pass.id, available: left });
  }
}

/** Checks shared by the quote and the order: passes of this event, purchasable, one currency. */
function assertOrderable(lines, passes, event) {
  passes.forEach((p) => { if (p.eventId !== event.id) throw notFound('Pass type'); });
  assertPurchasable(lines, passes, event);
  if (new Set(passes.map((p) => p.currency)).size > 1) throw unprocessable('All items in one order must use the same currency', 'MIXED_CURRENCY');
}

async function assertRegistered(event, userId, lines) {
  const required = await Promise.all(lines.map((l) => forms.applicableForm(event.id, l.passTypeId)));
  if (!required.some(Boolean)) return;
  const done = await models.Registration.count({ where: { eventId: event.id, userId, status: C.REGISTRATION_STATUS.COMPLETED } });
  if (!done) throw unprocessable('Complete your registration before buying a ticket', 'REGISTRATION_REQUIRED');
}

/** M-09a / M-09c: price a basket (optionally with a discount code) without reserving anything. */
async function quote(req, { items, couponCode }) {
  const event = req.ctx.event;
  if (event.status !== C.EVENT_STATUS.OPEN) throw conflict('Ticket sales are not open for this event', 'EVENT_NOT_OPEN');
  const lines = mergeLines(items);
  const passes = await models.PassType.findAll({ where: { id: { [Op.in]: lines.map((l) => l.passTypeId) } } });
  assertOrderable(lines, passes, event);
  const coupon = couponCode ? await coupons.findUsable(event.id, couponCode) : null;
  const passById = new Map(passes.map((p) => [p.id, p]));
  const totals = priceOrder(lines, passById, event.settings || {}, coupon);
  const lang = requestLanguage(req, event.defaultLanguage);
  return {
    eventId: event.id,
    lines: lines.map((l) => {
      const pass = passById.get(l.passTypeId);
      return { passTypeId: pass.id, passKey: pass.key, passName: pick(pass.name, lang, event.defaultLanguage).text, unitPriceMinor: pass.priceMinor, quantity: l.quantity, totalMinor: pass.priceMinor * l.quantity };
    }),
    subtotalMinor: totals.subtotalMinor,
    discount: coupons.describe(coupon, totals.discountMinor),
    feesMinor: totals.feesMinor, taxMinor: totals.taxMinor, totalMinor: totals.totalMinor,
    currency: passes[0].currency,
    ticketCount: lines.reduce((n, l) => n + l.quantity, 0),
    payLater: payLaterInfo(event, totals.totalMinor),
  };
}

/** TK-008: reserve quota atomically; a free order is settled in the same transaction. */
async function createOrder(req, { items, companyName, billing, couponCode, showInAttendeeList, paymentMode }, idempotencyKey) {
  const event = req.ctx.event;
  const user = req.user;
  if (event.status !== C.EVENT_STATUS.OPEN) throw conflict('Ticket sales are not open for this event', 'EVENT_NOT_OPEN');
  const lines = mergeLines(items);
  await assertRegistered(event, user.id, lines);

  const result = await sequelize.transaction(async (t) => {
    const passes = await lockedPasses(lines.map((l) => l.passTypeId), t);
    assertOrderable(lines, passes, event);
    const coupon = couponCode ? await coupons.findUsable(event.id, couponCode, t) : null;

    const passById = new Map(passes.map((p) => [p.id, p]));
    const totals = priceOrder(lines, passById, event.settings || {}, coupon);
    const now = new Date();
    const payLater = paymentMode === MODE.PAY_LATER && totals.totalMinor > 0;
    const paymentDueAt = payLater ? payLaterDueAt(event) : null;
    if (payLater && paymentDueAt <= now) {
      throw unprocessable('Pay later is no longer available for this event — pay now to book', 'PAY_LATER_UNAVAILABLE', { paymentDueAt });
    }

    for (const line of lines) await passById.get(line.passTypeId).increment('reservedCount', { by: line.quantity, transaction: t });
    if (coupon) await coupons.redeem(coupon, t);

    const order = await models.Order.create({
      eventId: event.id, orderNumber: await counter.next(`order:${event.id}`, { start: 10001, transaction: t }),
      buyerUserId: user.id, buyerName: user.fullName, buyerEmail: user.email, companyName: companyName || null,
      status: O.PENDING, currency: passes[0].currency, ...totals, billing: billing || {},
      couponId: coupon ? coupon.id : null, couponCode: coupon ? coupon.code : null,
      metadata: coupon ? { coupon: { percentOff: coupon.percentOff, amountOffMinor: coupon.amountOffMinor } } : {},
      paymentMode: payLater ? MODE.PAY_LATER : MODE.PAY_NOW, paymentDueAt,
      // Seats are held until this moment: the pay-later deadline, or the short checkout window.
      idempotencyKey: idempotencyKey || null, expiresAt: payLater ? paymentDueAt : new Date(now.getTime() + ORDER_TTL_MINUTES * 60_000),
    }, { transaction: t });
    const orderItems = await models.OrderItem.bulkCreate(lines.map((l, position) => ({
      orderId: order.id, eventId: event.id, passTypeId: l.passTypeId, quantity: l.quantity, position,
      unitPriceMinor: passById.get(l.passTypeId).priceMinor, totalMinor: passById.get(l.passTypeId).priceMinor * l.quantity, holders: l.holders,
    })), { transaction: t });

    // M-09c «أظهرني في قائمة الحضور»: the buyer's own choice for this event, stored like every other consent.
    if (typeof showInAttendeeList === 'boolean') {
      const changes = await consents.recordDecisions({
        userId: user.id, eventId: event.id, decisions: { [C.CONSENT_PURPOSE.ATTENDEE_LIST]: showInAttendeeList }, source: 'mobile_app', ip: req.ctx.ip, transaction: t,
      });
      consents.announce(t, { event, userId: user.id, changes, req });
    }

    if (order.totalMinor === 0) await settleOrder({ order, items: orderItems, event, buyer: user, transaction: t, provider: 'free' });
    return order;
  });
  return getOwnOrder(req, result.id, event);
}

/**
 * What was really paid for each ticket: the order total (after discount, with fees/tax) shared in proportion to the
 * unit prices, in whole minor units that add up exactly to the total. Returns Map(orderItemId -> [amount per unit]).
 */
function allocatePaid(order, items) {
  const units = items.flatMap((item) => Array.from({ length: item.quantity }, () => ({ itemId: item.id, price: item.unitPriceMinor })));
  const priceSum = units.reduce((n, u) => n + u.price, 0);
  const byItem = new Map(items.map((i) => [i.id, []]));
  if (!priceSum || !order.totalMinor) {
    units.forEach((u) => byItem.get(u.itemId).push(0));
    return byItem;
  }
  const shares = units.map((u, index) => {
    const exact = (order.totalMinor * u.price) / priceSum;
    return { index, amount: Math.floor(exact), rest: exact - Math.floor(exact) };
  });
  let left = order.totalMinor - shares.reduce((n, s) => n + s.amount, 0);
  for (const s of [...shares].sort((a, b) => b.rest - a.rest || a.index - b.index)) {
    if (left <= 0) break;
    s.amount += 1;
    left -= 1;
  }
  units.forEach((u, i) => byItem.get(u.itemId).push(shares[i].amount));
  return byItem;
}

/**
 * Mark a locked pending order paid: reserved -> sold, issue tickets, invoice number (TK-004/TK-005).
 * Callers hold the order row lock; events/analytics fire only after the surrounding transaction commits.
 */
async function settleOrder({ order, items, event, buyer, transaction: t, provider }) {
  const orderItems = items || (await models.OrderItem.findAll({ where: { orderId: order.id }, order: [['position', 'ASC'], ['createdAt', 'ASC'], ['id', 'ASC']], transaction: t }));
  const passes = await lockedPasses(orderItems.map((i) => i.passTypeId), t);
  const byId = new Map(passes.map((p) => [p.id, p]));
  for (const item of orderItems) {
    const pass = byId.get(item.passTypeId);
    await pass.update({ reservedCount: Math.max(pass.reservedCount - item.quantity, 0), soldCount: pass.soldCount + item.quantity }, { transaction: t });
  }
  const paidAt = new Date();
  await order.update({ status: O.PAID, paidAt, provider: provider || order.provider, expiresAt: null, invoiceNumber: `INV-${paidAt.getUTCFullYear()}-${order.orderNumber}` }, { transaction: t });
  const issued = await tickets.issueTicketsForOrder({ order, items: orderItems, event, buyer, transaction: t, paidByItem: allocatePaid(order, orderItems) });
  await audit.record(null, {
    eventId: event.id, organizationId: event.organizationId, actorLabel: 'System', action: 'order.paid', objectType: 'order', objectId: order.id,
    objectLabel: `#${order.orderNumber}`, after: { status: 'paid', totalMinor: order.totalMinor, discountMinor: order.discountMinor, tickets: issued.length }, transaction: t,
  });
  t.afterCommit(() => {
    bus.emit('order.paid', { event, order });
    const meta = { passTypes: orderItems.map((i) => byId.get(i.passTypeId).key), quantity: issued.length, totalMinor: order.totalMinor, currency: order.currency };
    analytics.track(C.ANALYTICS.ORDER_PAID, { eventId: event.id, organizationId: event.organizationId, userId: order.buyerUserId, channel: 'system', metadata: meta });
    for (const ticket of issued) {
      bus.emit('ticket.issued', { event, ticket, order });
      analytics.track(C.ANALYTICS.TICKET_ISSUED, { eventId: event.id, organizationId: event.organizationId, userId: ticket.holderUserId, channel: 'system', metadata: { passTypeId: ticket.passTypeId } });
    }
  });
  return issued;
}

/** Give back what a pending order was holding: pass quota and its coupon redemption (expiry, cancellation, payment failure). */
async function releaseReservation(order, t) {
  const items = await models.OrderItem.findAll({ where: { orderId: order.id }, transaction: t });
  const passes = await lockedPasses(items.map((i) => i.passTypeId), t);
  const byId = new Map(passes.map((p) => [p.id, p]));
  for (const item of items) {
    const pass = byId.get(item.passTypeId);
    await pass.update({ reservedCount: Math.max(pass.reservedCount - item.quantity, 0) }, { transaction: t });
  }
  if (order.couponId) await coupons.release(order.couponId, t);
}

/**
 * Close a pending order without payment and release its quota + coupon. Returns false if it was no longer pending.
 * `req` = the buyer cancelling (audited as that user); without it the entry is written as System.
 * `afterCommit(order)` runs once the change is durable (domain events).
 */
async function closePending(orderId, status, { reason, onlyIfExpired = false, cancelReason = null, action, req = null, where = {}, afterCommit } = {}) {
  return sequelize.transaction(async (t) => {
    const order = await models.Order.findOne({ where: { id: orderId, ...where }, transaction: t, lock: t.LOCK.UPDATE });
    if (!order || order.status !== O.PENDING) return false;
    const deadline = order.paymentMode === MODE.PAY_LATER ? order.paymentDueAt : order.expiresAt;
    if (onlyIfExpired && deadline && deadline > new Date()) return false;
    await releaseReservation(order, t);
    await order.update({ status, cancelReason }, { transaction: t });
    await audit.record(req, {
      eventId: order.eventId, ...(req ? {} : { actorLabel: 'System' }), action: action || `order.${status}`, objectType: 'order', objectId: order.id,
      objectLabel: `#${order.orderNumber}`, before: { status: O.PENDING }, after: { status, cancelReason }, reason, transaction: t,
    });
    if (afterCommit) t.afterCommit(() => afterCommit(order));
    return true;
  });
}

/** Job: pay-now orders past `expiresAt` release their reservations (TK-008). Pay-later orders have their own deadline job. */
async function expirePendingOrders(now = new Date()) {
  const due = await models.Order.findAll({ where: { status: O.PENDING, paymentMode: MODE.PAY_NOW, expiresAt: { [Op.lt]: now } }, attributes: ['id'], limit: 200 });
  let expired = 0;
  for (const { id } of due) {
    if (await closePending(id, O.CANCELLED, { reason: 'reservation expired', cancelReason: C.ORDER_CANCEL_REASON.EXPIRED, onlyIfExpired: true })) expired += 1;
  }
  return expired;
}

const emitWithEvent = (name) => async (order) => {
  const event = await models.Event.findByPk(order.eventId);
  if (event) bus.emit(name, { event, order });
};

/** M-15f: pay-later orders still unpaid at `paymentDueAt` are cancelled; seats and coupon go back on sale. */
async function cancelUnpaidOrders(now = new Date()) {
  const due = await models.Order.findAll({ where: { status: O.PENDING, paymentMode: MODE.PAY_LATER, paymentDueAt: { [Op.lte]: now } }, attributes: ['id'], limit: 200 });
  let cancelled = 0;
  for (const { id } of due) {
    const done = await closePending(id, O.CANCELLED, {
      reason: 'not paid before the payment deadline', cancelReason: C.ORDER_CANCEL_REASON.UNPAID, onlyIfExpired: true, action: 'order.auto_cancelled',
      afterCommit: emitWithEvent('order.auto_cancelled'),
    });
    if (done) cancelled += 1;
  }
  return cancelled;
}

/** M-09e «سنرسل لك تذكيرًا»: raise `order.payment_reminder` once, ~24 h before the pay-later deadline. */
async function sendPaymentReminders(now = new Date()) {
  const until = new Date(now.getTime() + config.commerce.paymentReminderHoursBeforeDue * HOUR_MS);
  const due = await models.Order.findAll({
    where: { status: O.PENDING, paymentMode: MODE.PAY_LATER, paymentReminderSentAt: null, paymentDueAt: { [Op.gt]: now, [Op.lte]: until } }, attributes: ['id'], limit: 200,
  });
  let reminded = 0;
  for (const { id } of due) {
    // Conditional update = the claim: of several API instances only one sends the reminder.
    const [claimed] = await models.Order.update({ paymentReminderSentAt: now }, { where: { id, status: O.PENDING, paymentReminderSentAt: null } });
    if (!claimed) continue;
    await emitWithEvent('order.payment_reminder')(await models.Order.findByPk(id));
    reminded += 1;
  }
  return reminded;
}

/** Job `commerce.cancel-unpaid-orders`. */
async function runUnpaidOrdersJob(now = new Date()) {
  const reminded = await sendPaymentReminders(now);
  const cancelled = await cancelUnpaidOrders(now);
  return { reminded, cancelled };
}

// ── Attendee reads ──────────────────────────────────────────
const ORDER_INCLUDE = () => [
  { model: models.OrderItem, as: 'items', include: [{ model: models.PassType, as: 'passType' }] },
  { model: models.Ticket, as: 'tickets' },
];

async function loadOwnOrder(id, userId) {
  const order = await models.Order.findOne({ where: { id, buyerUserId: userId }, include: ORDER_INCLUDE() });
  if (!order) throw notFound('Order');
  return order;
}

const canPay = (order, now = new Date()) => order.status === O.PENDING && order.totalMinor > 0 && (!order.expiresAt || order.expiresAt > now);

/** Event block of order cards and tickets (M-08b). */
const eventCard = (event, lang) => (event ? {
  id: event.id, name: pick(event.name, lang, event.defaultLanguage).text, startsAt: event.startsAt, endsAt: event.endsAt, timezone: event.timezone,
  venueSummary: event.venueSummary, city: event.city, coverImageUrl: event.coverImageUrl,
} : null);

/** Lines and tickets in the order the buyer entered them (rows from before `position` existed fall back to creation time). */
const byPosition = (a, b) => a.position - b.position || new Date(a.createdAt) - new Date(b.createdAt) || (a.id < b.id ? -1 : 1);

/**
 * Order as its buyer sees it. Tickets of other holders carry name, masked e-mail and delivery status only —
 * never the QR token, and not even the printed code (M-10a «رموز الدخول … تظهر في حساباتهم فقط»).
 */
function serializeOrder(order, { lang, event, viewer }) {
  const fallback = event ? event.defaultLanguage : 'en';
  const passName = new Map((order.items || []).map((i) => [i.passTypeId, i.passType ? pick(i.passType.name, lang, fallback).text : null]));
  const mine = (t) => Boolean(viewer) && (t.holderUserId === viewer.id || t.holderEmail === viewer.email);
  const meta = (order.metadata && order.metadata.coupon) || {};
  return {
    id: order.id, eventId: order.eventId, orderNumber: order.orderNumber, number: orderNumberLabel(order), status: order.status, currency: order.currency,
    subtotalMinor: order.subtotalMinor, discountMinor: order.discountMinor, feesMinor: order.feesMinor, taxMinor: order.taxMinor, totalMinor: order.totalMinor, refundedMinor: order.refundedMinor,
    discount: order.couponCode ? { code: order.couponCode, percentOff: meta.percentOff ?? null, amountMinor: order.discountMinor } : null,
    companyName: order.companyName, invoiceNumber: order.invoiceNumber, paidAt: order.paidAt, expiresAt: order.expiresAt, createdAt: order.createdAt,
    paymentMode: order.paymentMode, paymentDueAt: order.paymentDueAt, canPay: canPay(order), cancelReason: order.cancelReason,
    ticketCount: (order.items || []).reduce((n, i) => n + i.quantity, 0),
    event: eventCard(event, lang),
    items: [...(order.items || [])].sort(byPosition).map((i) => ({
      id: i.id, passTypeId: i.passTypeId, passKey: i.passType ? i.passType.key : null, passName: passName.get(i.passTypeId),
      quantity: i.quantity, unitPriceMinor: i.unitPriceMinor, totalMinor: i.totalMinor,
    })),
    tickets: [...(order.tickets || [])].sort(byPosition).map((t) => ({
      id: t.id, status: t.status, publicCode: mine(t) ? t.publicCode : null, isMine: mine(t),
      holderName: t.holderName, holderEmailMasked: tickets.maskEmail(t.holderEmail), passTypeId: t.passTypeId, passName: passName.get(t.passTypeId) || null,
      delivery: tickets.deliveryOf(t), paidMinor: t.paidMinor,
    })),
  };
}

/** GET /orders/:id — confirmation (M-09d/e), order details (M-10a), auto-cancelled (M-15f). */
async function getOwnOrder(req, id, knownEvent = null) {
  const order = await loadOwnOrder(id, req.user.id);
  const event = knownEvent || (await models.Event.findByPk(order.eventId));
  const base = serializeOrder(order, { lang: requestLanguage(req, event.defaultLanguage), event, viewer: req.user });

  const [refunds, heldHere, listed] = await Promise.all([
    models.Refund.findAll({ where: { orderId: order.id }, order: [['createdAt', 'ASC']] }),
    models.Ticket.count({ where: { eventId: order.eventId, holderUserId: req.user.id, status: { [Op.in]: access.ACTIVE_TICKET_STATUSES } } }),
    models.ConsentRecord.findOne({ where: { userId: req.user.id, eventId: order.eventId, purpose: C.CONSENT_PURPOSE.ATTENDEE_LIST, isCurrent: true } }),
  ]);
  const open = refunds.filter((r) => OPEN_REFUND_STATES.includes(r.status));
  const wholeOrderOpen = open.some((r) => !r.ticketIds.length);
  const requested = new Set(open.flatMap((r) => r.ticketIds));
  const until = refundableUntil(event);
  const ticketRows = base.tickets.map((t) => ({
    ...t,
    refundRequested: wholeOrderOpen || requested.has(t.id),
    canResend: access.ACTIVE_TICKET_STATUSES.includes(t.status) && t.delivery.status !== 'opened',
  }));
  const cancellable = order.status === O.PENDING
    || ([O.PAID, O.PARTIALLY_REFUNDED].includes(order.status) && until > new Date() && ticketRows.some((t) => t.status === C.TICKET_STATUS.ACTIVE && !t.refundRequested));
  return {
    ...base,
    tickets: ticketRows,
    payment: { method: order.paymentMethod, last4: order.cardLast4, paidMinor: SETTLED_STATES.includes(order.status) ? order.totalMinor : 0 },
    refundableUntil: until,
    canCancel: cancellable,
    /** The community module joins the buyer to the event group when a ticket in their name is issued / claimed. */
    joinedEventGroup: heldHere > 0,
    showInAttendeeList: Boolean(listed && listed.granted),
    refundRequests: refunds.map((r) => ({ id: r.id, code: `RF-${String(r.refundNumber).padStart(4, '0')}`, status: r.status, amountMinor: r.amountMinor, ticketIds: r.ticketIds, requestedAt: r.createdAt })),
  };
}

const inWindow = (event, when, now) => !when || !event || (when === 'past' ? event.endsAt < now : event.endsAt >= now);

/**
 * GET /me/orders — «فعالياتي» (M-08b). Returns `{ orders, gifts }`:
 *   orders  what I bought (all of them; with `when`, only pending / paid ones for upcoming or past events)
 *   gifts   live tickets in my name that someone else booked
 */
async function listOwnOrders(req, { eventId, when } = {}) {
  await tickets.claimForUser(req.user);
  const now = new Date();
  const [orders, giftTickets] = await Promise.all([
    models.Order.findAll({
      where: { buyerUserId: req.user.id, ...(eventId ? { eventId } : {}), ...(when ? { status: { [Op.in]: LIVE_ORDER_STATES } } : {}) },
      include: ORDER_INCLUDE(), order: [['createdAt', 'DESC']],
    }),
    models.Ticket.findAll({
      where: { holderUserId: req.user.id, ...(eventId ? { eventId } : {}), status: { [Op.in]: access.ACTIVE_TICKET_STATUSES } },
      include: [
        { model: models.Order, as: 'order', required: true, attributes: ['id', 'buyerUserId', 'buyerName'], where: { buyerUserId: { [Op.ne]: req.user.id } } },
        { model: models.PassType, as: 'passType', attributes: ['id', 'key', 'name', 'gate'] },
      ],
      order: [['issuedAt', 'DESC']],
    }),
  ]);
  const eventIds = [...new Set([...orders.map((o) => o.eventId), ...giftTickets.map((t) => t.eventId)])];
  const events = new Map((await models.Event.findAll({ where: { id: { [Op.in]: eventIds } } })).map((e) => [e.id, e]));
  const langOf = (event) => requestLanguage(req, (event || {}).defaultLanguage);
  const soonest = (a, b) => new Date((events.get(a.eventId) || {}).startsAt || 0) - new Date((events.get(b.eventId) || {}).startsAt || 0);

  const mine = orders.filter((o) => inWindow(events.get(o.eventId), when, now));
  if (when) mine.sort((a, b) => (when === 'past' ? soonest(b, a) : soonest(a, b)));
  return {
    orders: mine.map((o) => serializeOrder(o, { lang: langOf(events.get(o.eventId)), event: events.get(o.eventId), viewer: req.user })),
    gifts: giftTickets.filter((t) => inWindow(events.get(t.eventId), when, now)).map((t) => {
      const event = events.get(t.eventId);
      return {
        ticketId: t.id, status: t.status, event: eventCard(event, langOf(event)),
        passKey: t.passType ? t.passType.key : null, passName: t.passType ? pick(t.passType.name, langOf(event), event ? event.defaultLanguage : 'en').text : null,
        bookedBy: { name: t.order.buyerName },
      };
    }),
  };
}

/** POST /orders/:id/pay — start a gateway checkout for an unpaid, unexpired order the caller owns (M-09f). */
async function startPayment(req, id, { method } = {}) {
  const order = await models.Order.findOne({ where: { id, buyerUserId: req.user.id } });
  if (!order) throw notFound('Order');
  if (order.status !== O.PENDING) throw conflict(`Order is ${order.status}`, 'ORDER_NOT_PAYABLE');
  if (order.expiresAt && order.expiresAt < new Date()) throw conflict('This order has expired', 'ORDER_EXPIRED');
  const provider = activeProvider();
  const checkout = provider.createCheckout(order, { method });
  const attempt = await models.PaymentAttempt.create({
    orderId: order.id, eventId: order.eventId, provider: provider.name, providerTxnId: checkout.providerRef,
    amountMinor: order.totalMinor, currency: order.currency, status: A.INITIATED, method: method || null, correlationId: req.ctx.correlationId,
  });
  await order.update({ provider: provider.name, providerRef: checkout.providerRef, ...(method ? { paymentMethod: method } : {}) });
  return { orderId: order.id, number: orderNumberLabel(order), attemptId: attempt.id, ...checkout, method: method || null, expiresAt: order.expiresAt, paymentDueAt: order.paymentDueAt };
}

const FAILED_ATTEMPTS = [A.FAILED, A.AMOUNT_MISMATCH];

/** M-09h default text when the gateway gives no message of its own. */
const DECLINED_MESSAGE = { en: 'The payment was declined. No amount was charged.', ar: 'رفض البنك العملية. لم يُخصم أي مبلغ من حسابك.' };

/** GET /orders/:id/payment — what the processing / failed screens poll (M-09g, M-09h). */
async function paymentStatus(req, id) {
  const order = await models.Order.findOne({ where: { id, buyerUserId: req.user.id } });
  if (!order) throw notFound('Order');
  // Rejected (forged / replayed) callbacks are not the buyer's attempt and never change what they see.
  const last = await models.PaymentAttempt.findOne({ where: { orderId: order.id, status: { [Op.in]: [A.INITIATED, A.SETTLED, ...FAILED_ATTEMPTS] } }, order: [['createdAt', 'DESC']] });
  const now = new Date();

  let status = 'not_started';
  if (SETTLED_STATES.includes(order.status)) status = 'succeeded';
  else if (order.status === O.FAILED) status = 'failed';
  else if (last && FAILED_ATTEMPTS.includes(last.status)) status = 'failed';
  else if (last && last.status === A.INITIATED && order.status === O.PENDING && now - new Date(last.createdAt) < PROCESSING_WINDOW_MS) status = 'processing';

  const failed = status === 'failed' && last && FAILED_ATTEMPTS.includes(last.status) ? last : null;
  return {
    orderId: order.id, number: orderNumberLabel(order), orderStatus: order.status, status,
    failure: status === 'failed'
      ? { code: (failed && failed.failureCode) || 'payment_failed', message: (failed && failed.failureReason && failed.failureReason !== 'gateway_declined' ? failed.failureReason : null) || DECLINED_MESSAGE[requestLanguage(req, 'en')] || DECLINED_MESSAGE.en }
      : null,
    canRetry: canPay(order, now),
    /** M-09h «حجزك محفوظ»: true while the seats stay reserved for this order. */
    reservationHeld: order.status === O.PENDING,
    method: (last && last.method) || order.paymentMethod || null,
    paymentMode: order.paymentMode, paymentDueAt: order.paymentDueAt, expiresAt: order.expiresAt,
    amountMinor: order.totalMinor, currency: order.currency,
  };
}

module.exports = {
  ORDER_TTL_MINUTES, createOrder, quote, settleOrder, releaseReservation, closePending, expirePendingOrders,
  cancelUnpaidOrders, sendPaymentReminders, runUnpaidOrdersJob,
  getOwnOrder, listOwnOrders, startPayment, paymentStatus, notPurchasableReason, seatsLeft, lockedPasses,
  orderNumberLabel, payLaterDueAt, refundableUntil, allocatePaid,
};
