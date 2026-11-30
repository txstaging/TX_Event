'use strict';

/**
 *  GET|PUT            /v1/admin/events/:eventId/matching/policy        (AIM-01, AIM-02)
 *  GET                /v1/admin/events/:eventId/matching/analytics     (AIM-03)
 *  GET|POST|PATCH|DELETE /v1/admin/events/:eventId/meeting-resources[/:id]
 */
const express = require('express');
const { asyncHandler, ok, created, noContent } = require('../../shared/http');
const validate = require('../../shared/middleware/validate');
const { guard } = require('../../shared/middleware/guard');
const { P } = require('../../shared/permissions');
const service = require('./admin.service');
const v = require('./networking.validation');

const router = express.Router();
const base = '/admin/events/:eventId';

router.get(`${base}/matching/policy`, ...guard(P.MATCHING_READ), asyncHandler(async (req, res) => ok(res, await service.readPolicy(req.ctx.event))));

router.put(`${base}/matching/policy`, ...guard(P.MATCHING_WRITE), validate({ body: v.policy }), asyncHandler(async (req, res) => {
  ok(res, await service.savePolicy(req, req.ctx.event, req.body));
}));

router.get(`${base}/matching/analytics`, ...guard(P.MATCHING_READ), validate({ query: v.analyticsQuery }), asyncHandler(async (req, res) => {
  ok(res, await service.analyticsFor(req.ctx.event, req.query));
}));

router.get(`${base}/meeting-resources`, ...guard(P.MATCHING_READ), asyncHandler(async (req, res) => ok(res, await service.listResources(req.ctx.event.id))));

router.post(`${base}/meeting-resources`, ...guard(P.MATCHING_WRITE), validate({ body: v.resourceCreate }), asyncHandler(async (req, res) => {
  created(res, await service.createResource(req, req.ctx.event, req.body));
}));

router.patch(`${base}/meeting-resources/:id`, ...guard(P.MATCHING_WRITE), validate({ body: v.resourceUpdate }), asyncHandler(async (req, res) => {
  ok(res, await service.updateResource(req, req.ctx.event, req.params.id, req.body));
}));

router.delete(`${base}/meeting-resources/:id`, ...guard(P.MATCHING_WRITE), asyncHandler(async (req, res) => {
  await service.deleteResource(req, req.ctx.event, req.params.id);
  noContent(res);
}));

module.exports = router;
