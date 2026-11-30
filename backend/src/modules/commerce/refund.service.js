'use strict';

/**
 * Refunds (TK-010, CK-008): finance requests -> owner approves -> gateway refunds.
 * On approval the order's tickets become `refunded` IMMEDIATELY (online scans reject them, UAT-22) and the pass
 * quota is returned; the order totals change when the gateway confirms (mock: instantly, real: `refund.succeeded`).
 */
const { Op } = require('sequelize');
const { models, sequelize } = require('../../database');
const C = require('../../shared/constants');
const bus = require('../../shared/bus');
const audit = require('../../shared/services/audit');
const analytics = require('../../shared/services/analytics');
const counter = require('../../shared/services/counter');
const { conflict, notFound, unprocessable } = require('../../shared/errors');
const { parsePagination, buildMeta } = require('../../shared/http');
const tickets = require('./ticket.service');
const { activeProvider } = require('./payments/providers');

const { REFUND_STATUS: RS, ORDER_STATUS: O, TICKET_STATUS: TS } = C;
const OPEN_STATES = [RS.AWAITING_APPROVAL, RS.GATEWAY_PENDING];
const LIVE_TICKETS = [TS.ACTIVE, TS.CHECKED_IN];

const code = (r) => `RF-${String(r.refundNumber).padStart(4, '0')}`;
const step = (req, decision, extra = {}) => ({ step: extra.step || 'owner_approval', decision, actorId: req.user.id, actorLabel: req.user.fullName, at: new Date().toISOString(), ...(extra.by ? { by: extra.by } : {}) });

/**
 * Create the refund request row + audit entry inside the caller's transaction (the order row is already locked).
 * Used by finance (`request`) and by the buyer's own cancellation (cancellation.service, mobile M-10c) — both then
 * wait for the same owner approval.
 */
async function createRequest({ req, event, order, amountMinor, reason, ticketIds, by = null, transaction: t }) {
  const refund = await models.Refund.create({
    eventId: event.id, orderId: order.id, refundNumber: await counter.next(`refund:${event.id}`, { start: 1, transaction: t }),
    amountMinor, currency: order.currency, reason, ticketIds, requestedBy: req.user.id, steps: [step(req, 'requested', { step: 'request', by })],
  }, { transaction: t });
  await audit.record(req, {
    eventId: event.id, organizationId: event.organizationId, action: 'refund.requested', objectType: 'refund', objectId: refund.id, objectLabel: code(refund),
    after: { orderNumber: order.orderNumber, amountMinor, reason, ticketIds, ...(by ? { requestedBy: by } : {}) }, transaction: t,
  });
  return refund;
}

async function findRefund(req, id, t) {
  const refund = await models.Refund.findOne({ where: { id, eventId: req.ctx.event.id }, transaction: t, lock: t ? t.LOCK.UPDATE : undefined });
  if (!refund) throw notFound('Refund');
  return refund;
}

async function request(req, orderId, { amountMinor, reason, ticketIds = [] }) {
  const event = req.ctx.event;
  return sequelize.transaction(async (t) => {
    const order = await models.Order.findOne({ where: { id: orderId, eventId: event.id }, transaction: t, lock: t.LOCK.UPDATE });
    if (!order) throw notFound('Order');
    if (![O.PAID, O.PARTIALLY_REFUNDED].includes(order.status)) throw conflict(`An ${order.status} order cannot be refunded`, 'ORDER_NOT_REFUNDABLE');

    const open = await models.Refund.sum('amountMinor', { where: { orderId: order.id, status: { [Op.in]: OPEN_STATES } }, transaction: t });
    const remaining = order.totalMinor - order.refundedMinor - (open || 0);
    const amount = amountMinor ?? remaining;
    if (amount <= 0 || amount > remaining) throw unprocessable(`Refund must be between 1 and ${remaining}`, 'REFUND_EXCEEDS_REMAINING', { remainingMinor: remaining });
    if (ticketIds.length) {
      const own = await models.Ticket.count({ where: { id: { [Op.in]: ticketIds }, orderId: order.id, eventId: event.id }, transaction: t });
      if (own !== new Set(ticketIds).size) throw unprocessable('Tickets must belong to this order', 'TICKET_NOT_IN_ORDER');
    }
    const refund = await createRequest({ req, event, order, amountMinor: amount, reason, ticketIds, transaction: t });
    return serialize(refund, order);
  });
}

/** Tickets a refund invalidates: the chosen ones, or all of the order when it refunds the full remainder. */
async function ticketsToInvalidate(refund, order, t) {
  const where = { orderId: order.id, eventId: order.eventId, status: { [Op.in]: LIVE_TICKETS } };
  if (refund.ticketIds.length) where.id = { [Op.in]: refund.ticketIds };
  else if (order.refundedMinor + refund.amountMinor < order.totalMinor) return [];
  return models.Ticket.findAll({ where, order: [['id', 'ASC']], transaction: t, lock: t.LOCK.UPDATE });
}

async function invalidateTickets(req, refund, order, t) {
  const list = await ticketsToInvalidate(refund, order, t);
  const perPass = new Map();
  for (const ticket of list) {
    await tickets.changeTicketStatus({ ticket, to: TS.REFUNDED, reasonCode: C.TICKET_REASON.REFUND_APPROVED, note: code(refund), req, event: req.ctx.event, transaction: t });
    perPass.set(ticket.passTypeId, (perPass.get(ticket.passTypeId) || 0) + 1);
  }
  const passes = await models.PassType.findAll({ where: { id: { [Op.in]: [...perPass.keys()] } }, order: [['id', 'ASC']], transaction: t, lock: t.LOCK.UPDATE });
  for (const pass of passes) await pass.update({ soldCount: Math.max(pass.soldCount - perPass.get(pass.id), 0) }, { transaction: t });
  return list.length;
}

/** Gateway confirmed the money moved: update the order totals/status and announce it. */
async function completeRefund(refund, t, req = null) {
  const order = await models.Order.findByPk(refund.orderId, { transaction: t, lock: t.LOCK.UPDATE });
  const refundedMinor = order.refundedMinor + refund.amountMinor;
  await order.update({ refundedMinor, status: refundedMinor >= order.totalMinor ? O.REFUNDED : O.PARTIALLY_REFUNDED }, { transaction: t });
  await refund.update({ status: RS.REFUNDED, currentStep: C.REFUND_STEP.DONE, refundedAt: new Date(), steps: [...refund.steps, { step: 'gateway', decision: 'refunded', actorLabel: 'Payment gateway', at: new Date().toISOString() }] }, { transaction: t });
  const event = await models.Event.findByPk(refund.eventId, { transaction: t });
  await audit.record(req, { eventId: event.id, organizationId: event.organizationId, action: 'refund.completed', objectType: 'refund', objectId: refund.id, objectLabel: code(refund), after: { orderNumber: order.orderNumber, amountMinor: refund.amountMinor, status: order.status }, transaction: t });
  t.afterCommit(() => {
    bus.emit('order.refunded', { event, order, refund });
    analytics.track(C.ANALYTICS.ORDER_REFUNDED, { req, eventId: event.id, organizationId: event.organizationId, userId: order.buyerUserId, channel: 'system', metadata: { amountMinor: refund.amountMinor, currency: refund.currency, full: order.status === O.REFUNDED } });
  });
  return { outcome: 'refunded', orderId: order.id };
}

/** `refund.succeeded` webhook for a gateway-pending refund (idempotent). */
async function finalizeFromGateway(gatewayRef, t) {
  const refund = gatewayRef ? await models.Refund.findOne({ where: { gatewayRef }, transaction: t, lock: t.LOCK.UPDATE }) : null;
  if (!refund) return { outcome: 'refund_not_found' };
  if (refund.status !== RS.GATEWAY_PENDING) return { outcome: 'already_processed', orderId: refund.orderId };
  return completeRefund(refund, t);
}

async function approve(req, id) {
  const approved = await sequelize.transaction(async (t) => {
    const refund = await findRefund(req, id, t);
    if (refund.status !== RS.AWAITING_APPROVAL) throw conflict(`Refund is ${refund.status}`, 'REFUND_NOT_AWAITING_APPROVAL');
    const order = await models.Order.findByPk(refund.orderId, { transaction: t, lock: t.LOCK.UPDATE });
    const invalidated = await invalidateTickets(req, refund, order, t);
    await refund.update({
      status: RS.GATEWAY_PENDING, currentStep: C.REFUND_STEP.GATEWAY, approvedBy: req.user.id, approvedAt: new Date(), steps: [...refund.steps, step(req, 'approved')],
    }, { transaction: t });
    await audit.record(req, { action: 'refund.approved', objectType: 'refund', objectId: refund.id, objectLabel: code(refund), after: { orderNumber: order.orderNumber, amountMinor: refund.amountMinor, ticketsRefunded: invalidated }, transaction: t });
    return { refund, order };
  });

  // The gateway call happens outside the transaction (never hold locks across HTTP).
  const result = await activeProvider().refund({ order: approved.order, amountMinor: approved.refund.amountMinor });
  await sequelize.transaction(async (t) => {
    const refund = await findRefund(req, id, t);
    await refund.update({ gatewayRef: result.gatewayRef || null }, { transaction: t });
    if (result.status === 'succeeded') return completeRefund(refund, t, req);
    if (result.status === 'failed') {
      await refund.update({ status: RS.FAILED, steps: [...refund.steps, { step: 'gateway', decision: 'failed', actorLabel: 'Payment gateway', at: new Date().toISOString() }] }, { transaction: t });
      await audit.record(req, { action: 'refund.failed', result: 'failed', objectType: 'refund', objectId: refund.id, objectLabel: code(refund), transaction: t });
    }
    return null;
  });
  return get(req, id);
}

async function reject(req, id, { note }) {
  await sequelize.transaction(async (t) => {
    const refund = await findRefund(req, id, t);
    if (refund.status !== RS.AWAITING_APPROVAL) throw conflict(`Refund is ${refund.status}`, 'REFUND_NOT_AWAITING_APPROVAL');
    await refund.update({ status: RS.REJECTED, currentStep: C.REFUND_STEP.DONE, rejectedBy: req.user.id, rejectedAt: new Date(), rejectionNote: note || null, steps: [...refund.steps, step(req, 'rejected')] }, { transaction: t });
    await audit.record(req, { action: 'refund.rejected', objectType: 'refund', objectId: refund.id, objectLabel: code(refund), reason: note, transaction: t });
  });
  return get(req, id);
}

function serialize(refund, order, users = new Map()) {
  const name = (id) => (id ? { id, name: (users.get(id) || {}).fullName || null } : null);
  return {
    id: refund.id, refundNumber: refund.refundNumber, refundCode: code(refund), orderId: refund.orderId,
    orderNumber: order ? order.orderNumber : null, buyerName: order ? order.buyerName : null, buyerEmail: order ? order.buyerEmail : null,
    amountMinor: refund.amountMinor, currency: refund.currency, reason: refund.reason, status: refund.status, currentStep: refund.currentStep,
    ticketIds: refund.ticketIds, steps: refund.steps, requestedBy: name(refund.requestedBy), requestedAt: refund.createdAt,
    approvedBy: name(refund.approvedBy), approvedAt: refund.approvedAt, rejectedBy: name(refund.rejectedBy), rejectedAt: refund.rejectedAt,
    rejectionNote: refund.rejectionNote, refundedAt: refund.refundedAt,
  };
}

async function usersById(refunds) {
  const ids = [...new Set(refunds.flatMap((r) => [r.requestedBy, r.approvedBy, r.rejectedBy]).filter(Boolean))];
  const rows = await models.User.findAll({ where: { id: { [Op.in]: ids } }, attributes: ['id', 'fullName'] });
  return new Map(rows.map((u) => [u.id, u]));
}

async function get(req, id) {
  const refund = await findRefund(req, id);
  const order = await models.Order.findByPk(refund.orderId);
  return serialize(refund, order, await usersById([refund]));
}

/** TK-07 list + status counters. */
async function list(req, { status, q, from, to }) {
  const eventId = req.ctx.event.id;
  const pg = parsePagination(req.query);
  const where = { eventId, ...(status ? { status } : {}) };
  if (from || to) where.createdAt = { ...(from ? { [Op.gte]: from } : {}), ...(to ? { [Op.lte]: to } : {}) };
  if (q) {
    const num = /^#?(\d+)$/.exec(q.trim());
    where[Op.and] = [{ [Op.or]: [...(num ? [{ '$order.order_number$': Number(num[1]) }] : []), { '$order.buyer_name$': { [Op.iLike]: `%${q}%` } }, { '$order.buyer_email$': { [Op.iLike]: `%${q}%` } }] }];
  }
  const include = [{ model: models.Order, as: 'order', required: true }];
  const [{ rows, count }, grouped] = await Promise.all([
    models.Refund.findAndCountAll({ where, include, order: [['refundNumber', 'DESC']], limit: pg.limit, offset: pg.offset }),
    models.Refund.findAll({ where: { eventId }, attributes: ['status', [sequelize.fn('COUNT', sequelize.col('id')), 'n']], group: ['status'], raw: true }),
  ]);
  const users = await usersById(rows);
  const counters = Object.fromEntries(Object.values(RS).map((s) => [s, 0]));
  grouped.forEach((g) => { counters[g.status] = Number(g.n); });
  return { rows: rows.map((r) => serialize(r, r.order, users)), meta: buildMeta(pg, count), counters };
}

module.exports = { request, createRequest, approve, reject, list, get, finalizeFromGateway, code, OPEN_STATES };
