'use strict';

/**
 * Authentication & account routes.
 *
 *   POST /v1/auth/staff/login            e-mail + password (organizer console, scanner app)
 *   POST /v1/auth/otp/request|verify     passwordless attendee sign-in (mobile / web)
 *   POST /v1/auth/social/:provider       Apple / Google ID token (501 until client ids are configured)
 *   POST /v1/auth/refresh                rotate refresh token → new access + refresh token
 *   POST /v1/auth/logout | logout-all
 *   POST /v1/auth/password/forgot | reset | change
 *   GET  /v1/auth/invite/:token          context for the "set your password" screen
 *   GET  /v1/auth/me | memberships | sessions,  DELETE /v1/auth/sessions/:id
 *   POST|DELETE /v1/me/push-tokens
 *   /v1/me, /v1/me/account, /v1/me/visibility, … → ./account.routes.js
 */
const express = require('express');
const { asyncHandler, ok, noContent, parse } = require('../../shared/http');
const validate = require('../../shared/middleware/validate');
const { authenticate } = require('../../shared/middleware/auth');
const { authLimiter } = require('../../shared/middleware/rateLimit');
const { notImplemented } = require('../../shared/errors');
const { models } = require('../../database');
const service = require('./auth.service');
const social = require('./social.service');
const v = require('./auth.validation');
const av = require('./account.validation');

const router = express.Router();

/** (`authenticate` already blocks users flagged `mustChangePassword` from everything except password change/logout/me.) */
const auth = [authenticate];

router.post('/auth/staff/login', authLimiter, validate({ body: v.staffLogin }), asyncHandler(async (req, res) => ok(res, await service.staffLogin(req.body, req))));

router.post('/auth/otp/request', authLimiter, validate({ body: v.otpRequest }), asyncHandler(async (req, res) => ok(res, await service.requestOtp(req.body, req))));
router.post('/auth/otp/verify', authLimiter, validate({ body: v.otpVerify }), asyncHandler(async (req, res) => ok(res, await service.verifyOtp(req.body, req))));

// Apple / Google (M-02). A provider without configured client ids — or an unknown provider — answers 501 before anything else.
router.post('/auth/social/:provider', authLimiter, validate({ params: av.socialParams }), (req, res, next) =>
  next(social.isEnabled(req.params.provider) ? undefined : notImplemented('Sign-in with this provider is not enabled', 'SOCIAL_LOGIN_NOT_ENABLED')),
validate({ body: av.socialLogin }), asyncHandler(async (req, res) => ok(res, await service.socialLogin({ ...req.body, provider: req.params.provider }, req))));

router.post('/auth/refresh', authLimiter, validate({ body: v.refresh }), asyncHandler(async (req, res) => ok(res, await service.refresh(req.body.refreshToken, req))));

router.post('/auth/logout', authenticate, asyncHandler(async (req, res) => { await service.logout(req.ctx.sessionId); noContent(res); }));
router.post('/auth/logout-all', authenticate, asyncHandler(async (req, res) => { await service.logoutAll(req.user.id); noContent(res); }));

router.post('/auth/password/forgot', authLimiter, validate({ body: v.forgot }), asyncHandler(async (req, res) => ok(res, await service.forgotPassword(req.body, req))));
router.post('/auth/password/reset', authLimiter, validate({ body: v.reset }), asyncHandler(async (req, res) => ok(res, await service.resetPassword(req.body, req))));
router.post('/auth/password/change', authenticate, validate({ body: v.change }), asyncHandler(async (req, res) => ok(res, await service.changePassword(req.user, req.body, req))));
router.get('/auth/invite/:token', authLimiter, asyncHandler(async (req, res) => ok(res, await service.describeInvite(parse(v.inviteToken, req.params).token))));

router.get('/auth/me', authenticate, asyncHandler(async (req, res) => ok(res, { user: service.publicUser(req.user), memberships: await service.getMemberships(req.user) })));
router.get('/auth/memberships', ...auth, asyncHandler(async (req, res) => ok(res, await service.getMemberships(req.user))));
router.get('/auth/sessions', ...auth, asyncHandler(async (req, res) => ok(res, await service.listSessions(req.user.id, req.ctx.sessionId))));
router.delete('/auth/sessions/:id', ...auth, validate({ params: v.sessionId }), asyncHandler(async (req, res) => { await service.revokeSession(req.user.id, req.params.id); noContent(res); }));

// ── Own account ─────────────────────────────────────────────
// Profile, account home, visibility, notification switches, delete account: ./account.routes.js
router.use(require('./account.routes'));

router.post('/me/push-tokens', ...auth, validate({ body: v.pushToken }), asyncHandler(async (req, res) => {
  const [row] = await models.PushToken.findOrCreate({ where: { token: req.body.token }, defaults: { ...req.body, userId: req.user.id } });
  await row.update({ userId: req.user.id, platform: req.body.platform, locale: req.body.locale || row.locale, lastSeenAt: new Date(), revokedAt: null });
  ok(res, { registered: true });
}));
router.delete('/me/push-tokens', ...auth, asyncHandler(async (req, res) => {
  await models.PushToken.update({ revokedAt: new Date() }, { where: { userId: req.user.id, revokedAt: null } });
  noContent(res);
}));

module.exports = router;
