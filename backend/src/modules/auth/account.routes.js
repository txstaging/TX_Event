'use strict';

/**
 * The signed-in person's own account — mobile sections 01 (new account) and 09 (Account & settings).
 * Mounted by ./routes.js.
 *
 *   GET|PATCH /v1/me                          profile (M-03a/b, M-14b, M-14i)
 *   DELETE    /v1/me                          delete the account (M-14f)
 *   GET       /v1/me/account                  account home: profile + counters (M-14a)
 *   POST      /v1/me/onboarding/complete      end of the new-account steps, also «تخطي» (M-03c)
 *   GET|PUT   /v1/me/visibility               attendee-list switch + per-event switches (M-14c)
 *   GET|PUT   /v1/me/notification-preferences (M-14d)
 *   GET       /v1/me/deletion-preview         what will be deleted + upcoming tickets (M-14f)
 */
const express = require('express');
const { asyncHandler, ok } = require('../../shared/http');
const validate = require('../../shared/middleware/validate');
const { authenticate } = require('../../shared/middleware/auth');
const { requestLanguage } = require('../../shared/i18n');
const authService = require('./auth.service');
const account = require('./account.service');
const v = require('./account.validation');

const router = express.Router();
const lang = (req) => requestLanguage(req, req.user.preferredLanguage || 'en');

router.get('/me', authenticate, asyncHandler(async (req, res) => ok(res, authService.publicUser(req.user))));
router.patch('/me', authenticate, validate({ body: v.updateMe }), asyncHandler(async (req, res) => ok(res, await account.updateProfile(req.user, req.body))));
router.delete('/me', authenticate, validate({ body: v.deleteAccount }), asyncHandler(async (req, res) => ok(res, await account.deleteAccount(req))));

router.get('/me/account', authenticate, asyncHandler(async (req, res) => ok(res, await account.account(req.user))));
router.post('/me/onboarding/complete', authenticate, asyncHandler(async (req, res) => ok(res, await account.completeOnboarding(req.user))));

router.get('/me/visibility', authenticate, asyncHandler(async (req, res) => ok(res, await account.getVisibility(req.user, lang(req)))));
router.put('/me/visibility', authenticate, validate({ body: v.visibility }), asyncHandler(async (req, res) => ok(res, await account.setVisibility(req, req.body, lang(req)))));

router.get('/me/notification-preferences', authenticate, asyncHandler(async (req, res) => ok(res, account.getNotificationPrefs(req.user))));
router.put('/me/notification-preferences', authenticate, validate({ body: v.notificationPrefs }), asyncHandler(async (req, res) => ok(res, await account.setNotificationPrefs(req.user, req.body))));

router.get('/me/deletion-preview', authenticate, asyncHandler(async (req, res) => ok(res, await account.deletionPreview(req.user, lang(req)))));

module.exports = router;
