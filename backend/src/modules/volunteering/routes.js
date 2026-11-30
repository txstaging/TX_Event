'use strict';

/**
 * Volunteering (mobile v3 · section 11)
 *  Attendee
 *   GET    /v1/volunteer-opportunities?city=&organizerId=&eventId=   M-05 card, M-08e, list (public, optional auth)
 *   GET    /v1/volunteer-opportunities/:id                           M-17a
 *   POST   /v1/volunteer-opportunities/:id/applications              M-17b
 *   GET    /v1/me/volunteer-applications[/:id]                       M-08b card, M-17c status, M-17d pass, M-17e not accepted
 *   DELETE /v1/me/volunteer-applications/:id                         cancel
 *  Organizer
 *   CRUD   /v1/admin/events/:eventId/volunteer-opportunities   POST …/:id/open   POST …/:id/close
 *   GET    /v1/admin/events/:eventId/volunteer-applications[/:id]   POST …/:id/{review|accept|reject}
 */
const express = require('express');
const { asyncHandler, ok, created, noContent, paginated, parsePagination, buildMeta } = require('../../shared/http');
const validate = require('../../shared/middleware/validate');
const { authenticate, optionalAuth } = require('../../shared/middleware/auth');
const { guard, isUuid } = require('../../shared/middleware/guard');
const { requestLanguage } = require('../../shared/i18n');
const { notFound } = require('../../shared/errors');
const { P } = require('../../shared/permissions');
const v = require('./volunteering.validation');
const opportunities = require('./opportunities.service');
const applications = require('./applications.service');

const router = express.Router();

const uuidParam = (what) => (req, res, next) => (isUuid(req.params.id) ? next() : next(notFound(what)));
const opportunityId = uuidParam('Volunteer opportunity');
const applicationId = uuidParam('Volunteer application');
/** `?lang=` / Accept-Language; null lets each record fall back to its event's default language. */
const langOf = (req) => requestLanguage(req, null);

// ── Attendee: opportunities ─────────────────────────────────
router.get('/volunteer-opportunities', optionalAuth, validate({ query: v.publicList }), asyncHandler(async (req, res) => {
  const pg = parsePagination(req.query);
  const { city, organizerId, eventId } = req.query;
  const { rows, total } = await opportunities.searchOpen({ user: req.user, lang: langOf(req), city, organizerId, eventId, limit: pg.limit, offset: pg.offset });
  paginated(res, rows, buildMeta(pg, total));
}));

router.get('/volunteer-opportunities/:id', optionalAuth, opportunityId, asyncHandler(async (req, res) => {
  ok(res, await opportunities.getPublic(req.params.id, { user: req.user, lang: langOf(req) }));
}));

router.post('/volunteer-opportunities/:id/applications', authenticate, opportunityId, validate({ body: v.apply }), asyncHandler(async (req, res) => {
  created(res, await applications.apply(req.user, req.params.id, req.body, { lang: langOf(req) }));
}));

// ── Attendee: my applications ───────────────────────────────
router.get('/me/volunteer-applications', authenticate, validate({ query: v.myList }), asyncHandler(async (req, res) => {
  const pg = parsePagination(req.query);
  const { status, eventId } = req.query;
  const { rows, total } = await applications.listMine(req.user, { status, eventId, lang: langOf(req), limit: pg.limit, offset: pg.offset });
  paginated(res, rows, buildMeta(pg, total));
}));

router.get('/me/volunteer-applications/:id', authenticate, applicationId, asyncHandler(async (req, res) => {
  ok(res, await applications.getMine(req.user, req.params.id, { lang: langOf(req) }));
}));

router.delete('/me/volunteer-applications/:id', authenticate, applicationId, asyncHandler(async (req, res) => {
  await applications.cancelMine(req.user, req.params.id);
  noContent(res);
}));

// ── Organizer: opportunities ────────────────────────────────
const adminOpportunities = '/admin/events/:eventId/volunteer-opportunities';

router.get(adminOpportunities, ...guard(P.VOLUNTEERS_READ), validate({ query: v.opportunityList }), asyncHandler(async (req, res) => {
  const pg = parsePagination(req.query);
  const { rows, total } = await opportunities.adminList(req.ctx.event, { status: req.query.status, limit: pg.limit, offset: pg.offset });
  paginated(res, rows, buildMeta(pg, total));
}));

router.post(adminOpportunities, ...guard(P.VOLUNTEERS_MANAGE), validate({ body: v.opportunityCreate }), asyncHandler(async (req, res) => {
  created(res, await opportunities.create(req, req.body));
}));

router.get(`${adminOpportunities}/:id`, ...guard(P.VOLUNTEERS_READ), opportunityId, asyncHandler(async (req, res) => {
  ok(res, await opportunities.adminGet(req.ctx.event, req.params.id));
}));

router.patch(`${adminOpportunities}/:id`, ...guard(P.VOLUNTEERS_MANAGE), opportunityId, validate({ body: v.opportunityUpdate }), asyncHandler(async (req, res) => {
  ok(res, await opportunities.update(req, req.params.id, req.body));
}));

router.delete(`${adminOpportunities}/:id`, ...guard(P.VOLUNTEERS_MANAGE), opportunityId, asyncHandler(async (req, res) => {
  await opportunities.remove(req, req.params.id);
  noContent(res);
}));

router.post(`${adminOpportunities}/:id/open`, ...guard(P.VOLUNTEERS_MANAGE), opportunityId, asyncHandler(async (req, res) => {
  ok(res, await opportunities.open(req, req.params.id));
}));

router.post(`${adminOpportunities}/:id/close`, ...guard(P.VOLUNTEERS_MANAGE), opportunityId, asyncHandler(async (req, res) => {
  ok(res, await opportunities.close(req, req.params.id));
}));

// ── Organizer: applications ─────────────────────────────────
const adminApplications = '/admin/events/:eventId/volunteer-applications';

router.get(adminApplications, ...guard(P.VOLUNTEERS_READ), validate({ query: v.applicationList }), asyncHandler(async (req, res) => {
  const pg = parsePagination(req.query, { maxSize: 200 });
  const { opportunityId: oppId, roleId, status, q } = req.query;
  const { rows, total } = await applications.adminList(req.ctx.event, { opportunityId: oppId, roleId, status, q, limit: pg.limit, offset: pg.offset });
  paginated(res, rows, buildMeta(pg, total));
}));

router.get(`${adminApplications}/:id`, ...guard(P.VOLUNTEERS_READ), applicationId, asyncHandler(async (req, res) => {
  ok(res, await applications.adminGet(req.ctx.event, req.params.id));
}));

router.post(`${adminApplications}/:id/review`, ...guard(P.VOLUNTEERS_MANAGE), applicationId, asyncHandler(async (req, res) => {
  ok(res, await applications.review(req, req.params.id));
}));

router.post(`${adminApplications}/:id/accept`, ...guard(P.VOLUNTEERS_MANAGE), applicationId, validate({ body: v.accept }), asyncHandler(async (req, res) => {
  ok(res, await applications.accept(req, req.params.id, req.body));
}));

router.post(`${adminApplications}/:id/reject`, ...guard(P.VOLUNTEERS_MANAGE), applicationId, validate({ body: v.reject }), asyncHandler(async (req, res) => {
  ok(res, await applications.reject(req, req.params.id, req.body));
}));

module.exports = router;
