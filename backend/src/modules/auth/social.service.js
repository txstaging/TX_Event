'use strict';

/**
 * Social sign-in verifier (mobile M-02 «Apple» / «Google»).
 *
 * The app obtains an OpenID Connect **ID token** from the provider SDK and posts it here. We never trust the
 * token's content until its RS256 signature has been checked against the provider's published keys (JWKS), and
 * `iss`, `aud` (one of OUR client ids), `exp` and a verified e-mail have been confirmed.
 *
 *   verifyIdToken('google', idToken) → { provider, subject, email, firstName, lastName, avatarUrl }
 *
 * Network access is behind two seams so tests (and other transports) can replace it:
 *   setJwksFetcher(fn)        fn(url) → { keys: [...] }   — keeps the full verification, only swaps the HTTP call
 *   setVerifier(provider, fn) fn(idToken) → identity      — replaces the verification of one provider entirely
 */
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const config = require('../../config');
const { AppError, notImplemented } = require('../../shared/errors');
const { SOCIAL_PROVIDER } = require('../../shared/constants');
const logger = require('../../shared/logger');

const PROVIDERS = {
  [SOCIAL_PROVIDER.GOOGLE]: {
    issuers: ['https://accounts.google.com', 'accounts.google.com'],
    jwksUrl: 'https://www.googleapis.com/oauth2/v3/certs',
  },
  [SOCIAL_PROVIDER.APPLE]: {
    issuers: ['https://appleid.apple.com'],
    jwksUrl: 'https://appleid.apple.com/auth/keys',
  },
};

const invalidToken = (message = 'The sign-in token is not valid') => new AppError(401, 'SOCIAL_TOKEN_INVALID', message);

// ── JWKS (cached per provider) ──────────────────────────────
async function httpJwksFetcher(url) {
  const res = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`JWKS request failed with HTTP ${res.status}`);
  return res.json();
}

let jwksFetcher = httpJwksFetcher;
const jwksCache = new Map(); // provider -> { at, keys: Map(kid -> KeyObject) }
const customVerifiers = new Map();
/** An unknown `kid` triggers a refetch (key rotation), but never more often than this. */
const MIN_REFETCH_MS = 60_000;

async function loadKeys(provider) {
  let body;
  try {
    body = await jwksFetcher(PROVIDERS[provider].jwksUrl);
  } catch (err) {
    logger.error({ err, provider }, 'could not load the provider signing keys');
    throw new AppError(503, 'SOCIAL_PROVIDER_UNAVAILABLE', 'Sign-in with this provider is temporarily unavailable. Try again or use your e-mail.');
  }
  const keys = new Map();
  for (const jwk of (body && body.keys) || []) {
    if (!jwk || jwk.kty !== 'RSA' || !jwk.kid || (jwk.use && jwk.use !== 'sig')) continue;
    try {
      keys.set(jwk.kid, crypto.createPublicKey({ key: jwk, format: 'jwk' }));
    } catch (err) {
      logger.warn({ err, provider, kid: jwk.kid }, 'ignoring an unreadable signing key');
    }
  }
  const entry = { at: Date.now(), keys };
  jwksCache.set(provider, entry);
  return entry;
}

async function signingKey(provider, kid) {
  const ttlMs = config.auth.social.jwksCacheMinutes * 60_000;
  let entry = jwksCache.get(provider);
  if (!entry || Date.now() - entry.at > ttlMs) entry = await loadKeys(provider);
  if (!entry.keys.has(kid) && Date.now() - entry.at > MIN_REFETCH_MS) entry = await loadKeys(provider);
  return entry.keys.get(kid) || null;
}

// ── Verification ────────────────────────────────────────────
const clientIds = (provider) => (config.auth.social[provider] ? config.auth.social[provider].clientIds : []);
const isEnabled = (provider) => Boolean(PROVIDERS[provider]) && clientIds(provider).length > 0;

const clean = (value, max) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null);

async function verifyWithJwks(provider, idToken) {
  const decoded = jwt.decode(idToken, { complete: true });
  if (!decoded || typeof decoded.payload !== 'object' || !decoded.header) throw invalidToken();
  // Only RS256 is accepted: never let the token choose a weaker or symmetric algorithm.
  if (decoded.header.alg !== 'RS256' || !decoded.header.kid) throw invalidToken();

  const key = await signingKey(provider, decoded.header.kid);
  if (!key) throw invalidToken();

  let claims;
  try {
    claims = jwt.verify(idToken, key, { algorithms: ['RS256'], issuer: PROVIDERS[provider].issuers, audience: clientIds(provider), clockTolerance: 30 });
  } catch (err) {
    throw invalidToken(err.name === 'TokenExpiredError' ? 'The sign-in token has expired' : undefined);
  }
  if (!claims.exp || !claims.sub) throw invalidToken();

  const email = clean(claims.email, 255);
  // Apple sends `email_verified` as the string "true"; Google as a boolean.
  const verified = claims.email_verified === true || claims.email_verified === 'true';
  if (!email || !verified) throw new AppError(401, 'SOCIAL_EMAIL_UNVERIFIED', 'This account has no verified e-mail address. Sign in with your e-mail instead.');

  const picture = clean(claims.picture, 500);
  return {
    provider,
    subject: String(claims.sub),
    email: email.toLowerCase(),
    firstName: clean(claims.given_name, 80),
    lastName: clean(claims.family_name, 80),
    avatarUrl: picture && /^https:\/\//i.test(picture) ? picture : null,
  };
}

/** Verify a provider ID token. Throws 501 when the provider is unknown or has no client ids configured. */
async function verifyIdToken(provider, idToken) {
  if (!isEnabled(provider)) throw notImplemented('Sign-in with this provider is not enabled', 'SOCIAL_LOGIN_NOT_ENABLED');
  const custom = customVerifiers.get(provider);
  return custom ? custom(idToken) : verifyWithJwks(provider, idToken);
}

// ── Seams ───────────────────────────────────────────────────
function setJwksFetcher(fn) {
  jwksFetcher = fn || httpJwksFetcher;
  jwksCache.clear();
}
function setVerifier(provider, fn) {
  if (fn) customVerifiers.set(provider, fn);
  else customVerifiers.delete(provider);
}

module.exports = { PROVIDERS, isEnabled, verifyIdToken, setJwksFetcher, setVerifier };
