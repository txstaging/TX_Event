'use strict';

/**
 * Authentication middleware.
 *
 *   authenticate      — requires a valid access token; sets req.user, req.ctx.sessionId
 *   optionalAuth      — same, but anonymous requests are allowed (req.user stays undefined)
 *   requirePlatformAdmin
 *
 * Access tokens are short-lived JWTs. On every request we additionally check that the user is still active
 * and that the login session (refresh-token family) has not been revoked, so disabling an account or logging
 * out takes effect immediately. A tiny in-process cache keeps this to ~0 queries per request.
 */
const jwt = require('jsonwebtoken');
const { Op } = require('sequelize');
const config = require('../../config');
const { models } = require('../../database');
const { unauthorized, forbidden } = require('../errors');
const { USER_STATUS } = require('../constants');

const CACHE_MS = 10_000;
const userCache = new Map(); // userId -> { at, user }
const sessionCache = new Map(); // sid -> { at, valid }

const fresh = (entry) => entry && Date.now() - entry.at < CACHE_MS;

/** Drop cached state after logout / disable / role change so it takes effect immediately in this process. */
const invalidateUser = (userId) => userCache.delete(userId);
const invalidateSession = (sid) => sessionCache.delete(sid);
const clearCaches = () => { userCache.clear(); sessionCache.clear(); };

function signAccessToken({ userId, sessionId, audience }) {
  return jwt.sign({ sid: sessionId, aud: audience, typ: 'access' }, config.auth.accessSecret, {
    algorithm: 'HS256',
    subject: userId,
    issuer: config.auth.issuer,
    expiresIn: config.auth.accessTtl,
  });
}

function verifyAccessToken(token) {
  const payload = jwt.verify(token, config.auth.accessSecret, { algorithms: ['HS256'], issuer: config.auth.issuer });
  if (payload.typ !== 'access') throw new Error('not an access token');
  return payload;
}

async function loadUser(userId) {
  const cached = userCache.get(userId);
  if (fresh(cached)) return cached.user;
  const user = await models.User.findByPk(userId);
  userCache.set(userId, { at: Date.now(), user });
  return user;
}

async function sessionIsActive(sid) {
  const cached = sessionCache.get(sid);
  if (fresh(cached)) return cached.valid;
  const count = await models.RefreshToken.count({ where: { familyId: sid, revokedAt: null, expiresAt: { [Op.gt]: new Date() } } });
  const valid = count > 0;
  sessionCache.set(sid, { at: Date.now(), valid });
  return valid;
}

async function resolveUser(req) {
  const header = req.get('authorization') || '';
  const [scheme, token] = header.split(' ');
  if (!token || scheme.toLowerCase() !== 'bearer') return { missing: true };

  let payload;
  try {
    payload = verifyAccessToken(token);
  } catch (err) {
    return { error: unauthorized(err.name === 'TokenExpiredError' ? 'Access token expired' : 'Invalid access token', err.name === 'TokenExpiredError' ? 'TOKEN_EXPIRED' : 'INVALID_TOKEN') };
  }

  const [user, active] = await Promise.all([loadUser(payload.sub), sessionIsActive(payload.sid)]);
  if (!user || user.status === USER_STATUS.DISABLED) return { error: unauthorized('This account is not available', 'ACCOUNT_DISABLED') };
  if (!active) return { error: unauthorized('Session has ended, please sign in again', 'SESSION_REVOKED') };
  return { user, payload };
}

/** Routes a user who must change their password is still allowed to call. */
const MUST_CHANGE_ALLOWED = ['/auth/password/change', '/auth/logout', '/auth/me'];

const authenticate = async (req, res, next) => {
  try {
    const r = await resolveUser(req);
    if (r.missing) return next(unauthorized());
    if (r.error) return next(r.error);
    if (r.user.mustChangePassword) {
      const path = req.originalUrl.split('?')[0];
      if (!MUST_CHANGE_ALLOWED.some((p) => path.endsWith(p))) return next(forbidden('You must set a new password first', 'PASSWORD_CHANGE_REQUIRED'));
    }
    req.user = r.user;
    req.ctx.sessionId = r.payload.sid;
    req.ctx.audience = r.payload.aud;
    return next();
  } catch (err) {
    return next(err);
  }
};

const optionalAuth = async (req, res, next) => {
  try {
    const r = await resolveUser(req);
    if (r.user) {
      req.user = r.user;
      req.ctx.sessionId = r.payload.sid;
      req.ctx.audience = r.payload.aud;
    }
    return next();
  } catch (err) {
    return next(err);
  }
};

const requirePlatformAdmin = (req, res, next) => (req.user && req.user.isPlatformAdmin ? next() : next(forbidden('Platform administrator access required')));

module.exports = { authenticate, optionalAuth, requirePlatformAdmin, signAccessToken, verifyAccessToken, invalidateUser, invalidateSession, clearCaches };
