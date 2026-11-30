'use strict';

/** Nightly/periodic AI housekeeping: index refresh by freshness rule and diagnostics retention (AIC-011). */
const { Op } = require('sequelize');
const { models } = require('../../database');
const config = require('../../config');
const knowledge = require('./knowledge.service');

const DAY = 86400000;
// `live` sources are event driven; the nightly pass is only a safety net, so they refresh like `daily` ones.
const dueAfterMs = (rule) => (rule === 'weekly' ? 7 * DAY : DAY - 3600000);

/** Rebuild sources whose freshness window has elapsed (manual sources never auto-refresh). */
async function refreshDueSources() {
  const sources = await models.KnowledgeSource.findAll({ where: { included: true, freshnessRule: { [Op.ne]: 'manual' }, usage: { [Op.ne]: 'backend_api_only' } } });
  const now = Date.now();
  const due = new Map();
  for (const s of sources) {
    const age = s.lastIndexedAt ? now - s.lastIndexedAt.getTime() : Infinity;
    if (age >= dueAfterMs(s.freshnessRule)) {
      if (!due.has(s.eventId)) due.set(s.eventId, []);
      due.get(s.eventId).push(s.type);
    }
  }
  for (const [eventId, types] of due) await knowledge.rebuild(eventId, { types });
}

/** Diagnostics older than the retention window are deleted (privacy, OP-009). */
async function purgeDiagnostics() {
  const cutoff = new Date(Date.now() - config.ai.diagnosticsRetentionDays * DAY);
  return models.CopilotQuery.destroy({ where: { createdAt: { [Op.lt]: cutoff } } });
}

module.exports = [
  { name: 'ai.refresh-knowledge', run: refreshDueSources },
  { name: 'ai.purge-diagnostics', run: purgeDiagnostics },
];
