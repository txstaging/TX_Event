'use strict';

/**
 * Audit log (screen AU-01): read-only. The AuditEvent model rejects updates and deletes, and there are no write
 * endpoints here: "Entries can't be edited".
 *    GET /v1/admin/events/:eventId/audit?action=&actor=&from=&to=&result=&q=&page=
 *    GET /v1/admin/events/:eventId/audit/:id        before -> after, correlation id
 */
const express = require('express');
const { z } = require('zod');
const { Op } = require('sequelize');
const { asyncHandler, ok, paginated, paginate } = require('../../shared/http');
const validate = require('../../shared/middleware/validate');
const { guard, isUuid } = require('../../shared/middleware/guard');
const { P } = require('../../shared/permissions');
const { notFound } = require('../../shared/errors');
const { models } = require('../../database');

const router = express.Router();
const NOTICE = "Entries can't be edited";

const listQuery = z.object({
  action: z.string().trim().max(100).optional(),
  actor: z.string().trim().max(160).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  result: z.enum(['success', 'denied', 'failed']).optional(),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().optional(),
  pageSize: z.coerce.number().optional(),
});

const escapeLike = (v) => v.replace(/[\\%_]/g, '\\$&');
const contains = (v) => ({ [Op.iLike]: `%${escapeLike(v)}%` });

const row = (a) => ({ id: a.id, at: a.createdAt, actor: a.actorLabel, actorId: a.actorId, actorRole: a.actorRole, action: a.action, objectType: a.objectType, objectId: a.objectId, objectLabel: a.objectLabel, result: a.result, reason: a.reason, correlationId: a.correlationId });

router.get('/admin/events/:eventId/audit', ...guard(P.AUDIT_READ), validate({ query: listQuery }), asyncHandler(async (req, res) => {
  const q = req.query;
  const where = { eventId: req.ctx.event.id };
  if (q.action) where.action = contains(q.action);
  if (q.result) where.result = q.result;
  if (q.actor) where[Op.and] = [...(where[Op.and] || []), { [Op.or]: [{ actorLabel: contains(q.actor) }, ...(isUuid(q.actor) ? [{ actorId: q.actor }] : [])] }];
  if (q.from || q.to) where.createdAt = { ...(q.from && { [Op.gte]: q.from }), ...(q.to && { [Op.lte]: q.to }) };
  if (q.q) where[Op.or] = [{ action: contains(q.q) }, { objectLabel: contains(q.q) }, { actorLabel: contains(q.q) }, { objectId: q.q }];
  const { rows, meta } = await paginate(models.AuditEvent, q, { where, order: [['createdAt', 'DESC']] }, { defaultSize: 25 });
  paginated(res, rows.map(row), meta, { notice: NOTICE, immutable: true });
}));

router.get('/admin/events/:eventId/audit/:id', ...guard(P.AUDIT_READ), asyncHandler(async (req, res) => {
  if (!isUuid(req.params.id)) throw notFound('Audit entry');
  const entry = await models.AuditEvent.findOne({ where: { id: req.params.id, eventId: req.ctx.event.id } });
  if (!entry) throw notFound('Audit entry');
  ok(res, { ...row(entry), before: entry.before, after: entry.after, ip: entry.ip, userAgent: entry.userAgent, notice: NOTICE, immutable: true });
}));

module.exports = router;
