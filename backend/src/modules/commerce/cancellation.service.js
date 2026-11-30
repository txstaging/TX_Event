'use strict';

/**
 * Cancel & refund by the BUYER (mobile M-10c).
 *   pending order      -> cancelled at once, seats and coupon released (no money moved)
 *   paid order         -> a refund request for the chosen tickets through the normal refund flow (refund.service):
 *                         it waits for the organizer's approval and only then are the tickets invalidated (TK-010)
 *   tickets that cost nothing (free pass / 100 % coupon) are cancelled at once — there is nothing to refund or approve
 * Allowed for the buyer only, until 48 h before the event starts. Repeating the same call changes nothing.
 * The per-ticket refund is what was really paid for that ticket (`ticket.paidMinor`: after discount, with fees/tax).
 */
const { Op } = require('sequelize');
const { models, sequelize } = require('../../database');
const C = require('../../shared/constants');
const audit = require('../../shared/services/audit');
const { conflict, notFound, unprocessable } = require('../../shared/errors');
const { pick, requestLanguage } = require('../../shared/i18n');
const orders = require('./order.service');
const refunds = require('./refund.service');
const tickets = require('./ticket.service');

const { ORDER_STATUS: O, TICKET_STATUS: TS } = C;
const REFUNDABLE_ORDERS = [O.PAID, O.PARTIALLY_REFUNDED];

async function ownOrder(req, orderId, t = null) {
  const order = await models.Order.findOne({ where: { id: orderId, buyerUserId: req.user.id }, transaction: t, ...(t ? { lock: t.LOCK.UPDATE } : {}) });
  if (!order) throw notFound('Order');
  return order;
}

/**
 * Refund lines for the chosen tickets of a paid order (default: every ticket that can still be cancelled).
 * Throws when the order is not refundable, the window is closed or a ticket is foreign / no longer active.
 */
async function buildQuote(req, order, event, ticketIds, t = null) {
  if (!REFUNDABLE_ORDERS.includes(order.status)) throw conflict(`A ${order.status} order cannot be refunded`, 'ORDER_NOT_REFUNDABLE');
  const until = orders.refundableUntil(event);
  if (until <= new Date()) throw unprocessable('Cancellation closed 48 hours before the event', 'REFUND_WINDOW_CLOSED', { refundableUntil: until });

  const [all, open] = await Promise.all([
    models.Ticket.findAll({ where: { orderId: order.id }, include: [{ model: models.PassType, as: 'passType', attributes: ['id', 'key', 'name'] }], order: [['position', 'ASC'], ['createdAt', 'ASC'], ['id', 'ASC']], transaction: t }),
    models.Refund.findAll({ where: { orderId: order.id, status: { [Op.in]: refunds.OPEN_STATES } }, transaction: t }),
  ]);
  const wholeOrderOpen = open.some((r) => !r.ticketIds.length);
  const requested = new Set(open.flatMap((r) => r.ticketIds));
  const isRequested = (ticket) => wholeOrderOpen || requested.has(ticket.id);

  let chosen;
  if (ticketIds && ticketIds.length) {
    const ids = new Set(ticketIds);
    chosen = all.filter((x) => ids.has(x.id));
    if (chosen.length !== ids.size) throw unprocessable('Tickets must belong to this order', 'TICKET_NOT_IN_ORDER');
    const dead = chosen.find((x) => x.status !== TS.ACTIVE && !isRequested(x));
    if (dead) throw conflict(`A ${dead.status} ticket cannot be cancelled`, 'TICKET_NOT_REFUNDABLE', { ticketId: dead.id, status: dead.status });
  } else {
    chosen = all.filter((x) => x.status === TS.ACTIVE);
  }

  // Never promise more than is still refundable on the order (earlier partial refunds, other open requests).
  let left = Math.max(order.totalMinor - order.refundedMinor - open.reduce((n, r) => n + r.amountMinor, 0), 0);
  const lang = requestLanguage(req, event.defaultLanguage);
  const lines = chosen.map((x) => {
    const alreadyRequested = isRequested(x);
    const refundMinor = alreadyRequested ? 0 : Math.min(x.paidMinor, left);
    left -= refundMinor;
    return {
      ticketId: x.id, holderName: x.holderName, holderEmailMasked: tickets.maskEmail(x.holderEmail), isMine: x.holderUserId === req.user.id || x.holderEmail === req.user.email,
      passName: x.passType ? pick(x.passType.name, lang, event.defaultLanguage).text : null, paidMinor: x.paidMinor, refundMinor, alreadyRequested,
    };
  });
  return { lines, chosen, open, until };
}

/** POST /orders/:id/refund-quote — what each chosen ticket would give back (nothing is changed). */
async function refundQuote(req, orderId, { ticketIds } = {}) {
  const order = await ownOrder(req, orderId);
  const event = await models.Event.findByPk(order.eventId);
  const { lines, until } = await buildQuote(req, order, event, ticketIds);
  return {
    orderId: order.id, number: orders.orderNumberLabel(order), currency: order.currency,
    tickets: lines, totalRefundMinor: lines.reduce((n, l) => n + l.refundMinor, 0), refundableUntil: until,
    /** The organizer reviews the request; tickets stop working only once it is approved. */
    requiresApproval: true,
  };
}

/** Tickets nobody paid for: cancel now, give the seats back, close the order when nothing live is left. */
async function cancelFreeTickets(req, order, event, list, reason, t) {
  const perPass = new Map();
  for (const ticket of list) {
    const locked = await models.Ticket.findByPk(ticket.id, { transaction: t, lock: t.LOCK.UPDATE });
    await tickets.changeTicketStatus({ ticket: locked, to: TS.REVOKED, reasonCode: C.TICKET_REASON.BUYER_CANCELLED, note: reason || null, req, event, transaction: t });
    perPass.set(locked.passTypeId, (perPass.get(locked.passTypeId) || 0) + 1);
  }
  const passes = await orders.lockedPasses([...perPass.keys()], t);
  for (const pass of passes) await pass.update({ soldCount: Math.max(pass.soldCount - perPass.get(pass.id), 0) }, { transaction: t });
  const live = await models.Ticket.count({ where: { orderId: order.id, status: { [Op.in]: [TS.ACTIVE, TS.CHECKED_IN] } }, transaction: t });
  if (!live && order.refundedMinor === 0) await order.update({ status: O.CANCELLED, cancelReason: C.ORDER_CANCEL_REASON.BUYER }, { transaction: t });
  await audit.record(req, {
    eventId: event.id, organizationId: event.organizationId, action: 'order.tickets_cancelled', objectType: 'order', objectId: order.id, objectLabel: `#${order.orderNumber}`,
    after: { tickets: list.map((x) => x.publicCode), status: order.status }, reason: reason || 'cancelled by the buyer', transaction: t,
  });
}

/** POST /orders/:id/cancel */
async function cancel(req, orderId, { ticketIds, reason } = {}) {
  const result = await sequelize.transaction(async (t) => {
    const order = await ownOrder(req, orderId, t); // row lock: two taps on «إلغاء» run one after the other
    const event = await models.Event.findByPk(order.eventId, { transaction: t });

    if (order.status === O.CANCELLED) return { outcome: 'cancelled', refundId: null };
    if (order.status === O.PENDING) {
      if (ticketIds && ticketIds.length) throw unprocessable('Tickets are issued after payment — cancel the whole reservation instead', 'TICKET_NOT_IN_ORDER');
      await orders.releaseReservation(order, t);
      await order.update({ status: O.CANCELLED, cancelReason: C.ORDER_CANCEL_REASON.BUYER }, { transaction: t });
      await audit.record(req, {
        eventId: event.id, organizationId: event.organizationId, action: 'order.cancelled', objectType: 'order', objectId: order.id, objectLabel: `#${order.orderNumber}`,
        before: { status: O.PENDING }, after: { status: O.CANCELLED, cancelReason: C.ORDER_CANCEL_REASON.BUYER }, reason: reason || 'cancelled by the buyer', transaction: t,
      });
      return { outcome: 'cancelled', refundId: null };
    }

    const { lines, chosen, open } = await buildQuote(req, order, event, ticketIds, t);
    const fresh = lines.filter((l) => !l.alreadyRequested);
    if (!fresh.length) {
      // Same request again: everything chosen already waits for the organizer.
      const mine = open.filter((r) => r.requestedBy === req.user.id).pop() || open[open.length - 1];
      if (lines.length && mine) return { outcome: 'refund_requested', refundId: mine.id };
      throw conflict('There is nothing left to cancel on this order', 'NOTHING_TO_CANCEL');
    }
    const freshIds = new Set(fresh.map((l) => l.ticketId));
    const amountMinor = fresh.reduce((n, l) => n + l.refundMinor, 0);
    if (amountMinor === 0) {
      await cancelFreeTickets(req, order, event, chosen.filter((x) => freshIds.has(x.id)), reason, t);
      return { outcome: 'cancelled', refundId: null };
    }
    const refund = await refunds.createRequest({ req, event, order, amountMinor, reason: reason || 'Cancelled by the buyer', ticketIds: [...freshIds], by: 'buyer', transaction: t });
    return { outcome: 'refund_requested', refundId: refund.id };
  });

  const order = await orders.getOwnOrder(req, orderId);
  return {
    /** `cancelled` = done now; `refund_requested` = waiting for the organizer (tickets still work until approved). */
    outcome: result.outcome,
    refund: order.refundRequests.find((r) => r.id === result.refundId) || null,
    order,
  };
}

module.exports = { refundQuote, cancel };
