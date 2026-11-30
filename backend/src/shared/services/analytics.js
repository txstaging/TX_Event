'use strict';

/**
 * Privacy-conscious product analytics (SRS §13.2). Fire-and-forget: never blocks or fails a request.
 * The actor is stored as an HMAC pseudonym, never as a user id; metadata must not contain PII or free text.
 *
 *   analytics.track(C.ANALYTICS.TICKET_ISSUED, { req, eventId, userId, metadata: { passType: 'business' } });
 */
const { models } = require('../../database');
const config = require('../../config');
const { hmac } = require('../crypto');
const logger = require('../logger');

const pseudonym = (userId) => (userId ? hmac(config.auth.accessSecret, `analytics:${userId}`).slice(0, 32) : null);

function track(name, { req, eventId, organizationId, userId, channel, metadata = {}, correlationId, transaction } = {}) {
  const ctx = (req && req.ctx) || {};
  const row = {
    name,
    eventId: eventId ?? (ctx.event && ctx.event.id) ?? null,
    organizationId: organizationId ?? (ctx.event && ctx.event.organizationId) ?? null,
    actorPseudonym: pseudonym(userId ?? (req && req.user && req.user.id)),
    channel: channel || ctx.channel || 'system',
    correlationId: correlationId ?? ctx.correlationId ?? null,
    metadata,
    occurredAt: new Date(),
  };
  const p = models.AnalyticsEvent.create(row, { transaction }).catch((err) => logger.warn({ err, name }, 'analytics write failed'));
  // When running inside a transaction the caller can await the returned promise; otherwise it is fire-and-forget.
  return p;
}

module.exports = { track, pseudonym };
