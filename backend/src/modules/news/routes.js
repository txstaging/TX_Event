'use strict';

/**
 * News Hub routes (paths relative to /v1).
 *  Admin: /admin/events/:eventId/news[...]  and  POST /admin/ai/news-enrich (SRS alias)
 *  Attendee: /events/:eventId/news[...]
 *  App News tab (M-13a/b, signed-in users only): GET /news/categories, GET /news, GET /news/:id, POST /news/:id/view
 *  Platform editorial team: /platform/news[...] (same workflow as the event News Hub) and /platform/news/categories
 */
const express = require('express');
const { asyncHandler, ok, created, noContent, paginated, parsePagination, buildMeta } = require('../../shared/http');
const validate = require('../../shared/middleware/validate');
const { optionalAuth, authenticate, requirePlatformAdmin } = require('../../shared/middleware/auth');
const { guard, publicEvent, isUuid } = require('../../shared/middleware/guard');
const { notFound } = require('../../shared/errors');
const { P } = require('../../shared/permissions');
const { requestLanguage } = require('../../shared/i18n');
const C = require('../../shared/constants');
const analytics = require('../../shared/services/analytics');
const aiJobs = require('../ai/aiJobs.service');
const service = require('./news.service');
const feed = require('./feed.service');
const platformFeed = require('./platformFeed.service');
const v = require('./news.validation');

const router = express.Router();
const admin = '/admin/events/:eventId/news';
const ev = (req) => req.ctx.event;

// ── admin: CRUD ──────────────────────────────────────────────────────────────────────────
router.get(admin, ...guard(P.NEWS_READ), validate({ query: v.listNews }), asyncHandler(async (req, res) => {
  const pg = parsePagination(req.query);
  const { rows, count, counts } = await service.list(ev(req), req.query, pg);
  paginated(res, rows, buildMeta(pg, count), { counts });
}));

router.post(admin, ...guard(P.NEWS_WRITE), validate({ body: v.createNews }), asyncHandler(async (req, res) => {
  created(res, await service.create(req, ev(req), req.body));
}));

router.get(`${admin}/:id`, ...guard(P.NEWS_READ), asyncHandler(async (req, res) => ok(res, await service.detail(ev(req), req.params.id))));
router.get(`${admin}/:id/checks`, ...guard(P.NEWS_READ), asyncHandler(async (req, res) => {
  ok(res, service.checksFor(await service.findItem(ev(req), req.params.id), ev(req)));
}));

router.patch(`${admin}/:id`, ...guard(P.NEWS_WRITE), validate({ body: v.updateNews }), asyncHandler(async (req, res) => {
  ok(res, await service.update(req, ev(req), req.params.id, req.body));
}));

// ── admin: workflow ──────────────────────────────────────────────────────────────────────
router.post(`${admin}/:id/submit`, ...guard(P.NEWS_WRITE), asyncHandler(async (req, res) => ok(res, await service.submit(req, ev(req), req.params.id))));
router.post(`${admin}/:id/approve`, ...guard(P.NEWS_APPROVE), validate({ body: v.note }), asyncHandler(async (req, res) => ok(res, await service.approve(req, ev(req), req.params.id, req.body.note))));
router.post(`${admin}/:id/request-changes`, ...guard(P.NEWS_APPROVE), validate({ body: v.note }), asyncHandler(async (req, res) => ok(res, await service.requestChanges(req, ev(req), req.params.id, req.body.note))));
router.post(`${admin}/:id/publish`, ...guard(P.NEWS_APPROVE), asyncHandler(async (req, res) => ok(res, await service.publish(req, ev(req), req.params.id))));
router.post(`${admin}/:id/schedule`, ...guard(P.NEWS_APPROVE), validate({ body: v.schedule }), asyncHandler(async (req, res) => ok(res, await service.schedule(req, ev(req), req.params.id, req.body.scheduledAt))));
router.post(`${admin}/:id/correct`, ...guard(P.NEWS_APPROVE), validate({ body: v.correct }), asyncHandler(async (req, res) => ok(res, await service.correct(req, ev(req), req.params.id, req.body))));
router.post(`${admin}/:id/retract`, ...guard(P.NEWS_APPROVE), validate({ body: v.retract }), asyncHandler(async (req, res) => ok(res, await service.retract(req, ev(req), req.params.id, req.body.reason))));

// ── admin: AI draft assist (NH-008) ──────────────────────────────────────────────────────
const enrichHandler = (getItemId) => asyncHandler(async (req, res) => {
  const item = await service.findItem(ev(req), getItemId(req));
  const job = await aiJobs.enqueueNewsEnrich({ event: ev(req), user: req.user, item, tasks: req.body.tasks, idempotencyKey: req.get('idempotency-key') });
  res.status(202).json({ data: aiJobs.serialize(job) });
});

router.post(`${admin}/:id/ai-enrich`, ...guard(P.NEWS_WRITE), validate({ body: v.enrich }), enrichHandler((req) => req.params.id));

/** SRS-named alias: the event comes from the body, so it is injected before the usual guard resolves the scope. */
const eventFromBody = (req, res, next) => {
  req.params.eventId = req.body && req.body.eventId;
  next();
};
router.post('/admin/ai/news-enrich', eventFromBody, ...guard(P.NEWS_WRITE), validate({ body: v.enrichAlias }), enrichHandler((req) => req.body.newsItemId));

router.get('/admin/events/:eventId/ai-jobs/:id', ...guard(P.NEWS_READ), asyncHandler(async (req, res) => {
  ok(res, aiJobs.serialize(await aiJobs.getJob(ev(req).id, req.params.id)));
}));

router.post(`${admin}/:id/ai-suggestions/:jobId/insert`, ...guard(P.NEWS_WRITE), validate({ body: v.insert }), asyncHandler(async (req, res) => {
  ok(res, await service.insertSuggestions(req, ev(req), req.params.id, req.params.jobId, req.body.fields));
}));

// ── attendee ─────────────────────────────────────────────────────────────────────────────
const pub = '/events/:eventId/news';

router.get(pub, optionalAuth, publicEvent, validate({ query: v.feedQuery }), asyncHandler(async (req, res) => {
  const lang = requestLanguage(req, ev(req).defaultLanguage);
  const pg = parsePagination(req.query);
  const { rows, count } = await feed.list({ event: ev(req), user: req.user, query: req.query, lang, pg });
  paginated(res, rows, buildMeta(pg, count));
}));

router.get(`${pub}/:id`, optionalAuth, publicEvent, asyncHandler(async (req, res) => {
  const { view } = await feed.get({ event: ev(req), user: req.user, id: req.params.id, lang: requestLanguage(req, ev(req).defaultLanguage) });
  ok(res, view);
}));

const track = (name) => asyncHandler(async (req, res) => {
  const { item } = await feed.get({ event: ev(req), user: req.user, id: req.params.id, lang: 'en', detail: false });
  analytics.track(name, { req, eventId: ev(req).id, userId: req.user && req.user.id, metadata: { newsItemId: item.id, feed: item.feed, type: item.type } });
  ok(res, { recorded: true });
});
router.post(`${pub}/:id/view`, optionalAuth, publicEvent, track(C.ANALYTICS.NEWS_VIEW));
router.post(`${pub}/:id/click`, optionalAuth, publicEvent, track(C.ANALYTICS.NEWS_CLICK));

// ── app News tab: platform editorial feed (M-13a/b). Guests get 401 and the app shows the sign-in sheet (M-13d) ──
const idOr404 = (req, res, next) => (isUuid(req.params.id) ? next() : next(notFound('News item')));
const readerLanguage = (req) => requestLanguage(req, req.user.preferredLanguage || 'ar');

router.get('/news/categories', authenticate, asyncHandler(async (req, res) => ok(res, await platformFeed.categories(readerLanguage(req)))));

router.get('/news', authenticate, validate({ query: v.platformFeedQuery }), asyncHandler(async (req, res) => {
  const pg = parsePagination(req.query);
  const { featured, rows, count } = await platformFeed.list({ query: req.query, lang: readerLanguage(req), pg });
  paginated(res, rows, buildMeta(pg, count), { featured });
}));

router.get('/news/:id', authenticate, idOr404, asyncHandler(async (req, res) => {
  ok(res, (await platformFeed.get({ id: req.params.id, lang: readerLanguage(req) })).view);
}));

router.post('/news/:id/view', authenticate, idOr404, asyncHandler(async (req, res) => {
  const item = await platformFeed.findLive(req.params.id);
  analytics.track(C.ANALYTICS.NEWS_VIEW, { req, userId: req.user.id, metadata: { newsItemId: item.id, scope: item.scope, category: item.categoryKey } });
  ok(res, { recorded: true });
}));

// ── platform editorial team: categories ──────────────────────────────────────────────────
const platform = [authenticate, requirePlatformAdmin];
const desk = '/platform/news';
const PLATFORM = service.PLATFORM;

router.get(`${desk}/categories`, ...platform, asyncHandler(async (req, res) => ok(res, await platformFeed.adminCategories())));
router.post(`${desk}/categories`, ...platform, validate({ body: v.createCategory }), asyncHandler(async (req, res) => created(res, await platformFeed.createCategory(req, req.body))));
router.patch(`${desk}/categories/:key`, ...platform, validate({ body: v.updateCategory }), asyncHandler(async (req, res) => ok(res, await platformFeed.updateCategory(req, req.params.key, req.body))));
router.delete(`${desk}/categories/:key`, ...platform, asyncHandler(async (req, res) => { await platformFeed.deleteCategory(req, req.params.key); noContent(res); }));

// ── platform editorial team: articles (the News Hub workflow without an event) ───────────
router.get(desk, ...platform, validate({ query: v.listPlatformNews }), asyncHandler(async (req, res) => {
  const pg = parsePagination(req.query);
  const { rows, count, counts } = await service.list(PLATFORM, req.query, pg);
  paginated(res, rows, buildMeta(pg, count), { counts });
}));
router.post(desk, ...platform, validate({ body: v.createPlatformNews }), asyncHandler(async (req, res) => created(res, await service.create(req, PLATFORM, req.body))));
router.get(`${desk}/:id`, ...platform, idOr404, asyncHandler(async (req, res) => ok(res, await service.detail(PLATFORM, req.params.id))));
router.get(`${desk}/:id/checks`, ...platform, idOr404, asyncHandler(async (req, res) => ok(res, service.checksFor(await service.findItem(PLATFORM, req.params.id), PLATFORM))));
router.patch(`${desk}/:id`, ...platform, idOr404, validate({ body: v.updatePlatformNews }), asyncHandler(async (req, res) => ok(res, await service.update(req, PLATFORM, req.params.id, req.body))));
router.post(`${desk}/:id/submit`, ...platform, idOr404, asyncHandler(async (req, res) => ok(res, await service.submit(req, PLATFORM, req.params.id))));
router.post(`${desk}/:id/approve`, ...platform, idOr404, validate({ body: v.note }), asyncHandler(async (req, res) => ok(res, await service.approve(req, PLATFORM, req.params.id, req.body.note))));
router.post(`${desk}/:id/request-changes`, ...platform, idOr404, validate({ body: v.note }), asyncHandler(async (req, res) => ok(res, await service.requestChanges(req, PLATFORM, req.params.id, req.body.note))));
router.post(`${desk}/:id/publish`, ...platform, idOr404, asyncHandler(async (req, res) => ok(res, await service.publish(req, PLATFORM, req.params.id))));
router.post(`${desk}/:id/schedule`, ...platform, idOr404, validate({ body: v.schedule }), asyncHandler(async (req, res) => ok(res, await service.schedule(req, PLATFORM, req.params.id, req.body.scheduledAt))));
router.post(`${desk}/:id/correct`, ...platform, idOr404, validate({ body: v.correct }), asyncHandler(async (req, res) => ok(res, await service.correct(req, PLATFORM, req.params.id, req.body))));
router.post(`${desk}/:id/retract`, ...platform, idOr404, validate({ body: v.retract }), asyncHandler(async (req, res) => ok(res, await service.retract(req, PLATFORM, req.params.id, req.body.reason))));
router.post(`${desk}/:id/feature`, ...platform, idOr404, validate({ body: v.feature }), asyncHandler(async (req, res) => ok(res, await service.setFeatured(req, PLATFORM, req.params.id, req.body.featured))));

module.exports = router;
