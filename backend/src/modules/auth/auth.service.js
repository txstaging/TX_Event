'use strict';

/**
 * Authentication service.
 *
 *  Access token  : short-lived JWT (15 min), carries { sub: userId, sid: sessionId, aud }.
 *  Refresh token : opaque `<id>.<secret>`; only sha256(secret) is stored. Rotated on EVERY use.
 *                  Presenting an already-rotated token is treated as theft: the whole session family is revoked.
 *  Staff         : e-mail + password (lockout after repeated failures).
 *  Attendees     : passwordless e-mail OTP, or Apple / Google (ID token verified in social.service.js).
 */
const bcrypt = require('bcryptjs');
const { Op } = require('sequelize');
const config = require('../../config');
const { sequelize, models } = require('../../database');
const { AppError, unauthorized, forbidden, badRequest, tooMany, notFound, validation } = require('../../shared/errors');
const { sha256, randomToken, randomCode, safeEqual, uuid } = require('../../shared/crypto');
const { signAccessToken, invalidateUser, invalidateSession } = require('../../shared/middleware/auth');
const { USER_STATUS, TOKEN_PURPOSE, OTP_PURPOSE } = require('../../shared/constants');
const audit = require('../../shared/services/audit');
const mailer = require('../../shared/services/mailer');
const logger = require('../../shared/logger');
const social = require('./social.service');
const { otpEmail } = require('./otp.email');

const { User, RefreshToken, OtpCode, OneTimeToken, RoleAssignment, Event, Organization, UserIdentity } = models;

// ── Passwords ───────────────────────────────────────────────
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', config.auth.bcryptRounds);

const hashPassword = (plain) => bcrypt.hash(plain, config.auth.bcryptRounds);
const checkPassword = (plain, hash) => bcrypt.compare(plain, hash || DUMMY_HASH);

/** Password policy: ≥10 chars with upper, lower and a digit. Returns a list of problems (empty = ok). */
function passwordProblems(pw) {
  const problems = [];
  if (typeof pw !== 'string' || pw.length < 10) problems.push('at least 10 characters');
  if (!/[a-z]/.test(pw || '')) problems.push('a lowercase letter');
  if (!/[A-Z]/.test(pw || '')) problems.push('an uppercase letter');
  if (!/\d/.test(pw || '')) problems.push('a digit');
  return problems;
}
function assertPasswordPolicy(pw) {
  const problems = passwordProblems(pw);
  if (problems.length) throw validation([{ field: 'password', code: 'weak_password', message: `Password needs ${problems.join(', ')}` }]);
}

// ── Sessions & tokens ───────────────────────────────────────
const refreshTtlMs = (audience) => (audience === 'staff' ? config.auth.refreshTtlDaysStaff : config.auth.refreshTtlDaysAttendee) * 86_400_000;

function parseTtlSeconds(ttl) {
  const m = /^(\d+)([smhd])$/.exec(ttl);
  if (!m) return 900;
  return Number(m[1]) * { s: 1, m: 60, h: 3600, d: 86400 }[m[2]];
}

/** Create a login session (new refresh-token family) and the first token pair. */
async function issueSession(user, { audience, req, deviceLabel, familyId = uuid(), transaction } = {}) {
  const secret = randomToken(32);
  const row = await RefreshToken.create(
    {
      userId: user.id,
      familyId,
      tokenHash: sha256(secret),
      audience,
      expiresAt: new Date(Date.now() + refreshTtlMs(audience)),
      userAgent: req && req.ctx ? req.ctx.userAgent : null,
      ip: req && req.ctx ? req.ctx.ip : null,
      deviceLabel: deviceLabel || null,
      lastUsedAt: new Date(),
    },
    { transaction },
  );
  return {
    accessToken: signAccessToken({ userId: user.id, sessionId: familyId, audience }),
    refreshToken: `${row.id}.${secret}`,
    tokenType: 'Bearer',
    expiresIn: parseTtlSeconds(config.auth.accessTtl),
    refreshExpiresAt: row.expiresAt,
  };
}

/** Exchange a refresh token for a new pair (rotation + reuse detection). */
async function refresh(refreshToken, req) {
  const [id, secret] = String(refreshToken || '').split('.');
  if (!id || !secret || !/^[0-9a-f-]{36}$/i.test(id)) throw unauthorized('Invalid refresh token', 'INVALID_REFRESH_TOKEN');

  const outcome = await sequelize.transaction(async (transaction) => {
    const row = await RefreshToken.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
    if (!row || !safeEqual(row.tokenHash, sha256(secret))) throw unauthorized('Invalid refresh token', 'INVALID_REFRESH_TOKEN');

    if (row.revokedAt) {
      // Reuse of a rotated token → assume it leaked. Handled AFTER this transaction, because throwing here would roll back the revocation.
      if (row.revokedReason === 'rotated') return { theft: { familyId: row.familyId, userId: row.userId } };
      throw unauthorized('Session has ended, please sign in again', 'SESSION_REVOKED');
    }
    if (row.expiresAt < new Date()) throw unauthorized('Session expired, please sign in again', 'SESSION_EXPIRED');

    const user = await User.findByPk(row.userId, { transaction });
    if (!user || user.status === USER_STATUS.DISABLED) throw unauthorized('This account is not available', 'ACCOUNT_DISABLED');

    const pair = await issueSession(user, { audience: row.audience, req, deviceLabel: row.deviceLabel, familyId: row.familyId, transaction });
    const newId = pair.refreshToken.split('.')[0];
    await row.update({ revokedAt: new Date(), revokedReason: 'rotated', replacedById: newId, lastUsedAt: new Date() }, { transaction });
    return { tokens: { ...pair, user: publicUser(user) } };
  });

  if (outcome.theft) {
    await RefreshToken.update({ revokedAt: new Date(), revokedReason: 'reuse_detected' }, { where: { familyId: outcome.theft.familyId, revokedAt: null } });
    invalidateSession(outcome.theft.familyId);
    await audit.record(req, { action: 'auth.refresh_reuse_detected', actorId: outcome.theft.userId, objectType: 'session', objectId: outcome.theft.familyId, result: 'denied' });
    throw unauthorized('Session has ended, please sign in again', 'SESSION_REVOKED');
  }
  return outcome.tokens;
}

async function logout(sessionId) {
  if (!sessionId) return;
  await RefreshToken.update({ revokedAt: new Date(), revokedReason: 'logout' }, { where: { familyId: sessionId, revokedAt: null } });
  invalidateSession(sessionId);
}

async function logoutAll(userId, { exceptSessionId } = {}) {
  const where = { userId, revokedAt: null };
  if (exceptSessionId) where.familyId = { [Op.ne]: exceptSessionId };
  const rows = await RefreshToken.findAll({ where, attributes: ['familyId'] });
  await RefreshToken.update({ revokedAt: new Date(), revokedReason: 'logout_all' }, { where });
  rows.forEach((r) => invalidateSession(r.familyId));
  invalidateUser(userId);
}

/** Revoke every session of a user (used when disabling an account or after a password change). */
const revokeAllSessions = (userId, opts) => logoutAll(userId, opts);

async function listSessions(userId, currentSessionId) {
  const rows = await RefreshToken.findAll({ where: { userId, revokedAt: null, expiresAt: { [Op.gt]: new Date() } }, order: [['lastUsedAt', 'DESC']] });
  return rows.map((r) => ({ id: r.familyId, device: r.deviceLabel, userAgent: r.userAgent, ip: r.ip, audience: r.audience, lastUsedAt: r.lastUsedAt, createdAt: r.createdAt, current: r.familyId === currentSessionId }));
}

async function revokeSession(userId, sessionId) {
  const owns = await RefreshToken.count({ where: { userId, familyId: sessionId } });
  if (!owns) throw notFound('Session');
  await logout(sessionId);
}

// ── Shapes returned to clients ──────────────────────────────
const publicUser = (u) => ({
  id: u.id,
  email: u.email,
  fullName: u.fullName,
  firstName: u.firstName,
  lastName: u.lastName,
  phone: u.phone,
  /** The job title lives in the `headline` column; `headline` stays in the payload for older clients. */
  jobTitle: u.headline,
  headline: u.headline,
  company: u.company,
  bio: u.bio,
  avatarUrl: u.avatarUrl,
  preferredLanguage: u.preferredLanguage,
  attendeeListVisible: u.attendeeListVisible,
  onboardingCompletedAt: u.onboardingCompletedAt,
  isPlatformAdmin: u.isPlatformAdmin,
  organizationId: u.organizationId,
  mustChangePassword: u.mustChangePassword,
  status: u.status,
});

/**
 * Where can this user work? Powers the "Choose organization & event" screen (AU-L7).
 * Organization-wide roles (owners) expand to every event of the organization.
 */
async function getMemberships(user) {
  if (user.isPlatformAdmin) return [];
  const assignments = await RoleAssignment.findAll({
    where: { userId: user.id },
    include: [{ model: Organization, as: 'organization', attributes: ['id', 'name', 'nameAr', 'status'] }, { model: Event, as: 'event', required: false, attributes: ['id', 'name', 'status', 'startsAt', 'endsAt', 'timezone'] }],
  });
  const out = [];
  for (const a of assignments) {
    if (a.organization.status !== 'active') continue;
    const events = a.event ? [a.event] : await Event.findAll({ where: { organizationId: a.organizationId }, attributes: ['id', 'name', 'status', 'startsAt', 'endsAt', 'timezone'], order: [['startsAt', 'DESC']] });
    for (const e of events) {
      out.push({
        organization: { id: a.organization.id, name: a.organization.name, nameAr: a.organization.nameAr },
        event: { id: e.id, name: e.name, status: e.status, startsAt: e.startsAt, endsAt: e.endsAt, timezone: e.timezone },
        role: a.role,
        permissions: a.permissions,
        orgWide: a.eventId === null,
      });
    }
    if (!events.length) out.push({ organization: { id: a.organization.id, name: a.organization.name, nameAr: a.organization.nameAr }, event: null, role: a.role, permissions: a.permissions, orgWide: a.eventId === null });
  }
  return out;
}

async function sessionResponse(user, pair) {
  return { ...pair, user: publicUser(user), memberships: await getMemberships(user) };
}

// ── Staff login (e-mail + password) ─────────────────────────
async function staffLogin({ email, password, deviceLabel }, req) {
  const normalized = String(email).trim().toLowerCase();
  const user = await User.findOne({ where: { email: normalized } });
  const genericFail = () => unauthorized('Invalid email or password', 'INVALID_CREDENTIALS');

  if (!user || !user.passwordHash) {
    await checkPassword(password, null); // equalise timing
    await audit.record(req, { action: 'auth.login_failed', actorLabel: normalized, result: 'denied', reason: 'unknown account' });
    throw genericFail();
  }

  if (user.lockedUntil && user.lockedUntil > new Date()) {
    throw tooMany(`Too many failed attempts. Try again in ${Math.ceil((user.lockedUntil - Date.now()) / 60000)} minute(s).`, 'ACCOUNT_LOCKED');
  }

  const valid = await checkPassword(password, user.passwordHash);
  if (!valid) {
    const failed = user.failedLoginCount + 1;
    const patch = { failedLoginCount: failed };
    if (failed >= config.auth.maxFailedLogins) {
      patch.lockedUntil = new Date(Date.now() + config.auth.lockoutMinutes * 60_000);
      patch.failedLoginCount = 0;
    }
    await user.update(patch);
    await audit.record(req, { action: failed >= config.auth.maxFailedLogins ? 'auth.lockout' : 'auth.login_failed', actorId: user.id, actorLabel: user.fullName, organizationId: user.organizationId, objectType: 'user', objectId: user.id, objectLabel: user.email, result: 'denied', reason: `failed attempt ${failed}` });
    throw genericFail();
  }

  if (user.status === USER_STATUS.DISABLED) throw forbidden("Your organization's owner turned this account off. Contact them to turn it back on.", 'ACCOUNT_DISABLED');
  if (user.status === USER_STATUS.INVITED) throw forbidden('Please use the link in your invitation e-mail to set your password first.', 'INVITE_PENDING');
  if (!user.organizationId && !user.isPlatformAdmin) throw forbidden('This account has no staff access. Attendees sign in with an e-mail code.', 'NOT_STAFF');

  await user.update({ failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() });
  invalidateUser(user.id);
  const pair = await issueSession(user, { audience: 'staff', req, deviceLabel });
  await audit.record(req, { action: 'auth.login', actorId: user.id, actorLabel: user.fullName, organizationId: user.organizationId, objectType: 'user', objectId: user.id, objectLabel: user.email });
  return sessionResponse(user, pair);
}

// ── Attendee login (e-mail OTP — mobile M-02a…d) ────────────
const otpHash = (email, code) => sha256(`${email}:${code}:${config.auth.accessSecret}`);

/** Staff, platform-admin, disabled and deleted accounts never sign in through the attendee flows. */
const notAnAttendee = (user) => Boolean(user.organizationId || user.isPlatformAdmin || user.status === USER_STATUS.DISABLED);

const otpInvalid = (details) => new AppError(401, 'OTP_INVALID', 'The code is incorrect or has expired', details);
const otpLocked = () => new AppError(429, 'OTP_LOCKED', 'Too many wrong attempts. Request a new code.', { attemptsRemaining: 0 });

async function requestOtp({ email, language }, req) {
  const normalized = String(email).trim().toLowerCase();
  const existing = await User.findOne({ where: { email: normalized } });

  // Same response whether or not the account exists, and staff accounts never get OTPs (no enumeration, no bypass).
  const response = {
    sent: true,
    expiresInSeconds: config.auth.otpTtlMinutes * 60,
    resendAfterSeconds: config.auth.otpResendSeconds,
    expiresInMinutes: config.auth.otpTtlMinutes, // kept for older clients
  };
  if (existing && notAnAttendee(existing)) return response;

  // Resend cool-down (M-02c timer). The latest code is "consumed" only by a successful sign-in — then a new
  // request is a new sign-in, not a resend, and may go ahead.
  const latest = await OtpCode.findOne({ where: { email: normalized, purpose: OTP_PURPOSE.LOGIN }, order: [['createdAt', 'DESC']] });
  if (latest && !latest.consumedAt) {
    const waitMs = latest.createdAt.getTime() + config.auth.otpResendSeconds * 1000 - Date.now();
    if (waitMs > 0) {
      const retryAfterSeconds = Math.ceil(waitMs / 1000);
      throw new AppError(429, 'OTP_RESEND_TOO_SOON', `Please wait ${retryAfterSeconds} second(s) before requesting another code`, { retryAfterSeconds });
    }
  }

  await OtpCode.update({ consumedAt: new Date() }, { where: { email: normalized, purpose: OTP_PURPOSE.LOGIN, consumedAt: null } });
  // Store-review account: a fixed code and no e-mail, so app-store reviewers can always sign in.
  const review = config.auth.reviewAccount;
  const isReviewAccount = Boolean(review.email && review.otp && normalized === review.email);
  const code = isReviewAccount ? review.otp : randomCode(6);
  const otp = await OtpCode.create({ email: normalized, codeHash: otpHash(normalized, code), purpose: OTP_PURPOSE.LOGIN, expiresAt: new Date(Date.now() + config.auth.otpTtlMinutes * 60_000), ip: req.ctx.ip });

  if (!isReviewAccount) {
    try {
      await mailer.send({ to: normalized, ...otpEmail({ code, minutes: config.auth.otpTtlMinutes, language }) });
    } catch (err) {
      // The person never got this code: drop it, so the resend cool-down does not block an immediate retry.
      await otp.destroy();
      logger.error({ err }, 'failed to send sign-in code e-mail');
      throw new AppError(503, 'MAIL_UNAVAILABLE', 'We could not send the code right now. Please try again.');
    }
  }
  if (config.auth.exposeDevSecrets) response.devCode = code;
  return response;
}

/**
 * What is still missing from the new-account steps (M-03a name · M-03b about you · M-03c interests).
 * `completed` turns true only when the app calls POST /me/onboarding/complete (also sent by «تخطي»).
 */
async function onboardingState(user) {
  const interests = await models.UserInterest.count({ where: { userId: user.id } });
  const missing = [];
  if (!user.firstName) missing.push('name');
  if (!user.headline && !user.company) missing.push('about');
  if (!interests) missing.push('interests');
  return { completed: Boolean(user.onboardingCompletedAt), completedAt: user.onboardingCompletedAt || null, missing };
}

/** The session payload shared by every attendee sign-in (OTP and social). */
async function attendeeSession(user, { isNewUser, req, deviceLabel }) {
  await user.update({ lastLoginAt: new Date() });
  // Tickets e-mailed to this address before the account existed are linked now, so Home and the event space have them.
  try {
    await require('../commerce/ticket.service').claimForUser(user);
  } catch (err) {
    logger.error({ err, userId: user.id }, 'sign-in: linking tickets sent to this e-mail failed');
  }
  const pair = await issueSession(user, { audience: 'attendee', req, deviceLabel });
  return { ...(await sessionResponse(user, pair)), isNewUser, onboarding: await onboardingState(user) };
}

async function verifyOtp({ email, code, language, deviceLabel }, req) {
  const normalized = String(email).trim().toLowerCase();
  const max = config.auth.otpMaxAttempts;

  const otp = await OtpCode.findOne({
    where: { email: normalized, purpose: OTP_PURPOSE.LOGIN, consumedAt: null, expiresAt: { [Op.gt]: new Date() } },
    order: [['createdAt', 'DESC']],
  });
  if (!otp) throw otpInvalid({ attemptsRemaining: 0, expired: true });

  // Claim one attempt atomically BEFORE comparing, so parallel guesses can never exceed the limit.
  const [claimed] = await OtpCode.update({ attempts: sequelize.literal('attempts + 1') }, { where: { id: otp.id, consumedAt: null, attempts: { [Op.lt]: max } } });
  if (!claimed) throw otpLocked();

  if (!safeEqual(otp.codeHash, otpHash(normalized, String(code)))) {
    await otp.reload();
    const attemptsRemaining = Math.max(max - otp.attempts, 0);
    throw attemptsRemaining === 0 ? otpLocked() : otpInvalid({ attemptsRemaining });
  }
  const [consumed] = await OtpCode.update({ consumedAt: new Date() }, { where: { id: otp.id, consumedAt: null } });
  if (!consumed) throw otpInvalid({ attemptsRemaining: 0, expired: true }); // used by a parallel request

  let user = await User.findOne({ where: { email: normalized } });
  if (user && notAnAttendee(user)) throw otpInvalid({ attemptsRemaining: 0, expired: true });
  const isNewUser = !user;
  if (!user) {
    user = await User.create({ email: normalized, fullName: normalized.split('@')[0], preferredLanguage: language === 'ar' ? 'ar' : 'en', status: USER_STATUS.ACTIVE, emailVerifiedAt: new Date() });
  } else if (!user.emailVerifiedAt) {
    await user.update({ emailVerifiedAt: new Date() });
  }
  return attendeeSession(user, { isNewUser, req, deviceLabel });
}

// ── Attendee login (Apple / Google — mobile M-02) ───────────
/**
 * Verify the provider ID token, then find the attendee by the linked identity, else by the verified e-mail,
 * else create the account. Answers with exactly the same payload as `verifyOtp`.
 * `firstName` / `lastName` come from the app because Apple reveals the name only to the app, and only once.
 */
async function socialLogin({ provider, idToken, firstName, lastName, language, deviceLabel }, req) {
  const identity = await social.verifyIdToken(provider, idToken);

  const { user, isNewUser } = await sequelize.transaction(async (transaction) => {
    const link = await UserIdentity.findOne({ where: { provider: identity.provider, subject: identity.subject }, transaction });
    let found = link ? await User.findByPk(link.userId, { transaction }) : await User.findOne({ where: { email: identity.email }, transaction });
    if (found && found.deletedAt) {
      throw forbidden(`This account was deleted. Contact ${config.app.supportEmail} to restore it.`, 'ACCOUNT_DELETED');
    }
    if (found && notAnAttendee(found)) {
      throw forbidden('This account cannot sign in with Apple or Google. Staff accounts sign in with e-mail and password.', 'SOCIAL_ACCOUNT_NOT_ALLOWED');
    }

    const created = !found;
    if (!found) {
      const first = firstName || identity.firstName || null;
      const last = lastName || identity.lastName || null;
      found = await User.create(
        {
          email: identity.email,
          firstName: first,
          lastName: last,
          fullName: [first, last].filter(Boolean).join(' ') || identity.email.split('@')[0],
          avatarUrl: identity.avatarUrl || null,
          preferredLanguage: language === 'ar' ? 'ar' : 'en',
          status: USER_STATUS.ACTIVE,
          emailVerifiedAt: new Date(),
        },
        { transaction },
      );
    } else if (!found.emailVerifiedAt) {
      await found.update({ emailVerifiedAt: new Date() }, { transaction });
    }

    if (link) await link.update({ email: identity.email, lastLoginAt: new Date() }, { transaction });
    else await UserIdentity.create({ userId: found.id, provider: identity.provider, subject: identity.subject, email: identity.email, lastLoginAt: new Date() }, { transaction });
    return { user: found, isNewUser: created };
  });

  return attendeeSession(user, { isNewUser, req, deviceLabel });
}

// ── Password reset & invitation ─────────────────────────────
async function createOneTimeToken(user, purpose, ttlMs, { transaction } = {}) {
  await OneTimeToken.update({ usedAt: new Date() }, { where: { userId: user.id, purpose, usedAt: null }, transaction });
  const raw = randomToken(32);
  await OneTimeToken.create({ userId: user.id, purpose, tokenHash: sha256(raw), expiresAt: new Date(Date.now() + ttlMs) }, { transaction });
  return raw;
}

async function forgotPassword({ email }, req) {
  const normalized = String(email).trim().toLowerCase();
  const response = { sent: true }; // never reveal whether the e-mail exists
  const user = await User.findOne({ where: { email: normalized } });
  if (!user || !user.passwordHash || user.status !== USER_STATUS.ACTIVE) return response;

  const token = await createOneTimeToken(user, TOKEN_PURPOSE.PASSWORD_RESET, config.auth.passwordResetTtlMinutes * 60_000);
  await mailer.send({
    to: user.email,
    subject: 'Reset your TX EVENTS password',
    text: `Use this link to reset your password (valid ${config.auth.passwordResetTtlMinutes} minutes): ${config.appBaseUrl}/reset-password?token=${token}`,
  });
  await audit.record(req, { action: 'auth.password_reset_requested', actorId: user.id, actorLabel: user.fullName, organizationId: user.organizationId, objectType: 'user', objectId: user.id });
  if (config.auth.exposeDevSecrets) response.devToken = token;
  return response;
}

/** Called when an owner/platform admin creates a team or owner account: e-mails a set-your-password link. */
async function sendInvite(user, { inviterName, roleLabel, eventName, transaction } = {}) {
  const token = await createOneTimeToken(user, TOKEN_PURPOSE.INVITE, config.auth.inviteTtlHours * 3_600_000, { transaction });
  const mail = {
    to: user.email,
    subject: 'You have been invited to TX EVENTS',
    text: `${inviterName ? `${inviterName} invited you` : 'You have been invited'}${roleLabel ? ` as ${roleLabel}` : ''}${eventName ? ` for ${eventName}` : ''}. Set your password: ${config.appBaseUrl}/set-password?token=${token} (valid ${config.auth.inviteTtlHours} hours).`,
  };
  // Send after commit when inside a transaction so a rollback never leaves a live invitation.
  const dispatch = () => mailer.send(mail).catch((err) => logger.error({ err }, 'failed to send invite'));
  if (transaction) transaction.afterCommit(dispatch);
  else await dispatch();
  return config.auth.exposeDevSecrets ? token : undefined;
}

/** Context for the "Welcome, Lina — set a new password" screen (AU-L4). Does not consume the token. */
async function describeInvite(rawToken) {
  const row = await OneTimeToken.findOne({ where: { tokenHash: sha256(rawToken), purpose: TOKEN_PURPOSE.INVITE, usedAt: null, expiresAt: { [Op.gt]: new Date() } } });
  if (!row) throw notFound('Invitation', 'INVITE_INVALID');
  const user = await User.findByPk(row.userId);
  const assignments = await RoleAssignment.findAll({ where: { userId: user.id }, include: [{ model: Event, as: 'event', required: false, attributes: ['id', 'name'] }, { model: Organization, as: 'organization', attributes: ['id', 'name'] }] });
  return {
    fullName: user.fullName,
    email: user.email,
    roles: assignments.map((a) => ({ role: a.role, organization: a.organization.name, event: a.event ? a.event.name : null })),
  };
}

async function resetPassword({ token, newPassword }, req) {
  assertPasswordPolicy(newPassword);
  return sequelize.transaction(async (transaction) => {
    const row = await OneTimeToken.findOne({ where: { tokenHash: sha256(token), usedAt: null, expiresAt: { [Op.gt]: new Date() } }, transaction, lock: transaction.LOCK.UPDATE });
    if (!row) throw badRequest('This link is invalid or has expired', undefined, 'TOKEN_INVALID');
    const user = await User.findByPk(row.userId, { transaction });
    const wasInvite = row.purpose === TOKEN_PURPOSE.INVITE;

    await row.update({ usedAt: new Date() }, { transaction });
    await user.update(
      {
        passwordHash: await hashPassword(newPassword),
        mustChangePassword: false,
        failedLoginCount: 0,
        lockedUntil: null,
        emailVerifiedAt: user.emailVerifiedAt || new Date(),
        ...(wasInvite && user.status === USER_STATUS.INVITED ? { status: USER_STATUS.ACTIVE } : {}),
      },
      { transaction },
    );
    await audit.record(req, { action: wasInvite ? 'auth.invite_accepted' : 'auth.password_reset', actorId: user.id, actorLabel: user.fullName, organizationId: user.organizationId, objectType: 'user', objectId: user.id, transaction });
    transaction.afterCommit(() => revokeAllSessions(user.id));
    return { reset: true };
  });
}

async function changePassword(user, { currentPassword, newPassword }, req) {
  assertPasswordPolicy(newPassword);
  if (!(await checkPassword(currentPassword, user.passwordHash))) throw unauthorized('Current password is incorrect', 'INVALID_CREDENTIALS');
  await user.update({ passwordHash: await hashPassword(newPassword), mustChangePassword: false });
  await audit.record(req, { action: 'auth.password_changed', objectType: 'user', objectId: user.id, organizationId: user.organizationId });
  await revokeAllSessions(user.id, { exceptSessionId: req.ctx.sessionId });
  invalidateUser(user.id);
  return { changed: true };
}

module.exports = {
  hashPassword,
  checkPassword,
  passwordProblems,
  assertPasswordPolicy,
  issueSession,
  refresh,
  logout,
  logoutAll,
  revokeAllSessions,
  listSessions,
  revokeSession,
  publicUser,
  getMemberships,
  sessionResponse,
  staffLogin,
  requestOtp,
  verifyOtp,
  socialLogin,
  onboardingState,
  forgotPassword,
  sendInvite,
  describeInvite,
  resetPassword,
  changePassword,
};
