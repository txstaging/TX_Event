'use strict';

const { z } = require('zod');

const email = z.string().trim().toLowerCase().email().max(255);
const language = z.enum(['en', 'ar']).optional();

const staffLogin = z.object({ email, password: z.string().min(1).max(200), deviceLabel: z.string().max(120).optional() });
const otpRequest = z.object({ email, language });
const otpVerify = z.object({ email, code: z.string().regex(/^\d{6}$/, 'Code must be 6 digits'), language, deviceLabel: z.string().max(120).optional() });
const refresh = z.object({ refreshToken: z.string().min(20).max(300) });
const logout = z.object({ refreshToken: z.string().optional() }).optional().default({});
const forgot = z.object({ email });
const reset = z.object({ token: z.string().min(20).max(200), newPassword: z.string().min(1).max(200) });
const change = z.object({ currentPassword: z.string().min(1).max(200), newPassword: z.string().min(1).max(200) });
// (PATCH /me and the other own-account schemas live in account.validation.js)
const pushToken = z.object({ token: z.string().min(10).max(500), platform: z.enum(['ios', 'android', 'web']), locale: z.string().max(8).optional() });
const inviteToken = z.object({ token: z.string().min(20).max(200) });
const sessionId = z.object({ id: z.string().uuid() });

module.exports = { staffLogin, otpRequest, otpVerify, refresh, logout, forgot, reset, change, pushToken, inviteToken, sessionId };
