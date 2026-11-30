'use strict';

/**
 * Check-in & scanner API (CK-001..CK-009).
 *
 *  Scanner (staff auth; the event is resolved from the DEVICE)
 *    POST /v1/checkins/validate                     online scan -> decision
 *    GET  /v1/checkins/bundle?deviceId=             signed offline authorization bundle
 *    POST /v1/checkins/sync                         idempotent offline batch upload
 *    POST /v1/checkins/devices/:id/heartbeat
 *    POST /v1/checkins/override                     supervisor override by check-in id
 *  Admin console
 *    GET|POST            /v1/admin/events/:eventId/devices
 *    PATCH|DELETE        /v1/admin/events/:eventId/devices/:id      POST .../devices/:id/revoke
 *    GET  /v1/admin/events/:eventId/checkin/{overview,scans,conflicts,sync-batches,occupancy}
 *    POST /v1/admin/events/:eventId/checkin/conflicts/:id/resolve
 *    POST /v1/admin/events/:eventId/scans/:id/override
 */
const express = require('express');
const { asyncHandler, ok, created, noContent, paginated } = require('../../shared/http');
const validate = require('../../shared/middleware/validate');
const { authenticate } = require('../../shared/middleware/auth');
const { guard, isUuid } = require('../../shared/middleware/guard');
const { P } = require('../../shared/permissions');
const { notFound } = require('../../shared/errors');
const { models } = require('../../database');
const C = require('../../shared/constants');
const v = require('./checkin.validation');
const scanner = require('./scanner.access');
const scans = require('./scan.service');
const offline = require('./offline.service');
const devices = require('./devices.service');
const overview = require('./overview.service');

const router = express.Router();
const idOr404 = (what) => (req, res, next) => (isUuid(req.params.id) ? next() : next(notFound(what)));

// ── Scanner ─────────────────────────────────────────────────
router.post('/checkins/validate', authenticate, validate({ body: v.validateScan }), asyncHandler(async (req, res) => {
  const { device, event } = await scanner.loadDevice(req, req.body.deviceId, P.CHECKIN_SCAN);
  scans.assertDeviceUsable(req, device);
  const result = await scans.processScan({
    req, event, device, source: C.SCAN_SOURCE.ONLINE,
    scan: { qrToken: req.body.qrToken, scannedAt: req.body.scannedAt, sessionId: req.body.sessionId, key: req.body.idempotencyKey },
  });
  device.update({ lastSeenAt: new Date(), status: C.DEVICE_STATUS.ACTIVE }).catch(() => {});
  ok(res, scans.serializeVerdict(result));
}));

router.get('/checkins/bundle', authenticate, asyncHandler(async (req, res) => {
  const { device, event } = await scanner.loadDevice(req, req.query.deviceId, P.CHECKIN_SCAN);
  scans.assertDeviceUsable(req, device);
  ok(res, await offline.buildBundle({ event, device }));
}));

router.post('/checkins/sync', authenticate, validate({ body: v.syncBatch }), asyncHandler(async (req, res) => {
  const { device, event } = await scanner.loadDevice(req, req.body.deviceId, P.CHECKIN_SCAN);
  scans.assertDeviceUsable(req, device);
  ok(res, await offline.syncBatch({ req, event, device, body: req.body }));
}));

router.post('/checkins/devices/:id/heartbeat', authenticate, validate({ body: v.heartbeat }), asyncHandler(async (req, res) => {
  const { device } = await scanner.loadDevice(req, req.params.id, P.CHECKIN_SCAN);
  scans.assertDeviceUsable(req, device);
  await device.update({ lastSeenAt: new Date(), status: C.DEVICE_STATUS.ACTIVE, ...req.body });
  ok(res, devices.serialize(await devices.loadDevice({ id: device.eventId }, device.id)));
}));

router.post('/checkins/override', authenticate, validate({ body: v.overrideById }), asyncHandler(async (req, res) => {
  if (!isUuid(req.body.checkInId)) throw notFound('Scan');
  const original = await models.CheckIn.findByPk(req.body.checkInId);
  if (!original) throw notFound('Scan');
  const event = await models.Event.findByPk(original.eventId);
  await scanner.scopeToEvent(req, event, 'Scan');
  await scanner.requirePermission(req, P.CHECKIN_OVERRIDE);
  const row = await scans.overrideScan({ req, event, original, reason: req.body.reason });
  created(res, { checkInId: row.id, decision: row.decision, official: row.official, overrideOfId: row.overrideOfId });
}));

// ── Admin: devices ──────────────────────────────────────────
const base = '/admin/events/:eventId';

router.get(`${base}/devices`, ...guard(P.CHECKIN_READ), asyncHandler(async (req, res) => {
  const { rows, counts } = await devices.list(req.ctx.event);
  ok(res, { devices: rows, counts });
}));
router.post(`${base}/devices`, ...guard(P.DEVICES_MANAGE), validate({ body: v.deviceBody }), asyncHandler(async (req, res) => {
  created(res, await devices.create(req, req.ctx.event, req.body));
}));
router.patch(`${base}/devices/:id`, ...guard(P.DEVICES_MANAGE), idOr404('Device'), validate({ body: v.devicePatch }), asyncHandler(async (req, res) => {
  ok(res, await devices.update(req, req.ctx.event, req.params.id, req.body));
}));
router.post(`${base}/devices/:id/revoke`, ...guard(P.DEVICES_MANAGE), idOr404('Device'), asyncHandler(async (req, res) => {
  ok(res, await devices.revoke(req, req.ctx.event, req.params.id));
}));
router.delete(`${base}/devices/:id`, ...guard(P.DEVICES_MANAGE), idOr404('Device'), asyncHandler(async (req, res) => {
  await devices.remove(req, req.ctx.event, req.params.id);
  noContent(res);
}));

// ── Admin: check-in reads ───────────────────────────────────
router.get(`${base}/checkin/overview`, ...guard(P.CHECKIN_READ), asyncHandler(async (req, res) => ok(res, await overview.overview(req.ctx.event))));
router.get(`${base}/checkin/occupancy`, ...guard(P.CHECKIN_READ), asyncHandler(async (req, res) => ok(res, await overview.occupancy(req.ctx.event))));
router.get(`${base}/checkin/scans`, ...guard(P.CHECKIN_READ), validate({ query: v.scanLog }), asyncHandler(async (req, res) => {
  const { rows, meta } = await overview.scanLog(req.ctx.event, req.query);
  paginated(res, rows, meta);
}));
router.get(`${base}/checkin/conflicts`, ...guard(P.CHECKIN_READ), validate({ query: v.conflictList }), asyncHandler(async (req, res) => {
  const { rows, meta } = await overview.conflicts(req.ctx.event, req.query);
  paginated(res, rows, meta);
}));
router.post(`${base}/checkin/conflicts/:id/resolve`, ...guard(P.CHECKIN_OVERRIDE), idOr404('Conflict'), validate({ body: v.resolveConflict }), asyncHandler(async (req, res) => {
  ok(res, await overview.resolveConflict(req, req.ctx.event, req.params.id, req.body));
}));
router.get(`${base}/checkin/sync-batches`, ...guard(P.CHECKIN_READ), validate({ query: v.conflictList }), asyncHandler(async (req, res) => {
  const { rows, meta } = await overview.syncBatches(req.ctx.event, req.query);
  paginated(res, rows, meta);
}));

router.post(`${base}/scans/:id/override`, ...guard(P.CHECKIN_OVERRIDE), idOr404('Scan'), validate({ body: v.override }), asyncHandler(async (req, res) => {
  const original = await models.CheckIn.findOne({ where: { id: req.params.id, eventId: req.ctx.event.id } });
  if (!original) throw notFound('Scan');
  const row = await scans.overrideScan({ req, event: req.ctx.event, original, reason: req.body.reason });
  created(res, { checkInId: row.id, decision: row.decision, official: row.official, overrideOfId: row.overrideOfId });
}));

module.exports = router;
