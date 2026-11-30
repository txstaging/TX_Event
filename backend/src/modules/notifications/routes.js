'use strict';

/**
 * Notifications API (OP-001..OP-003).
 *  Admin
 *    GET  /v1/admin/events/:eventId/notifications                    NT-01 list (channel/status/date filters)
 *    POST /v1/admin/events/:eventId/notifications                    create draft
 *    POST /v1/admin/events/:eventId/notifications/validate           NT-02 validation panel
 *    POST /v1/admin/events/:eventId/notifications/preview-recipients NT-02a
 *    GET|PATCH /v1/admin/events/:eventId/notifications/:id           NT-03 detail / edit draft
 *    GET  /v1/admin/events/:eventId/notifications/:id/deliveries
 *    POST /v1/admin/events/:eventId/notifications/:id/{schedule,send,cancel}
 *  Attendee
 *    GET  /v1/me/notifications               inbox (M-16a): ?category= chip, items with type/category/action, unread count
 *    GET  /v1/me/notifications/categories    the chips with their unread counts
 *    POST /v1/me/notifications/:id/read
 *    POST /v1/me/notifications/read-all      «تحديد الكل كمقروء» (optionally one category)
 */
const express = require('express');
const { asyncHandler, ok, created, paginated } = require('../../shared/http');
const validate = require('../../shared/middleware/validate');
const { authenticate } = require('../../shared/middleware/auth');
const { guard, isUuid } = require('../../shared/middleware/guard');
const { P } = require('../../shared/permissions');
const { requestLanguage } = require('../../shared/i18n');
const { notFound } = require('../../shared/errors');
const v = require('./notifications.validation');
const service = require('./notifications.service');
const inboxService = require('./inbox.service');

const router = express.Router();
const base = '/admin/events/:eventId/notifications';
const idOr404 = (req, res, next) => (isUuid(req.params.id) ? next() : next(notFound('Message')));

router.get(base, ...guard(P.NOTIFICATIONS_READ), validate({ query: v.list }), asyncHandler(async (req, res) => {
  const { rows, meta } = await service.list(req.ctx.event, req.query);
  paginated(res, rows, meta);
}));
router.post(base, ...guard(P.NOTIFICATIONS_SEND), validate({ body: v.compose }), asyncHandler(async (req, res) => {
  created(res, await service.create(req, req.ctx.event, req.body));
}));
router.post(`${base}/validate`, ...guard(P.NOTIFICATIONS_READ), validate({ body: v.compose }), asyncHandler(async (req, res) => {
  ok(res, service.validateCompose(req.ctx.event, req.body));
}));
router.post(`${base}/preview-recipients`, ...guard(P.NOTIFICATIONS_READ), validate({ body: v.preview }), asyncHandler(async (req, res) => {
  ok(res, await service.previewRecipients(req.ctx.event, req.body));
}));
router.get(`${base}/:id`, ...guard(P.NOTIFICATIONS_READ), idOr404, asyncHandler(async (req, res) => ok(res, await service.detail(req.ctx.event, req.params.id))));
router.patch(`${base}/:id`, ...guard(P.NOTIFICATIONS_SEND), idOr404, validate({ body: v.patch }), asyncHandler(async (req, res) => {
  ok(res, await service.update(req, req.ctx.event, req.params.id, req.body));
}));
router.get(`${base}/:id/deliveries`, ...guard(P.NOTIFICATIONS_READ), idOr404, validate({ query: v.deliveries }), asyncHandler(async (req, res) => {
  const { rows, meta } = await service.deliveries(req.ctx.event, req.params.id, req.query);
  paginated(res, rows, meta);
}));
router.post(`${base}/:id/schedule`, ...guard(P.NOTIFICATIONS_SEND), idOr404, validate({ body: v.schedule }), asyncHandler(async (req, res) => {
  ok(res, await service.schedule(req, req.ctx.event, req.params.id, req.body.scheduledAt));
}));
router.post(`${base}/:id/send`, ...guard(P.NOTIFICATIONS_SEND), idOr404, asyncHandler(async (req, res) => ok(res, await service.sendNow(req, req.ctx.event, req.params.id))));
router.post(`${base}/:id/cancel`, ...guard(P.NOTIFICATIONS_SEND), idOr404, asyncHandler(async (req, res) => ok(res, await service.cancel(req, req.ctx.event, req.params.id))));

// ── Attendee inbox ──────────────────────────────────────────
router.get('/me/notifications', authenticate, validate({ query: v.inbox }), asyncHandler(async (req, res) => {
  const { rows, meta, unreadCount } = await service.inbox(req.user, req.query, requestLanguage(req, req.user.preferredLanguage));
  paginated(res, rows, meta, { unreadCount });
}));
router.get('/me/notifications/categories', authenticate, asyncHandler(async (req, res) => {
  ok(res, await inboxService.categories(req.user, requestLanguage(req, req.user.preferredLanguage)));
}));
router.post('/me/notifications/read-all', authenticate, validate({ query: v.readAll }), asyncHandler(async (req, res) => {
  ok(res, await inboxService.markAllRead(req.user, { category: req.query.category }));
}));
router.post('/me/notifications/:id/read', authenticate, idOr404, asyncHandler(async (req, res) => ok(res, await service.markRead(req.user, req.params.id))));

module.exports = router;
