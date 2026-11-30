'use strict';

/**
 * Keeps the knowledge index fresh (AIC-010): content changes trigger a debounced per-event rebuild of only
 * the affected sources. Manual-freshness sources are left alone until an explicit reindex.
 */
const knowledge = require('./knowledge.service');
const logger = require('../../shared/logger');

const settings = { debounceMs: 1500 };
const pending = new Map(); // eventId -> { timer, types:Set }

function schedule(eventId, types) {
  if (!eventId) return;
  const entry = pending.get(eventId) || { timer: null, types: new Set() };
  types.forEach((t) => entry.types.add(t));
  clearTimeout(entry.timer);
  entry.timer = setTimeout(async () => {
    pending.delete(eventId);
    try {
      await knowledge.rebuild(eventId, { types: [...entry.types], respectManual: true });
    } catch (err) {
      logger.error({ err, eventId }, 'knowledge rebuild failed');
    }
  }, settings.debounceMs);
  entry.timer.unref();
  pending.set(eventId, entry);
}

function register(bus) {
  bus.on('content.changed', ({ event, eventId, entityType }) => schedule(eventId || (event && event.id), knowledge.ENTITY_SOURCES[entityType] || Object.keys(knowledge.BUILDERS)));
  bus.on('session.changed', ({ event }) => schedule(event && event.id, ['agenda']));
  bus.on('speaker.changed', ({ event }) => schedule(event && event.id, ['agenda']));
  bus.on('news.published', ({ event }) => schedule(event && event.id, ['news']));
  bus.on('news.retracted', ({ event }) => schedule(event && event.id, ['news']));
  // Account erased (M-14f): diagnostics stay as anonymous statistics, without the person or any stored text.
  bus.on('user.deleted', async ({ userId }) => {
    if (!userId) return;
    const { models } = require('../../database');
    await models.CopilotQuery.update({ userId: null, questionText: null, answerText: null }, { where: { userId } });
    await models.PendingAction.destroy({ where: { userId } });
  });
}

module.exports = { register, settings, schedule };
