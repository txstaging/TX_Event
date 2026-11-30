'use strict';

const rateLimit = require('express-rate-limit');
const config = require('../../config');

const handler = (req, res) =>
  res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many requests, please slow down', correlation_id: req.ctx && req.ctx.correlationId } });

const make = (max) =>
  rateLimit({
    windowMs: config.rateLimit.windowSeconds * 1000,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    skip: () => config.isTest,
    handler,
  });

/** Global limiter for the whole API. */
const globalLimiter = make(config.rateLimit.max);
/** Stricter limiter for credential endpoints (login, OTP, password reset). */
const authLimiter = make(config.rateLimit.authMax);

module.exports = { globalLimiter, authLimiter, make };
