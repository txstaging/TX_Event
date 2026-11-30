'use strict';

/**
 * Networking (attendee side)
 *  GET|PUT  /v1/me/networking-profile?eventId=            PUT /v1/me/networking-profile/availability?eventId=
 *  GET      /v1/events/:eventId/people                    manual discovery (NW-001)
 *  GET      /v1/events/:eventId/attendees[/suggested|/:userId]   event-space attendee list, suggestions, profile sheet (M-11g/h)
 *  GET      /v1/me/matches?eventId=                       POST /v1/me/matches/:candidateId/{dismiss|hide|click}
 *  GET|POST /v1/me/blocks      DELETE /v1/me/blocks/:userId
 *  POST /v1/meetings   PATCH /v1/meetings/:id   GET /v1/meetings/:id   GET /v1/me/meetings?eventId=   POST /v1/meetings/:id/feedback
 * Organizer routes live in admin.routes.js.
 */
const express = require('express');
const { asyncHandler, ok, created, noContent, paginated, buildMeta } = require('../../shared/http');
const validate = require('../../shared/middleware/validate');
const idempotent = require('../../shared/middleware/idempotency');
const { authenticate } = require('../../shared/middleware/auth');
const { publicEvent, isUuid } = require('../../shared/middleware/guard');
const { requestLanguage } = require('../../shared/i18n');
const { notFound } = require('../../shared/errors');
const v = require('./networking.validation');
const profileService = require('./profile.service');
const discovery = require('./discovery.service');
const matching = require('./matching.service');
const blocks = require('./blocks.service');
const meetings = require('./meetings.service');
const attendees = require('./attendees.service');
const { requireEventAccess } = require('../../shared/middleware/eventAccess');

const router = express.Router();
router.use(require('./admin.routes'));

/** `?eventId=` / body.eventId -> req.ctx.event, reusing the attendee event visibility rules. */
const eventFrom = (where) => (req, res, next) => {
  req.params.eventId = req[where].eventId;
  return publicEvent(req, res, next);
};
const uuidParam = (name) => (req, res, next) => (isUuid(req.params[name]) ? next() : next(notFound('Resource')));

// ── Profile ─────────────────────────────────────────────────
router.get('/me/networking-profile', authenticate, validate({ query: v.eventQuery }), eventFrom('query'), asyncHandler(async (req, res) => {
  ok(res, await profileService.getProfile(req.ctx.event, req.user));
}));

router.put('/me/networking-profile', authenticate, validate({ query: v.eventQuery, body: v.profile }), eventFrom('query'), asyncHandler(async (req, res) => {
  ok(res, await profileService.saveProfile(req.ctx.event, req.user, req.body));
}));

router.put('/me/networking-profile/availability', authenticate, validate({ query: v.eventQuery, body: v.availability }), eventFrom('query'), asyncHandler(async (req, res) => {
  ok(res, await profileService.replaceAvailability(req.ctx.event, req.user, req.body.slots));
}));

// ── Discovery & matches ─────────────────────────────────────
router.get('/events/:eventId/people', authenticate, publicEvent, validate({ query: v.people }), asyncHandler(async (req, res) => {
  const { page = 1, pageSize = 20, ...filters } = req.query;
  const { rows, total } = await discovery.search(req.ctx.event, req.user, filters, { page, pageSize });
  paginated(res, rows, buildMeta({ page, pageSize }, total));
}));

// ── Attendee list of the event space (mobile M-11g / M-11h) ──
const spaceGuard = [authenticate, publicEvent, requireEventAccess];

router.get('/events/:eventId/attendees', ...spaceGuard, validate({ query: v.attendees }), asyncHandler(async (req, res) => {
  const { page = 1, pageSize = 20, q } = req.query;
  const { rows, filtered, total, me } = await attendees.list(req.ctx.event, req.user, { q, page, pageSize });
  paginated(res, rows, buildMeta({ page, pageSize }, filtered), { total, me });
}));

router.get('/events/:eventId/attendees/suggested', ...spaceGuard, validate({ query: v.suggestedAttendees }), asyncHandler(async (req, res) => {
  ok(res, await attendees.suggested(req.ctx.event, req.user, { limit: req.query.limit }, requestLanguage(req, req.ctx.event.defaultLanguage)));
}));

router.get('/events/:eventId/attendees/:userId', ...spaceGuard, asyncHandler(async (req, res) => {
  ok(res, await attendees.profile(req.ctx.event, req.user, req.params.userId, requestLanguage(req, req.ctx.event.defaultLanguage)));
}));

router.get('/me/matches', authenticate, validate({ query: v.matchesQuery }), eventFrom('query'), asyncHandler(async (req, res) => {
  const event = req.ctx.event;
  const { cards, meta } = await matching.listMatches(event, req.user, { ...req.query, lang: requestLanguage(req, event.defaultLanguage) });
  res.json({ data: cards, meta });
}));

const cardAction = (action) => asyncHandler(async (req, res) => {
  await matching[action](req.ctx.event, req.user, req.params.candidateId);
  noContent(res);
});
const candidateRoute = (suffix, action) =>
  router.post(`/me/matches/:candidateId/${suffix}`, authenticate, uuidParam('candidateId'), validate({ query: v.eventQuery }), eventFrom('query'), cardAction(action));
candidateRoute('dismiss', 'dismiss');
candidateRoute('hide', 'dismiss');
candidateRoute('click', 'click');

// ── Blocks ──────────────────────────────────────────────────
router.get('/me/blocks', authenticate, asyncHandler(async (req, res) => ok(res, await blocks.list(req.user.id))));
router.post('/me/blocks', authenticate, validate({ body: v.blockBody }), asyncHandler(async (req, res) => created(res, await blocks.block(req.user.id, req.body))));
router.delete('/me/blocks/:userId', authenticate, uuidParam('userId'), asyncHandler(async (req, res) => {
  await blocks.unblock(req.user.id, req.params.userId);
  noContent(res);
}));

// ── Meetings ────────────────────────────────────────────────
router.post('/meetings', authenticate, idempotent('meetings.create'), validate({ body: v.meetingCreate }), eventFrom('body'), asyncHandler(async (req, res) => {
  created(res, await meetings.requestMeeting(req.ctx.event, req.user, req.body));
}));

router.get('/me/meetings', authenticate, validate({ query: v.meetingList }), asyncHandler(async (req, res) => {
  const { eventId, page = 1, pageSize = 20, status } = req.query;
  const { rows, total } = await meetings.listMine(eventId, req.user.id, { status, page, pageSize });
  paginated(res, rows, buildMeta({ page, pageSize }, total));
}));

router.get('/meetings/:id', authenticate, uuidParam('id'), asyncHandler(async (req, res) => ok(res, await meetings.getMine(req.params.id, req.user.id))));

router.patch('/meetings/:id', authenticate, uuidParam('id'), validate({ body: v.meetingAction }), asyncHandler(async (req, res) => {
  ok(res, await meetings.transition(req.user.id, req.params.id, req.body));
}));

router.post('/meetings/:id/feedback', authenticate, uuidParam('id'), validate({ body: v.feedback }), asyncHandler(async (req, res) => {
  created(res, await meetings.addFeedback(req.params.id, req.user.id, req.body));
}));

module.exports = router;
