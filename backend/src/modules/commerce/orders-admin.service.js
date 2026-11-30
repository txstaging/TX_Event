'use strict';

/** Organizer-console order screens: TK-04 Orders list, TK-05 Order details. Finance data: P.ORDERS_READ. */
const { Op } = require('sequelize');
const { models, sequelize } = require('../../database');
const C = require('../../shared/constants');
const { notFound } = require('../../shared/errors');
const { parsePagination, buildMeta } = require('../../shared/http');
const { isUuid } = require('../../shared/middleware/guard');

const label = (name) => (name && (name.en || name.ar)) || '';

function ticketsSummary(tickets) {
  const live = tickets.filter((t) => [C.TICKET_STATUS.ACTIVE, C.TICKET_STATUS.CHECKED_IN].includes(t.status)).length;
  if (live) return `${live} active`;
  if (!tickets.length || tickets.every((t) => t.status === C.TICKET_STATUS.PENDING)) return 'Not issued';
  if (tickets.every((t) => t.status === C.TICKET_STATUS.REFUNDED)) return 'Refunded';
  return 'Revoked';
}

async function list(req, { status, passTypeId, from, to, q }) {
  const eventId = req.ctx.event.id;
  const pg = parsePagination(req.query);
  const where = { eventId, ...(status ? { status } : {}) };
  const and = [];
  if (from || to) where.createdAt = { ...(from ? { [Op.gte]: from } : {}), ...(to ? { [Op.lte]: to } : {}) };
  if (passTypeId) and.push({ id: { [Op.in]: sequelize.literal(`(SELECT order_id FROM order_items WHERE pass_type_id = ${sequelize.escape(passTypeId)})`) } });
  if (q) {
    const num = /^#?(\d+)$/.exec(q.trim());
    and.push({ [Op.or]: [...(num ? [{ orderNumber: Number(num[1]) }] : []), { buyerName: { [Op.iLike]: `%${q}%` } }, { buyerEmail: { [Op.iLike]: `%${q}%` } }, { companyName: { [Op.iLike]: `%${q}%` } }] });
  }
  if (and.length) where[Op.and] = and;

  const [{ rows, count }, grouped] = await Promise.all([
    models.Order.findAndCountAll({
      where, order: [['orderNumber', 'DESC']], limit: pg.limit, offset: pg.offset,
      include: [{ model: models.OrderItem, as: 'items', include: [{ model: models.PassType, as: 'passType', attributes: ['id', 'key', 'name'] }] }, { model: models.Ticket, as: 'tickets', attributes: ['id', 'status'] }],
      distinct: true,
    }),
    models.Order.findAll({ where: { eventId }, attributes: ['status', [sequelize.fn('COUNT', sequelize.col('id')), 'n']], group: ['status'], raw: true }),
  ]);
  const counters = Object.fromEntries(Object.values(C.ORDER_STATUS).map((s) => [s, 0]));
  grouped.forEach((g) => { counters[g.status] = Number(g.n); });
  return {
    rows: rows.map((o) => ({
      id: o.id, orderNumber: o.orderNumber, buyerName: o.buyerName, buyerEmail: o.buyerEmail, companyName: o.companyName,
      buyerLabel: o.companyName ? `${o.companyName} (${o.items.reduce((n, i) => n + i.quantity, 0)} seats)` : o.buyerName,
      itemsSummary: o.items.map((i) => `${i.quantity} × ${label(i.passType && i.passType.name)}`).join(', '),
      amountMinor: o.totalMinor, currency: o.currency, paymentStatus: o.status, ticketsSummary: ticketsSummary(o.tickets), createdAt: o.createdAt,
    })),
    meta: buildMeta(pg, count), counters,
  };
}

async function detail(req, id) {
  if (!isUuid(id)) throw notFound('Order');
  const order = await models.Order.findOne({
    where: { id, eventId: req.ctx.event.id },
    include: [
      { model: models.OrderItem, as: 'items', include: [{ model: models.PassType, as: 'passType', attributes: ['id', 'key', 'name'] }] },
      { model: models.Ticket, as: 'tickets', include: [{ model: models.TicketStatusHistory, as: 'history' }] },
      { model: models.PaymentAttempt, as: 'paymentAttempts' },
      { model: models.Refund, as: 'refunds' },
    ],
    order: [[{ model: models.PaymentAttempt, as: 'paymentAttempts' }, 'createdAt', 'ASC'], [{ model: models.Ticket, as: 'tickets' }, { model: models.TicketStatusHistory, as: 'history' }, 'createdAt', 'ASC']],
  });
  if (!order) throw notFound('Order');
  const passById = new Map(order.items.map((i) => [i.passTypeId, i.passType]));
  return {
    id: order.id, orderNumber: order.orderNumber, status: order.status, buyer: { userId: order.buyerUserId, name: order.buyerName, email: order.buyerEmail }, companyName: order.companyName,
    paidAt: order.paidAt, createdAt: order.createdAt, invoiceNumber: order.invoiceNumber, provider: order.provider,
    summary: { currency: order.currency, subtotalMinor: order.subtotalMinor, feesMinor: order.feesMinor, taxMinor: order.taxMinor, totalMinor: order.totalMinor, refundedMinor: order.refundedMinor },
    items: order.items.map((i) => ({ id: i.id, passTypeId: i.passTypeId, passName: i.passType ? i.passType.name : null, quantity: i.quantity, unitPriceMinor: i.unitPriceMinor, totalMinor: i.totalMinor })),
    tickets: order.tickets.map((t) => ({
      id: t.id, publicCode: t.publicCode, holderName: t.holderName, holderEmail: t.holderEmail, passTypeId: t.passTypeId, passName: passById.get(t.passTypeId) ? passById.get(t.passTypeId).name : null,
      status: t.status, issuedAt: t.issuedAt, replacesTicketId: t.replacesTicketId, replacedByTicketId: t.replacedByTicketId,
      history: t.history.map((h) => ({ id: h.id, from: h.fromStatus, to: h.toStatus, reasonCode: h.reasonCode, note: h.note, actor: h.actorLabel, at: h.createdAt })),
    })),
    paymentAttempts: order.paymentAttempts.map((a, i) => ({ number: i + 1, id: a.id, gatewayStatus: a.status, verified: a.verified, signatureValid: a.signatureValid, amountMinor: a.amountMinor, currency: a.currency, failureReason: a.failureReason, at: a.createdAt })),
    refunds: order.refunds.map((r) => ({ id: r.id, refundNumber: r.refundNumber, amountMinor: r.amountMinor, status: r.status, reason: r.reason, createdAt: r.createdAt })),
  };
}

module.exports = { list, detail };
