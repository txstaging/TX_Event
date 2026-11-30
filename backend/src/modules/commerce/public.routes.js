'use strict';

/**
 * Commerce — attendee / mobile / public side.
 *   MA-08 Choose a ticket  MA-09 Checkout  MA-10 Booking confirmed  MA-11 My ticket  + registration, consents, privacy.
 * Mobile v3 (docs/MOBILE_APP.md §04 Booking, §05 My tickets & orders):
 *   M-09a/c quote + coupon   M-09b holders   M-09e pay later   M-09f-h pay / payment status   M-08b my orders + gifts
 *   M-10a order details + resend   M-10b ticket QR   M-10c refund quote / cancel   M-15e ticket sent to another e-mail
 */
const express = require('express');
const { Op } = require('sequelize');
const { asyncHandler, ok, created, noContent } = require('../../shared/http');
const validate = require('../../shared/middleware/validate');
const idempotent = require('../../shared/middleware/idempotency');
const { authenticate, optionalAuth } = require('../../shared/middleware/auth');
const { publicEvent, isUuid } = require('../../shared/middleware/guard');
const { requestLanguage } = require('../../shared/i18n');
const { notFound, unprocessable } = require('../../shared/errors');
const { models } = require('../../database');
const { EVENT_STATUS } = require('../../shared/constants');
const v = require('./commerce.validation');
const passes = require('./pass.service');
const forms = require('./form.service');
const registrations = require('./registration.service');
const consents = require('./consent.service');
const orders = require('./order.service');
const tickets = require('./ticket.service');
const cancellations = require('./cancellation.service');

const router = express.Router();

['id', 'ticketId'].forEach((name) => router.param(name, (req, res, next, value) => (isUuid(value) ? next() : next(notFound('Resource')))));

/** POST /orders has no :eventId — the event comes from the ordered passes, which must all belong to one visible event. */
async function eventFromItems(req, res, next) {
  try {
    const found = await models.PassType.findAll({ where: { id: { [Op.in]: req.body.items.map((i) => i.passTypeId) } }, attributes: ['eventId'] });
    const eventIds = [...new Set(found.map((p) => p.eventId))];
    if (!eventIds.length) throw notFound('Pass type');
    if (eventIds.length > 1) throw unprocessable('All items in one order must belong to the same event', 'MIXED_EVENTS');
    const event = await models.Event.findOne({ where: { id: eventIds[0], hiddenByPlatform: false, status: { [Op.in]: [EVENT_STATUS.PUBLISHED, EVENT_STATUS.OPEN, EVENT_STATUS.CLOSED] } } });
    if (!event) throw notFound('Event');
    req.ctx.event = event;
    next();
  } catch (err) {
    next(err);
  }
}

// ── Registration ────────────────────────────────────────────
router.get('/events/:eventId/registration-form', optionalAuth, publicEvent, validate({ query: v.publicForm }), asyncHandler(async (req, res) => {
  const event = req.ctx.event;
  ok(res, await forms.getPublic(event, req.query.passTypeId, requestLanguage(req, event.defaultLanguage)));
}));

router.post('/events/:eventId/registrations', authenticate, publicEvent, idempotent('registrations.create'), validate({ body: v.register }), asyncHandler(async (req, res) => {
  const { registration, isNew } = await registrations.register(req, req.body);
  ok(res, registration, isNew ? 201 : 200);
}));

// ── Me: consents, privacy, summary ──────────────────────────
router.get('/me/consents', authenticate, validate({ query: v.consentsQuery }), asyncHandler(async (req, res) => ok(res, { eventId: req.query.eventId, consents: await consents.getStates(req.user.id, req.query.eventId) })));
router.put('/me/consents', authenticate, validate({ query: v.consentsQuery, body: v.putConsents }), asyncHandler(async (req, res) => {
  ok(res, { eventId: req.query.eventId, consents: await registrations.setOwnConsents(req, req.query.eventId, req.body.consents, req.body.source) });
}));
router.get('/me/export', authenticate, asyncHandler(async (req, res) => ok(res, await registrations.exportOwnData(req))));
router.post('/me/deletion-request', authenticate, asyncHandler(async (req, res) => ok(res, await registrations.requestDeletion(req), 202)));
router.get('/me/summary', authenticate, validate({ query: v.summaryQuery }), asyncHandler(async (req, res) => ok(res, await registrations.summary(req.user.id, req.query.eventId))));

// ── Ticket picker, orders, payment ──────────────────────────
router.get('/events/:eventId/passes', optionalAuth, publicEvent, asyncHandler(async (req, res) => ok(res, await passes.listPublic(req, req.ctx.event, req.user))));

router.post('/orders/quote', authenticate, validate({ body: v.quote }), eventFromItems, asyncHandler(async (req, res) => ok(res, await orders.quote(req, req.body))));
router.post('/orders', authenticate, idempotent('orders.create', { required: true }), validate({ body: v.createOrder }), eventFromItems, asyncHandler(async (req, res) => {
  created(res, await orders.createOrder(req, req.body, req.get('idempotency-key')));
}));
// M-08b: `data` stays the array of my orders (old clients); tickets someone else booked in my name are the sibling `gifts`.
router.get('/me/orders', authenticate, validate({ query: v.meOrders }), asyncHandler(async (req, res) => {
  const { orders: mine, gifts } = await orders.listOwnOrders(req, req.query);
  res.json({ data: mine, gifts });
}));
router.get('/orders/:id', authenticate, asyncHandler(async (req, res) => ok(res, await orders.getOwnOrder(req, req.params.id))));
router.post('/orders/:id/pay', authenticate, idempotent('orders.pay'), validate({ body: v.pay }), asyncHandler(async (req, res) => ok(res, await orders.startPayment(req, req.params.id, req.body))));
router.get('/orders/:id/payment', authenticate, asyncHandler(async (req, res) => ok(res, await orders.paymentStatus(req, req.params.id))));
router.post('/orders/:id/refund-quote', authenticate, validate({ body: v.refundQuote }), asyncHandler(async (req, res) => ok(res, await cancellations.refundQuote(req, req.params.id, req.body))));
router.post('/orders/:id/cancel', authenticate, idempotent('orders.cancel'), validate({ body: v.cancelOrder }), asyncHandler(async (req, res) => ok(res, await cancellations.cancel(req, req.params.id, req.body))));
router.post('/orders/:id/tickets/:ticketId/resend', authenticate, asyncHandler(async (req, res) => ok(res, await tickets.resend(req, req.params.id, req.params.ticketId))));

// ── Tickets (own only) ──────────────────────────────────────
router.get('/me/tickets', authenticate, validate({ query: v.myTickets }), asyncHandler(async (req, res) => {
  ok(res, await tickets.listForHolder({ userId: req.user.id, user: req.user, eventId: req.query.eventId, lang: requestLanguage(req, undefined), sessionId: req.query.sessionId }));
}));
router.get('/me/tickets/:id', authenticate, validate({ query: v.myTickets }), asyncHandler(async (req, res) => {
  ok(res, await tickets.getForHolder({ userId: req.user.id, user: req.user, ticketId: req.params.id, lang: requestLanguage(req, undefined), sessionId: req.query.sessionId }));
}));
// M-15e: the link inside the ticket e-mail. 403 TICKET_EMAIL_MISMATCH when signed in with another address.
router.get('/tickets/open/:token', authenticate, asyncHandler(async (req, res) => {
  ok(res, await tickets.openByToken(req, req.params.token, { lang: requestLanguage(req, undefined) }));
}));

module.exports = router;
