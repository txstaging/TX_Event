'use strict';

/**
 * Community API (mobile section 07 + event group M-11i/j). All attendee routes need a session (401 for guests).
 *
 *  Attendee
 *    GET    /v1/communities?scope=mine|discover          M-12a / M-12d / M-12b
 *    GET    /v1/communities/suggested                    Home «مجتمعات تناسبك»
 *    GET    /v1/communities/:id                          M-12c about
 *    POST   /v1/communities/:id/join                     DELETE /v1/communities/:id/membership
 *    GET|POST /v1/communities/:id/posts                  M-12e feed / M-12g create
 *    GET|DELETE /v1/posts/:id                            POST|DELETE /v1/posts/:id/like
 *    GET|POST /v1/posts/:id/comments                     M-12f
 *    DELETE /v1/comments/:id                             POST|DELETE /v1/comments/:id/like
 *    POST   /v1/posts/:id/report, /v1/comments/:id/report   M-12h
 *    GET|POST /v1/communities/:id/messages               M-11j chat (polling)
 *    POST   /v1/communities/:id/read
 *    GET    /v1/events/:eventId/group                    the event's group (created on first use)
 *  Organizer (notifications.read / notifications.send)
 *    GET|POST /v1/admin/events/:eventId/group/posts      GET|PATCH|DELETE …/group/posts/:id
 *  Platform team
 *    GET|POST /v1/platform/communities                   GET|PATCH|DELETE /v1/platform/communities/:id
 *    GET    /v1/platform/moderation/reports              POST /v1/platform/moderation/reports/:id/resolve
 */
const express = require('express');
const rateLimit = require('express-rate-limit');
const config = require('../../config');
const { asyncHandler, ok, created, noContent, paginated, parsePagination, buildMeta } = require('../../shared/http');
const validate = require('../../shared/middleware/validate');
const { authenticate, requirePlatformAdmin } = require('../../shared/middleware/auth');
const { guard, publicEvent } = require('../../shared/middleware/guard');
const { P } = require('../../shared/permissions');
const { requestLanguage } = require('../../shared/i18n');
const C = require('../../shared/constants');
const v = require('./community.validation');
const service = require('./community.service');
const posts = require('./posts.service');
const chat = require('./chat.service');
const moderation = require('./moderation.service');

const router = express.Router();
const platform = [authenticate, requirePlatformAdmin];
const TARGET = C.COMMUNITY_REPORT_TARGET;
/** The app is Arabic-first; `?lang=` / `Accept-Language` win, then the user's own language. */
const lang = (req) => requestLanguage(req, (req.user && req.user.preferredLanguage) || 'ar');

/**
 * Per-user write limits (the global limiter is per IP). Same window as the rest of the API
 * (`RATE_LIMIT_WINDOW_SECONDS`, 60 s by default); answers the standard `429 RATE_LIMITED`.
 */
const perUser = (max) => rateLimit({
  windowMs: config.rateLimit.windowSeconds * 1000,
  max,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => config.isTest,
  keyGenerator: (req) => `community:${req.user.id}`,
  handler: (req, res) => res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many requests, please slow down', correlation_id: req.ctx && req.ctx.correlationId } }),
});
const postLimit = perUser(10);
const commentLimit = perUser(30);
const messageLimit = perUser(30);
const reportLimit = perUser(10);

// ── Lists ───────────────────────────────────────────────────
router.get('/communities', authenticate, validate({ query: v.list }), asyncHandler(async (req, res) => {
  if (req.query.scope === 'mine') return ok(res, await service.listMine(req.user, lang(req)));
  const pg = parsePagination(req.query);
  const { featured, rows, total } = await service.discover(req.user, { q: req.query.q, interest: req.query.interest, limit: pg.limit, offset: pg.offset }, lang(req));
  return paginated(res, rows, buildMeta(pg, total), { featured });
}));

router.get('/communities/suggested', authenticate, validate({ query: v.suggested }), asyncHandler(async (req, res) => {
  ok(res, await service.suggestedFor(req.user, { limit: req.query.limit, lang: lang(req) }));
}));

router.get('/events/:eventId/group', authenticate, publicEvent, asyncHandler(async (req, res) => {
  ok(res, await service.eventGroupFor(req.user, req.ctx.event, lang(req)));
}));

// ── One community ───────────────────────────────────────────
router.get('/communities/:id', authenticate, asyncHandler(async (req, res) => ok(res, await service.getAbout(req.user, req.params.id, lang(req)))));
router.post('/communities/:id/join', authenticate, asyncHandler(async (req, res) => ok(res, await service.join(req.user, req.params.id))));
router.delete('/communities/:id/membership', authenticate, asyncHandler(async (req, res) => ok(res, await service.leave(req.user, req.params.id))));
router.post('/communities/:id/read', authenticate, asyncHandler(async (req, res) => ok(res, await service.markRead(req.user, req.params.id))));

// ── Posts ───────────────────────────────────────────────────
router.get('/communities/:id/posts', authenticate, validate({ query: v.posts }), asyncHandler(async (req, res) => {
  const { rows, meta } = await posts.listPosts(req.user, req.params.id, req.query, lang(req));
  paginated(res, rows, meta);
}));
router.post('/communities/:id/posts', authenticate, postLimit, validate({ body: v.createPost }), asyncHandler(async (req, res) => {
  created(res, await posts.createPost(req.user, req.params.id, req.body, lang(req)));
}));
router.get('/posts/:id', authenticate, asyncHandler(async (req, res) => ok(res, await posts.getPost(req.user, req.params.id, lang(req)))));
router.delete('/posts/:id', authenticate, asyncHandler(async (req, res) => { await posts.deletePost(req.user, req.params.id); noContent(res); }));
router.post('/posts/:id/like', authenticate, asyncHandler(async (req, res) => ok(res, await posts.likePost(req.user, req.params.id, true))));
router.delete('/posts/:id/like', authenticate, asyncHandler(async (req, res) => ok(res, await posts.likePost(req.user, req.params.id, false))));
router.post('/posts/:id/report', authenticate, reportLimit, validate({ body: v.report }), asyncHandler(async (req, res) => {
  created(res, await posts.report(req.user, TARGET.POST, req.params.id, req.body));
}));

// ── Comments ────────────────────────────────────────────────
router.get('/posts/:id/comments', authenticate, validate({ query: v.comments }), asyncHandler(async (req, res) => {
  const { rows, meta, commentCount } = await posts.listComments(req.user, req.params.id, req.query);
  paginated(res, rows, meta, { commentCount });
}));
router.post('/posts/:id/comments', authenticate, commentLimit, validate({ body: v.createComment }), asyncHandler(async (req, res) => {
  created(res, await posts.createComment(req.user, req.params.id, req.body));
}));
router.delete('/comments/:id', authenticate, asyncHandler(async (req, res) => { await posts.deleteComment(req.user, req.params.id); noContent(res); }));
router.post('/comments/:id/like', authenticate, asyncHandler(async (req, res) => ok(res, await posts.likeComment(req.user, req.params.id, true))));
router.delete('/comments/:id/like', authenticate, asyncHandler(async (req, res) => ok(res, await posts.likeComment(req.user, req.params.id, false))));
router.post('/comments/:id/report', authenticate, reportLimit, validate({ body: v.report }), asyncHandler(async (req, res) => {
  created(res, await posts.report(req.user, TARGET.COMMENT, req.params.id, req.body));
}));

// ── Chat ────────────────────────────────────────────────────
router.get('/communities/:id/messages', authenticate, validate({ query: v.messages }), asyncHandler(async (req, res) => {
  const { rows, meta } = await chat.listMessages(req.user, req.params.id, req.query);
  paginated(res, rows, meta);
}));
router.post('/communities/:id/messages', authenticate, messageLimit, validate({ body: v.sendMessage }), asyncHandler(async (req, res) => {
  created(res, await chat.sendMessage(req.user, req.params.id, req.body));
}));

// ── Organizer: the event's group ────────────────────────────
const groupBase = '/admin/events/:eventId/group/posts';
router.get(groupBase, ...guard(P.NOTIFICATIONS_READ), validate({ query: v.groupPosts }), asyncHandler(async (req, res) => {
  const { rows, meta, group } = await moderation.listGroupPosts(req.ctx.event, req.query);
  paginated(res, rows, meta, { group });
}));
router.post(groupBase, ...guard(P.NOTIFICATIONS_SEND), validate({ body: v.createGroupPost }), asyncHandler(async (req, res) => {
  created(res, await moderation.createGroupPost(req, req.ctx.event, req.body));
}));
router.get(`${groupBase}/:id`, ...guard(P.NOTIFICATIONS_READ), asyncHandler(async (req, res) => ok(res, await moderation.getGroupPost(req.ctx.event, req.params.id))));
router.patch(`${groupBase}/:id`, ...guard(P.NOTIFICATIONS_SEND), validate({ body: v.updateGroupPost }), asyncHandler(async (req, res) => {
  ok(res, await moderation.updateGroupPost(req, req.ctx.event, req.params.id, req.body));
}));
router.delete(`${groupBase}/:id`, ...guard(P.NOTIFICATIONS_SEND), asyncHandler(async (req, res) => {
  await moderation.deleteGroupPost(req, req.ctx.event, req.params.id);
  noContent(res);
}));

// ── Platform team ───────────────────────────────────────────
router.get('/platform/communities', ...platform, validate({ query: v.platformCommunities }), asyncHandler(async (req, res) => {
  const { rows, meta } = await moderation.listCommunities(req.query);
  paginated(res, rows, meta);
}));
router.post('/platform/communities', ...platform, validate({ body: v.createCommunity }), asyncHandler(async (req, res) => created(res, await moderation.createCommunity(req, req.body))));
router.get('/platform/communities/:id', ...platform, asyncHandler(async (req, res) => ok(res, await moderation.getCommunity(req.params.id))));
router.patch('/platform/communities/:id', ...platform, validate({ body: v.updateCommunity }), asyncHandler(async (req, res) => ok(res, await moderation.updateCommunity(req, req.params.id, req.body))));
router.delete('/platform/communities/:id', ...platform, asyncHandler(async (req, res) => { await moderation.archiveCommunity(req, req.params.id); noContent(res); }));

router.get('/platform/moderation/reports', ...platform, validate({ query: v.reports }), asyncHandler(async (req, res) => {
  const { rows, meta } = await moderation.listReports(req.query);
  paginated(res, rows, meta);
}));
router.post('/platform/moderation/reports/:id/resolve', ...platform, validate({ body: v.resolveReport }), asyncHandler(async (req, res) => {
  ok(res, await moderation.resolveReport(req, req.params.id, req.body));
}));

module.exports = router;
