'use strict';

const crypto = require('crypto');

const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');
const hmac = (secret, value) => crypto.createHmac('sha256', secret).update(value).digest('hex');

/** High-entropy URL-safe token (default 32 bytes ≈ 256 bits). */
const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');

/** Numeric OTP of `digits` digits, uniformly distributed. */
const randomCode = (digits = 6) => String(crypto.randomInt(0, 10 ** digits)).padStart(digits, '0');

/** Human-friendly upper-case code, e.g. TKT-8F3A… (no 0/O/1/I to avoid scan confusion). */
function shortCode(length = 8) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < length; i += 1) out += alphabet[crypto.randomInt(0, alphabet.length)];
  return out;
}

/** Constant-time string comparison. */
function safeEqual(a, b) {
  const ab = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

const uuid = () => crypto.randomUUID();

module.exports = { sha256, hmac, randomToken, randomCode, shortCode, safeEqual, uuid };
