'use strict';

/**
 * Interests.
 *
 *   GET  /v1/interests                 the catalogue with eventCount / communityCount — public (M-03c, M-14h, Home)
 *   GET  /v1/interests/:key            the interest page: counts + related community — public (M-08d)
 *   GET  /v1/me/interests              what I picked
 *   PUT  /v1/me/interests              replace my picks { interestIds }
 *  Platform admin
 *   GET|POST /v1/platform/interests,  PATCH|DELETE /v1/platform/interests/:id
 *
 */
const express = require('express');
const { asyncHandler, ok, created, noContent } = require('../../shared/http');
const validate = require('../../shared/middleware/validate');
const { authenticate, optionalAuth, requirePlatformAdmin } = require('../../shared/middleware/auth');
const { requestLanguage } = require('../../shared/i18n');
const service = require('./interests.service');
const v = require('./interests.validation');

const router = express.Router();
const platform = [authenticate, requirePlatformAdmin];
const lang = (req) => requestLanguage(req, (req.user && req.user.preferredLanguage) || 'en');

router.get('/interests', optionalAuth, validate({ query: v.listQuery }), asyncHandler(async (req, res) => ok(res, await service.list(lang(req)))));

router.get('/interests/:key', optionalAuth, validate({ params: v.keyParam, query: v.listQuery }), asyncHandler(async (req, res) => ok(res, await service.detail(req.params.key, req.user || null, lang(req)))));

router.get('/me/interests', authenticate, asyncHandler(async (req, res) => ok(res, await service.mine(req.user.id, lang(req)))));
router.put('/me/interests', authenticate, validate({ body: v.putMine }), asyncHandler(async (req, res) => ok(res, await service.replaceMine(req.user.id, req.body.interestIds, lang(req)))));

router.get('/platform/interests', ...platform, asyncHandler(async (req, res) => ok(res, await service.adminList())));
router.post('/platform/interests', ...platform, validate({ body: v.create }), asyncHandler(async (req, res) => created(res, await service.create(req, req.body))));
router.patch('/platform/interests/:id', ...platform, validate({ params: v.id, body: v.update }), asyncHandler(async (req, res) => ok(res, await service.update(req, req.params.id, req.body))));
router.delete('/platform/interests/:id', ...platform, validate({ params: v.id }), asyncHandler(async (req, res) => { await service.remove(req, req.params.id); noContent(res); }));

module.exports = router;
