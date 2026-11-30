'use strict';

/**
 * Attendee agenda: /events/:eventId/agenda, sessions, seat booking, and /me/agenda (My Agenda).
 */
const express = require('express');
const { z } = require('zod');
const { asyncHandler, ok, noContent } = require('../../shared/http');
const validate = require('../../shared/middleware/validate');
const { authenticate, optionalAuth } = require('../../shared/middleware/auth');
const { publicEvent } = require('../../shared/middleware/guard');
const { requestLanguage } = require('../../shared/i18n');
const analytics = require('../../shared/services/analytics');
const { ANALYTICS } = require('../../shared/constants');
const attendee = require('./attendee.service');
const booking = require('./booking.service');
const space = require('./space.service');
const { requireEventAccess } = require('../../shared/middleware/eventAccess');
const v = require('./agenda.validation');

const router = express.Router();
const lang = (req) => requestLanguage(req, req.ctx.event.defaultLanguage);

router.get('/events/:eventId/agenda', optionalAuth, publicEvent, validate({ query: v.publicAgenda }), asyncHandler(async (req, res) => {
  const { data, etag } = await attendee.listAgenda(req.ctx.event, req.user, lang(req), req.query);
  res.set('Cache-Control', 'no-cache');
  res.set('ETag', etag);
  if (req.headers['if-none-match'] === etag) return res.status(304).end();
  return ok(res, data);
}));

// ── Event space overview (mobile M-11a) — ticket holders and accepted volunteers only ──
router.get('/events/:eventId/space', authenticate, publicEvent, requireEventAccess, asyncHandler(async (req, res) => ok(res, await space.overview(req.ctx.event, req.user, lang(req)))));

router.get('/events/:eventId/sessions/:id', optionalAuth, publicEvent, asyncHandler(async (req, res) => ok(res, await attendee.getSession(req.ctx.event, req.user, lang(req), req.params.id))));

// ── seat booking (AG-007) ───────────────────────────────────
router.post('/events/:eventId/sessions/:id/book', authenticate, publicEvent, asyncHandler(async (req, res) => {
  const { booking: row, created } = await booking.book(req.ctx.event, req.params.id, req.user);
  ok(res, { sessionId: row.sessionId, status: row.status, waitlistPosition: row.waitlistPosition }, created ? 201 : 200);
}));

router.delete('/events/:eventId/sessions/:id/book', authenticate, publicEvent, asyncHandler(async (req, res) => {
  const row = await booking.cancelBooking(req.ctx.event, req.params.id, req.user);
  ok(res, { sessionId: row.sessionId, status: row.status });
}));

// ── My Agenda (AG-003) ──────────────────────────────────────
const withEventFromQuery = (req, res, next) => {
  req.params.eventId = req.query.eventId;
  next();
};

router.get('/me/agenda', authenticate, validate({ query: z.object({ eventId: z.string().uuid() }).passthrough() }), withEventFromQuery, publicEvent, asyncHandler(async (req, res) => ok(res, await attendee.myAgenda(req.ctx.event, req.user, lang(req)))));

router.post('/me/agenda', authenticate, validate({ body: z.object({ sessionId: z.string().uuid() }) }), asyncHandler(async (req, res) => {
  const { event, created, ...result } = await attendee.saveToAgenda(req, req.body.sessionId);
  if (created) analytics.track(ANALYTICS.SESSION_SAVED, { req, eventId: event.id, metadata: { sessionId: result.sessionId } });
  ok(res, result, created ? 201 : 200);
}));

router.delete('/me/agenda/:sessionId', authenticate, asyncHandler(async (req, res) => {
  await attendee.removeFromAgenda(req.user, req.params.sessionId);
  noContent(res);
}));

module.exports = router;
