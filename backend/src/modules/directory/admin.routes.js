'use strict';

/**
 * Directory admin: speakers (SP-01/02), partners & booths (EX-01/02), content import (IM-01),
 * and the partner-user profile (EX-002).
 */
const express = require('express');
const { asyncHandler, ok, created, noContent, paginated, parsePagination, buildMeta, parse } = require('../../shared/http');
const validate = require('../../shared/middleware/validate');
const { guard } = require('../../shared/middleware/guard');
const { eventCrud } = require('../../shared/crud');
const { P } = require('../../shared/permissions');
const { badRequest } = require('../../shared/errors');
const { models } = require('../../database');
const speakers = require('./speakers.service');
const partners = require('./partners.service');
const imports = require('./imports.service');
const v = require('./directory.validation');

const router = express.Router();
const base = '/admin/events/:eventId';
const event = (req) => req.ctx.event;

// ── speakers ────────────────────────────────────────────────
router.get(`${base}/speakers`, ...guard(P.CONTENT_READ), validate({ query: v.listSpeakers }), asyncHandler(async (req, res) => {
  const pg = parsePagination(req.query, { maxSize: 200 });
  const { data, count } = await speakers.list(event(req), req.query, pg);
  paginated(res, data, buildMeta(pg, count));
}));
router.post(`${base}/speakers`, ...guard(P.CONTENT_WRITE), validate({ body: v.createSpeaker }), asyncHandler(async (req, res) => {
  const row = await speakers.store.create(req, event(req), { role: 'speaker', ...req.body });
  created(res, await speakers.detail(event(req), row.id));
}));
router.get(`${base}/speakers/:id`, ...guard(P.CONTENT_READ), asyncHandler(async (req, res) => ok(res, await speakers.detail(event(req), req.params.id))));
router.patch(`${base}/speakers/:id`, ...guard(P.CONTENT_WRITE), validate({ body: v.updateSpeaker }), asyncHandler(async (req, res) => {
  await speakers.store.update(req, event(req), req.params.id, req.body);
  ok(res, await speakers.detail(event(req), req.params.id));
}));
router.delete(`${base}/speakers/:id`, ...guard(P.CONTENT_WRITE), asyncHandler(async (req, res) => { await speakers.store.remove(req, event(req), req.params.id); noContent(res); }));
router.post(`${base}/speakers/:id/publish`, ...guard(P.CONTENT_PUBLISH), asyncHandler(async (req, res) => {
  await speakers.store.publish(req, event(req), req.params.id);
  ok(res, await speakers.detail(event(req), req.params.id));
}));
router.post(`${base}/speakers/:id/unpublish`, ...guard(P.CONTENT_PUBLISH), asyncHandler(async (req, res) => {
  await speakers.store.unpublish(req, event(req), req.params.id);
  ok(res, await speakers.detail(event(req), req.params.id));
}));
router.get(`${base}/speakers/:id/revisions`, ...guard(P.CONTENT_READ), asyncHandler(async (req, res) => ok(res, await speakers.store.revisions(event(req), req.params.id))));

// ── partners ────────────────────────────────────────────────
router.get(`${base}/partners`, ...guard(P.CONTENT_READ), validate({ query: v.listPartners }), asyncHandler(async (req, res) => {
  const pg = parsePagination(req.query, { maxSize: 200 });
  const { data, count } = await partners.list(event(req), req.query, pg);
  paginated(res, data, buildMeta(pg, count));
}));
router.post(`${base}/partners`, ...guard(P.CONTENT_WRITE), validate({ body: v.createPartner }), asyncHandler(async (req, res) => {
  const row = await partners.create(req, event(req), req.body);
  created(res, await partners.detail(event(req), row.id));
}));
router.get(`${base}/partners/:id`, ...guard(P.CONTENT_READ), asyncHandler(async (req, res) => ok(res, await partners.detail(event(req), req.params.id))));
router.patch(`${base}/partners/:id`, ...guard(P.CONTENT_WRITE), validate({ body: v.updatePartner }), asyncHandler(async (req, res) => {
  await partners.update(req, event(req), req.params.id, req.body);
  ok(res, await partners.detail(event(req), req.params.id));
}));
router.delete(`${base}/partners/:id`, ...guard(P.CONTENT_WRITE), asyncHandler(async (req, res) => { await partners.store.remove(req, event(req), req.params.id); noContent(res); }));
router.post(`${base}/partners/:id/publish`, ...guard(P.CONTENT_PUBLISH), asyncHandler(async (req, res) => {
  await partners.store.publish(req, event(req), req.params.id);
  ok(res, await partners.detail(event(req), req.params.id));
}));
router.post(`${base}/partners/:id/unpublish`, ...guard(P.CONTENT_PUBLISH), asyncHandler(async (req, res) => {
  await partners.store.unpublish(req, event(req), req.params.id);
  ok(res, await partners.detail(event(req), req.params.id));
}));
router.get(`${base}/partners/:id/revisions`, ...guard(P.CONTENT_READ), asyncHandler(async (req, res) => ok(res, await partners.store.revisions(event(req), req.params.id))));

router.post(`${base}/partners/:id/contacts`, ...guard(P.CONTENT_WRITE), validate({ body: v.contact }), asyncHandler(async (req, res) => created(res, await partners.addContact(req, event(req), req.params.id, req.body))));
router.delete(`${base}/partners/:id/contacts/:contactId`, ...guard(P.CONTENT_WRITE), asyncHandler(async (req, res) => {
  await partners.removeContact(req, event(req), req.params.id, req.params.contactId);
  noContent(res);
}));

eventCrud(router, {
  path: 'booths', model: models.Booth, name: 'booth', read: P.CONTENT_READ, write: P.CONTENT_WRITE,
  createSchema: v.createBooth, updateSchema: v.updateBooth, order: [['code', 'ASC']], paginateList: false,
  label: (r) => r.code, hooks: partners.booths.hooks,
});

// ── content import (IM-01) ──────────────────────────────────
/** Accepts text/csv (kind in the query string) or JSON `{ kind, rows | csv }`. */
function importInput(req) {
  if (typeof req.body === 'string') return { kind: req.query.kind, csv: req.body };
  return parse(v.importBody, req.body || {});
}

function parsedImport(req) {
  const input = importInput(req);
  if (!['speakers', 'partners'].includes(input.kind)) throw badRequest('kind must be speakers or partners', undefined, 'IMPORT_KIND_INVALID');
  return input;
}

router.post(`${base}/import/validate`, ...guard(P.CONTENT_WRITE), asyncHandler(async (req, res) => {
  const input = parsedImport(req);
  ok(res, await imports.validate(event(req), input.kind, input));
}));

router.post(`${base}/import/commit`, ...guard(P.CONTENT_WRITE), asyncHandler(async (req, res) => {
  const input = parsedImport(req);
  if (input.mode && input.mode !== 'valid_only') throw badRequest('Only mode valid_only is supported', undefined, 'IMPORT_MODE_INVALID');
  created(res, await imports.commit(req, event(req), input.kind, input));
}));

// ── partner users: their own profile only (EX-002) ──────────
const profile = '/partner/events/:eventId/profile';
router.get(profile, ...guard(P.EVENTS_READ), asyncHandler(async (req, res) => {
  ok(res, await partners.selfProfile(event(req), await partners.ownPartner(req, event(req))));
}));
router.patch(profile, ...guard(P.EVENTS_READ), validate({ body: v.partnerSelfUpdate }), asyncHandler(async (req, res) => {
  const own = await partners.ownPartner(req, event(req));
  const row = await partners.store.update(req, event(req), own.id, req.body);
  ok(res, await partners.selfProfile(event(req), row));
}));

module.exports = router;
