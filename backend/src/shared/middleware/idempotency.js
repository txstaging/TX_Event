'use strict';

/**
 * `Idempotency-Key` support (SRS §9.3: every write where duplicate processing would be harmful).
 *
 *   router.post('/orders', authenticate, idempotent('orders.create', { required: true }), handler)
 *
 * First request with a key → processed, response stored. Same key + same body → stored response replayed
 * (header `Idempotent-Replayed: true`). Same key + different body → 422 IDEMPOTENCY_KEY_REUSED.
 * Same key while the first is still running → 409 IDEMPOTENCY_IN_PROGRESS. 5xx responses are not stored.
 */
const { models } = require('../../database');
const { badRequest, unprocessable, conflict } = require('../errors');
const { sha256 } = require('../crypto');

const TTL_HOURS = 24;

const idempotent = (scope, { required = false } = {}) => async (req, res, next) => {
  try {
    const key = req.get('idempotency-key');
    if (!key) return required ? next(badRequest('The Idempotency-Key header is required for this request', undefined, 'IDEMPOTENCY_KEY_REQUIRED')) : next();
    if (key.length > 160) return next(badRequest('Idempotency-Key is too long (max 160 characters)'));

    const fullScope = `${scope}:${req.user ? req.user.id : req.ip}`;
    const requestHash = sha256(`${req.method}:${req.originalUrl}:${JSON.stringify(req.body || {})}`);
    const expiresAt = new Date(Date.now() + TTL_HOURS * 3600 * 1000);

    let row;
    try {
      row = await models.IdempotencyKey.create({ scope: fullScope, key, requestHash, expiresAt, userId: req.user ? req.user.id : null });
    } catch (err) {
      if (err.name !== 'SequelizeUniqueConstraintError') throw err;
      const existing = await models.IdempotencyKey.findOne({ where: { scope: fullScope, key } });
      if (!existing) return next(conflict('Please retry the request', 'IDEMPOTENCY_RETRY'));
      if (existing.expiresAt < new Date()) {
        await existing.destroy();
        return idempotent(scope, { required })(req, res, next);
      }
      if (existing.requestHash !== requestHash) return next(unprocessable('This Idempotency-Key was already used with a different request', 'IDEMPOTENCY_KEY_REUSED'));
      if (existing.status === 'completed') {
        res.set('Idempotent-Replayed', 'true');
        return res.status(existing.responseStatus).json(existing.responseBody);
      }
      return next(conflict('A request with this Idempotency-Key is still being processed', 'IDEMPOTENCY_IN_PROGRESS'));
    }

    // Capture the response so it can be replayed.
    const originalJson = res.json.bind(res);
    res.json = (body) => {
      const status = res.statusCode;
      const save = status >= 500 ? row.destroy() : row.update({ status: 'completed', responseStatus: status, responseBody: body });
      save.catch(() => {}).finally(() => originalJson(body));
      return res;
    };
    return next();
  } catch (err) {
    return next(err);
  }
};

module.exports = idempotent;
