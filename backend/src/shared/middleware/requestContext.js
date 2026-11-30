'use strict';

/**
 * Creates `req.ctx` and a correlation id carried through logs, audit entries, payment callbacks,
 * scanner sync and AI calls (SRS §13.3). Honours an incoming `X-Request-Id` if it looks safe.
 */
const crypto = require('crypto');

const SAFE_ID = /^[A-Za-z0-9._-]{8,64}$/;

function requestContext(req, res, next) {
  const incoming = req.get('x-request-id');
  const correlationId = incoming && SAFE_ID.test(incoming) ? incoming : `c_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
  req.ctx = {
    correlationId,
    ip: req.ip,
    userAgent: (req.get('user-agent') || '').slice(0, 300),
    channel: (req.get('x-client') || 'api').toLowerCase().slice(0, 20), // mobile | web | admin | scanner
  };
  res.setHeader('X-Request-Id', correlationId);
  next();
}

module.exports = requestContext;
