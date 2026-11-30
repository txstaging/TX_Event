'use strict';

/**
 * Commerce — organizer console (all under /v1/admin/events/:eventId).
 *   Passes & matrix  TK-01/TK-02   Forms  RG-01/RG-02   Orders  TK-04/TK-05   Refunds  TK-07
 *   Tickets          TK-05 actions Attendees AT-01/AT-02   Coupons (discount codes for the mobile checkout, M-09c)
 */
const express = require('express');
const { asyncHandler, ok, created, noContent, paginated } = require('../../shared/http');
const validate = require('../../shared/middleware/validate');
const { guard, isUuid } = require('../../shared/middleware/guard');
const { P } = require('../../shared/permissions');
const { requestLanguage } = require('../../shared/i18n');
const { notFound } = require('../../shared/errors');
const { eventCrud } = require('../../shared/crud');
const { models } = require('../../database');
const v = require('./commerce.validation');
const coupons = require('./coupon.service');
const passes = require('./pass.service');
const forms = require('./form.service');
const ordersAdmin = require('./orders-admin.service');
const refunds = require('./refund.service');
const tickets = require('./ticket.service');
const attendees = require('./attendee.service');

const router = express.Router();
const base = '/admin/events/:eventId';

// A malformed id is a 404, not a database error.
['id', 'orderId', 'userId'].forEach((name) => router.param(name, (req, res, next, value) => (isUuid(value) ? next() : next(notFound('Resource')))));

// ── Pass types + entitlement matrix ─────────────────────────
router.get(`${base}/passes`, ...guard(P.PASSES_READ), validate({ query: v.listPasses }), asyncHandler(async (req, res) => ok(res, await passes.list(req.ctx.event.id, req.query))));
router.post(`${base}/passes`, ...guard(P.PASSES_WRITE), validate({ body: v.createPass }), asyncHandler(async (req, res) => created(res, await passes.create(req, req.body))));
router.get(`${base}/passes/:id`, ...guard(P.PASSES_READ), asyncHandler(async (req, res) => ok(res, passes.serialize(await passes.findPass(req.ctx.event.id, req.params.id)))));
router.patch(`${base}/passes/:id`, ...guard(P.PASSES_WRITE), validate({ body: v.updatePass }), asyncHandler(async (req, res) => ok(res, await passes.update(req, req.params.id, req.body))));
router.delete(`${base}/passes/:id`, ...guard(P.PASSES_WRITE), asyncHandler(async (req, res) => { await passes.remove(req, req.params.id); noContent(res); }));
router.get(`${base}/passes/:id/history`, ...guard(P.PASSES_READ), asyncHandler(async (req, res) => ok(res, await passes.history(req.ctx.event.id, req.params.id))));
router.patch(`${base}/passes/:id/quota`, ...guard(P.QUOTAS_WRITE), validate({ body: v.setQuota }), asyncHandler(async (req, res) => ok(res, await passes.setQuota(req, req.params.id, req.body))));
router.put(`${base}/passes/:id/entitlements`, ...guard(P.PASSES_WRITE), validate({ body: v.replaceEntitlements }), asyncHandler(async (req, res) => ok(res, await passes.replaceEntitlements(req, req.params.id, req.body))));
router.get(`${base}/entitlements/matrix`, ...guard(P.PASSES_READ), asyncHandler(async (req, res) => {
  const event = req.ctx.event;
  ok(res, await passes.matrix(event.id, requestLanguage(req, event.defaultLanguage), event.defaultLanguage));
}));

// ── Discount codes ──────────────────────────────────────────
// Pricing is guarded like the passes themselves: whoever may edit passes may edit codes. Create/update/delete are audited by eventCrud.
eventCrud(router, {
  path: 'coupons', model: models.Coupon, name: 'coupon', read: P.PASSES_READ, write: P.PASSES_WRITE,
  createSchema: v.createCoupon, updateSchema: v.updateCoupon, order: [['createdAt', 'DESC']],
  filters: (req) => (['active', 'disabled'].includes(req.query.status) ? { status: req.query.status } : {}),
  label: (row) => row.code, hooks: coupons.crudHooks,
});

// ── Registration forms ──────────────────────────────────────
router.get(`${base}/forms`, ...guard(P.FORMS_READ), validate({ query: v.listForms }), asyncHandler(async (req, res) => ok(res, await forms.list(req.ctx.event.id, req.query))));
router.post(`${base}/forms`, ...guard(P.FORMS_WRITE), validate({ body: v.createForm }), asyncHandler(async (req, res) => created(res, await forms.create(req, req.body))));
router.get(`${base}/forms/:id`, ...guard(P.FORMS_READ), asyncHandler(async (req, res) => ok(res, await forms.serializeAdmin(await forms.findForm(req.ctx.event.id, req.params.id)))));
router.patch(`${base}/forms/:id`, ...guard(P.FORMS_WRITE), validate({ body: v.updateForm }), asyncHandler(async (req, res) => ok(res, await forms.update(req, req.params.id, req.body))));
router.post(`${base}/forms/:id/publish`, ...guard(P.FORMS_WRITE), asyncHandler(async (req, res) => ok(res, await forms.publish(req, req.params.id))));
router.post(`${base}/forms/:id/archive`, ...guard(P.FORMS_WRITE), asyncHandler(async (req, res) => ok(res, await forms.archive(req, req.params.id))));
router.delete(`${base}/forms/:id`, ...guard(P.FORMS_WRITE), asyncHandler(async (req, res) => { await forms.remove(req, req.params.id); noContent(res); }));

// ── Orders (finance data: orders.read) ──────────────────────
router.get(`${base}/orders`, ...guard(P.ORDERS_READ), validate({ query: v.listOrders }), asyncHandler(async (req, res) => {
  const { rows, meta, counters } = await ordersAdmin.list(req, req.query);
  paginated(res, rows, meta, { counters });
}));
router.get(`${base}/orders/:id`, ...guard(P.ORDERS_READ), asyncHandler(async (req, res) => ok(res, await ordersAdmin.detail(req, req.params.id))));

// ── Refunds ─────────────────────────────────────────────────
router.post(`${base}/orders/:orderId/refunds`, ...guard(P.REFUNDS_REQUEST), validate({ body: v.requestRefund }), asyncHandler(async (req, res) => created(res, await refunds.request(req, req.params.orderId, req.body))));
router.get(`${base}/refunds`, ...guard(P.ORDERS_READ), validate({ query: v.listRefunds }), asyncHandler(async (req, res) => {
  const { rows, meta, counters } = await refunds.list(req, req.query);
  paginated(res, rows, meta, { counters });
}));
router.get(`${base}/refunds/:id`, ...guard(P.ORDERS_READ), asyncHandler(async (req, res) => ok(res, await refunds.get(req, req.params.id))));
router.post(`${base}/refunds/:id/approve`, ...guard(P.REFUNDS_APPROVE), asyncHandler(async (req, res) => ok(res, await refunds.approve(req, req.params.id))));
router.post(`${base}/refunds/:id/reject`, ...guard(P.REFUNDS_APPROVE), validate({ body: v.rejectRefund }), asyncHandler(async (req, res) => ok(res, await refunds.reject(req, req.params.id, req.body))));

// ── Tickets: revoke / reissue ───────────────────────────────
router.post(`${base}/tickets/:id/revoke`, ...guard(P.TICKETS_MANAGE), validate({ body: v.ticketAction }), asyncHandler(async (req, res) => {
  const ticket = await tickets.revoke(req, req.params.id, req.body);
  ok(res, { id: ticket.id, status: ticket.status, publicCode: ticket.publicCode });
}));
router.post(`${base}/tickets/:id/reissue`, ...guard(P.TICKETS_MANAGE), validate({ body: v.ticketAction }), asyncHandler(async (req, res) => {
  const { oldTicket, newTicket } = await tickets.reissue(req, req.params.id, req.body);
  created(res, {
    revoked: { id: oldTicket.id, status: oldTicket.status, publicCode: oldTicket.publicCode, replacedByTicketId: newTicket.id },
    reissued: { id: newTicket.id, status: newTicket.status, publicCode: newTicket.publicCode, replacesTicketId: oldTicket.id },
  });
}));

// ── Attendees ───────────────────────────────────────────────
router.get(`${base}/attendees`, ...guard(P.ATTENDEES_READ), validate({ query: v.listAttendees }), asyncHandler(async (req, res) => {
  const { rows, meta } = await attendees.list(req, req.query);
  paginated(res, rows, meta);
}));
router.get(`${base}/attendees/:userId`, ...guard(P.ATTENDEES_READ), asyncHandler(async (req, res) => ok(res, await attendees.detail(req, req.params.userId))));
router.patch(`${base}/attendees/:userId`, ...guard(P.ATTENDEES_WRITE), validate({ body: v.correctAttendee }), asyncHandler(async (req, res) => ok(res, await attendees.correct(req, req.params.userId, req.body))));

module.exports = router;
