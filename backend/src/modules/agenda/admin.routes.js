'use strict';

/**
 * Agenda admin routes (organizer console): AG-01 grid, AG-02 reference data, AG-03 list, AG-05 edit.
 */
const express = require('express');
const { asyncHandler, ok, created, noContent, paginated, parsePagination, buildMeta } = require('../../shared/http');
const validate = require('../../shared/middleware/validate');
const { guard } = require('../../shared/middleware/guard');
const { eventCrud } = require('../../shared/crud');
const { P } = require('../../shared/permissions');
const { conflict } = require('../../shared/errors');
const { models } = require('../../database');
const service = require('./sessions.service');
const v = require('./agenda.validation');

const router = express.Router();
const base = '/admin/events/:eventId';
const event = (req) => req.ctx.event;

// ── AG-02 session types + reference data ────────────────────
eventCrud(router, {
  path: 'session-types', model: models.SessionType, name: 'session_type', read: P.CONTENT_READ, write: P.CONTENT_WRITE,
  createSchema: v.createSessionType, updateSchema: v.updateSessionType, order: [['createdAt', 'ASC']], paginateList: false,
  label: (r) => r.key,
  hooks: {
    beforeCreate: async (req, data) => {
      if (await models.SessionType.count({ where: { eventId: event(req).id, key: data.key } })) throw conflict('A session type with this key already exists', 'SESSION_TYPE_EXISTS');
      return { defaultBookingRule: 'first_come', ...data };
    },
    beforeDelete: async (req, row) => {
      if (await models.Session.count({ where: { sessionTypeId: row.id } })) throw conflict('Sessions use this type', 'SESSION_TYPE_IN_USE');
    },
  },
});

router.get(`${base}/agenda/reference`, ...guard(P.CONTENT_READ), asyncHandler(async (req, res) => ok(res, await service.reference(event(req)))));
router.get(`${base}/agenda/grid`, ...guard(P.CONTENT_READ), validate({ query: v.gridQuery }), asyncHandler(async (req, res) => ok(res, await service.grid(event(req), req.query))));
router.get(`${base}/preview/agenda`, ...guard(P.CONTENT_READ), asyncHandler(async (req, res) => ok(res, await service.previewAgenda(event(req), req.query.passTypeId))));

// ── sessions ────────────────────────────────────────────────
router.get(`${base}/sessions`, ...guard(P.CONTENT_READ), validate({ query: v.listSessions }), asyncHandler(async (req, res) => {
  const pg = parsePagination(req.query, { maxSize: 200 });
  const { data, count } = await service.list(event(req), req.query, pg);
  paginated(res, data, buildMeta(pg, count));
}));

router.post(`${base}/sessions`, ...guard(P.CONTENT_WRITE), validate({ body: v.createSession }), asyncHandler(async (req, res) => created(res, await service.create(req, event(req), req.body))));
router.get(`${base}/sessions/:id`, ...guard(P.CONTENT_READ), asyncHandler(async (req, res) => ok(res, await service.get(event(req), req.params.id))));
router.patch(`${base}/sessions/:id`, ...guard(P.CONTENT_WRITE), validate({ body: v.updateSession }), asyncHandler(async (req, res) => ok(res, await service.update(req, event(req), req.params.id, req.body))));
router.delete(`${base}/sessions/:id`, ...guard(P.CONTENT_WRITE), asyncHandler(async (req, res) => { await service.remove(req, event(req), req.params.id); noContent(res); }));
router.post(`${base}/sessions/:id/publish`, ...guard(P.CONTENT_PUBLISH), asyncHandler(async (req, res) => ok(res, await service.publish(req, event(req), req.params.id))));
router.post(`${base}/sessions/:id/unpublish`, ...guard(P.CONTENT_PUBLISH), asyncHandler(async (req, res) => ok(res, await service.unpublish(req, event(req), req.params.id))));
router.post(`${base}/sessions/:id/cancel`, ...guard(P.CONTENT_WRITE), validate({ body: v.cancelSession }), asyncHandler(async (req, res) => ok(res, await service.cancel(req, event(req), req.params.id, req.body.reason))));
router.get(`${base}/sessions/:id/rule-changes`, ...guard(P.CONTENT_READ), asyncHandler(async (req, res) => ok(res, await service.ruleChanges(event(req), req.params.id))));

module.exports = router;
