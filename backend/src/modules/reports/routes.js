'use strict';

/**
 * Dashboard, reports and exports (OP-005, OP-006).
 *    GET  /v1/admin/events/:eventId/dashboard                       reports.read
 *    GET  /v1/admin/events/:eventId/reports                         hub: list + recent exports
 *    GET  /v1/admin/events/:eventId/reports/:kind?from=&to=         registrations | purchases* | admissions-scans | meetings | news-content | ai-usage
 *    GET  /v1/admin/events/:eventId/exports                         export history
 *    POST /v1/admin/events/:eventId/exports                         exports.create
 *    GET  /v1/admin/events/:eventId/exports/:id                     status
 *    GET  /v1/admin/events/:eventId/exports/:id/download            exports.create (streams the CSV, audited)
 *  (* finance-bearing: reports.finance)
 */
const express = require('express');
const { z } = require('zod');
const { asyncHandler, ok, created, paginated } = require('../../shared/http');
const validate = require('../../shared/middleware/validate');
const { guard, isUuid } = require('../../shared/middleware/guard');
const { P } = require('../../shared/permissions');
const { notFound } = require('../../shared/errors');
const dashboard = require('./dashboard.service');
const reports = require('./report.service');
const exportsService = require('./exports.service');
const { parseRange } = require('./stats');

const router = express.Router();
const base = '/admin/events/:eventId';

const rangeQuery = z.object({ from: z.string().optional(), to: z.string().optional() });
const createExport = z.object({
  kind: z.enum(exportsService.KINDS),
  params: z.object({ from: z.string().optional(), to: z.string().optional() }).default({}),
});
const listQuery = z.object({ page: z.coerce.number().optional(), pageSize: z.coerce.number().optional() });
const idOr404 = (req, res, next) => (isUuid(req.params.id) ? next() : next(notFound('Export')));

router.get(`${base}/dashboard`, ...guard(P.REPORTS_READ), asyncHandler(async (req, res) => {
  ok(res, await dashboard.dashboard(req.ctx.event, { finance: req.ctx.permissions.has(P.REPORTS_FINANCE) }));
}));

router.get(`${base}/reports`, ...guard(P.REPORTS_READ), asyncHandler(async (req, res) => {
  ok(res, await reports.hub(req.ctx.event, req.ctx.permissions.has(P.REPORTS_FINANCE)));
}));

router.get(`${base}/reports/:kind`, ...guard(P.REPORTS_READ), validate({ query: rangeQuery }), asyncHandler(async (req, res) => {
  ok(res, await reports.build(req, req.params.kind, parseRange(req.query)));
}));

router.get(`${base}/exports`, ...guard(P.REPORTS_READ), validate({ query: listQuery }), asyncHandler(async (req, res) => {
  const { rows, meta } = await exportsService.list(req.ctx.event, req.query);
  paginated(res, rows, meta);
}));

router.post(`${base}/exports`, ...guard(P.EXPORTS_CREATE), validate({ body: createExport }), asyncHandler(async (req, res) => {
  created(res, await exportsService.create(req, req.ctx.event, req.body));
}));

router.get(`${base}/exports/:id`, ...guard(P.REPORTS_READ), idOr404, asyncHandler(async (req, res) => {
  ok(res, exportsService.serialize(await exportsService.load(req.ctx.event, req.params.id)));
}));

router.get(`${base}/exports/:id/download`, ...guard(P.EXPORTS_CREATE), idOr404, asyncHandler(async (req, res, next) => {
  const { filePath, fileName } = await exportsService.prepareDownload(req, req.ctx.event, req.params.id);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(filePath, (err) => err && next(err));
}));

module.exports = router;
