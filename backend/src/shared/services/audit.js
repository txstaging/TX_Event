'use strict';

/**
 * Audit trail writer (SRS §10.1). Call from services for every privileged change, payment/refund action,
 * export, failed access attempt and high-risk AI tool use.
 *
 *   await audit.record(req, { action: 'refund.approved', objectType: 'refund', objectId: r.id, objectLabel: 'RF-0091', before, after });
 *   await audit.record(null, { organizationId, eventId, actorLabel: 'System', action: 'payment.settled', ... });
 *
 * Pass `{ transaction }` in the second argument's `transaction` key to make the entry part of a DB transaction.
 */
const { models } = require('../../database');
const logger = require('../logger');

/** Remove obviously sensitive keys before persisting before/after snapshots. */
const SENSITIVE = new Set(['password', 'passwordHash', 'password_hash', 'token', 'tokenHash', 'qrToken', 'refreshToken', 'accessToken', 'secret']);
function scrub(value) {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map(scrub);
  if (value instanceof Date) return value;
  if (typeof value === 'object') {
    const plain = typeof value.toJSON === 'function' ? value.toJSON() : value;
    return Object.fromEntries(Object.entries(plain).filter(([k]) => !SENSITIVE.has(k)).map(([k, v]) => [k, scrub(v)]));
  }
  return value;
}

/** Keep values inside their column widths so an over-long label can never make the audit write fail. */
const fit = (value, max) => (value === null || value === undefined ? value : String(value).slice(0, max));

async function record(req, entry) {
  const ctx = (req && req.ctx) || {};
  const user = (req && req.user) || null;
  const { transaction, ...data } = entry;
  try {
    return await models.AuditEvent.create(
      {
        organizationId: data.organizationId ?? (ctx.event && ctx.event.organizationId) ?? (user && user.organizationId) ?? null,
        eventId: data.eventId ?? (ctx.event && ctx.event.id) ?? null,
        actorId: data.actorId ?? (user && user.id) ?? null,
        actorLabel: fit(data.actorLabel ?? (user ? user.fullName : 'System'), 160),
        actorRole: fit(data.actorRole ?? (ctx.roles && ctx.roles.join(',')) ?? null, 40),
        action: fit(data.action, 100),
        objectType: fit(data.objectType ?? null, 60),
        objectId: data.objectId ? fit(data.objectId, 80) : null,
        objectLabel: fit(data.objectLabel ?? null, 200),
        before: scrub(data.before) ?? null,
        after: scrub(data.after) ?? null,
        result: data.result || 'success',
        reason: data.reason ?? null,
        correlationId: data.correlationId ?? ctx.correlationId ?? null,
        ip: ctx.ip ?? null,
        userAgent: ctx.userAgent ?? null,
      },
      { transaction },
    );
  } catch (err) {
    // An audit failure must never be swallowed silently, but it must not take the request down inside a read path.
    logger.error({ err, action: data.action }, 'failed to write audit event');
    if (transaction) throw err; // inside a transaction: abort so the change and its audit stay atomic
    return null;
  }
}

/** Record a denied/failed access attempt (UAT-23). Never throws. */
const denied = (req, action, extra = {}) => record(req, { action, result: 'denied', ...extra });

module.exports = { record, denied, scrub };
