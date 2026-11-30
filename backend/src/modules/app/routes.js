'use strict';

/**
 * App-level endpoints of the mobile app (not tied to one event).
 *
 *   GET  /v1/app/config                    languages, support contact, OTP timings, minimum version (SP-3)
 *   GET  /v1/app/legal                     terms + privacy (M-14j)
 *   GET  /v1/app/help?q=                   FAQ + support contact (M-14e)
 *   POST /v1/support/tickets               «راسل فريق الدعم» / «أبلغ عن مشكلة» (M-14e) — signed in or not
 *   POST /v1/uploads                       profile photo / post image → { url } (M-03b, M-14b, M-12g)
 *  Platform admin
 *   GET|PUT /v1/platform/legal/:kind       terms | privacy
 *   GET|POST /v1/platform/help-faq,  PATCH|DELETE /v1/platform/help-faq/:id
 */
const express = require('express');
const { asyncHandler, ok, created, noContent } = require('../../shared/http');
const validate = require('../../shared/middleware/validate');
const { authenticate, optionalAuth, requirePlatformAdmin } = require('../../shared/middleware/auth');
const { authLimiter } = require('../../shared/middleware/rateLimit');
const { requestLanguage } = require('../../shared/i18n');
const content = require('./content.service');
const uploads = require('./uploads.service');
const v = require('./app.validation');

const router = express.Router();
const platform = [authenticate, requirePlatformAdmin];
/** `?lang=` / `Accept-Language`, else the signed-in person's own language, else the API default (en). */
const lang = (req) => requestLanguage(req, (req.user && req.user.preferredLanguage) || 'en');

// ── Public app content ──────────────────────────────────────
router.get('/app/config', (req, res) => ok(res, content.appConfig()));
router.get('/app/legal', optionalAuth, asyncHandler(async (req, res) => ok(res, await content.legal(lang(req)))));
router.get('/app/help', optionalAuth, validate({ query: v.helpQuery }), asyncHandler(async (req, res) => ok(res, await content.help({ q: req.query.q, lang: lang(req) }))));

router.post('/support/tickets', authLimiter, optionalAuth, validate({ body: v.supportTicket }), asyncHandler(async (req, res) => created(res, await content.createSupportTicket(req, req.body))));

// ── Uploads ─────────────────────────────────────────────────
// Authenticate BEFORE parsing: the large body limit applies to signed-in users only (see uploads.exceptUploadRoute in app.js).
router.post('/uploads', authenticate, uploads.bodyParser(), validate({ body: v.upload }), asyncHandler(async (req, res) => created(res, await uploads.save(req.body))));

// ── Platform admin ──────────────────────────────────────────
router.get('/platform/legal/:kind', ...platform, validate({ params: v.legalKind }), asyncHandler(async (req, res) => ok(res, await content.getLegal(req.params.kind))));
router.put('/platform/legal/:kind', ...platform, validate({ params: v.legalKind, body: v.legalDocument }), asyncHandler(async (req, res) => ok(res, await content.putLegal(req, req.params.kind, req.body))));

router.get('/platform/help-faq', ...platform, asyncHandler(async (req, res) => ok(res, await content.listFaq())));
router.post('/platform/help-faq', ...platform, validate({ body: v.faqCreate }), asyncHandler(async (req, res) => created(res, await content.createFaq(req, req.body))));
router.patch('/platform/help-faq/:id', ...platform, validate({ params: v.id, body: v.faqUpdate }), asyncHandler(async (req, res) => ok(res, await content.updateFaq(req, req.params.id, req.body))));
router.delete('/platform/help-faq/:id', ...platform, validate({ params: v.id }), asyncHandler(async (req, res) => { await content.deleteFaq(req, req.params.id); noContent(res); }));

module.exports = router;
