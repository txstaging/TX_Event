'use strict';

/**
 * AI configuration & governance per event (AIC-001, AIC-003, NFR-13): config row, knowledge-source rows,
 * budget accounting. Budget fields are read-only for organizers; only the platform team sets the cap.
 */
const { models } = require('../../database');
const C = require('../../shared/constants');
const config = require('../../config');

/** Default knowledge sources (AIC-02): how each source is used and how fresh it must be. */
const SOURCE_DEFAULTS = {
  agenda: { usage: 'search_citations', freshnessRule: 'live', included: true, locked: false },
  venue: { usage: 'search_citations', freshnessRule: 'daily', included: true, locked: false },
  ticket_rules: { usage: 'backend_api_only', freshnessRule: 'live', included: true, locked: true },
  faq: { usage: 'search_citations', freshnessRule: 'live', included: true, locked: false },
  info_pages: { usage: 'search_citations', freshnessRule: 'weekly', included: true, locked: false },
  news: { usage: 'search_citations', freshnessRule: 'live', included: true, locked: false },
  exhibitors: { usage: 'search_untrusted', freshnessRule: 'manual', included: false, locked: false },
};

async function ensureConfig(eventId) {
  const [row] = await models.AIConfig.findOrCreate({
    where: { eventId },
    defaults: { eventId, timeoutMs: config.ai.timeoutMs, modelVersion: modelVersion() },
  });
  return row;
}

async function ensureSources(eventId) {
  const existing = await models.KnowledgeSource.findAll({ where: { eventId } });
  const have = new Set(existing.map((s) => s.type));
  const missing = Object.values(C.KNOWLEDGE_SOURCE_TYPE).filter((t) => !have.has(t));
  if (missing.length) await models.KnowledgeSource.bulkCreate(missing.map((type) => ({ eventId, type, ...SOURCE_DEFAULTS[type] })), { ignoreDuplicates: true });
  return models.KnowledgeSource.findAll({ where: { eventId }, order: [['type', 'ASC']] });
}

const modelVersion = () => (config.ai.provider === 'none' ? 'deterministic-v1' : config.ai.model || config.ai.provider);

/** Budget is "metered" only when the platform team set a cap; cap 0 means unmetered (deterministic mode costs nothing). */
const budgetExhausted = (cfg) => cfg.monthlyCapMinor > 0 && cfg.usedMinor >= cfg.monthlyCapMinor;

const budgetUsedPercent = (cfg) => (cfg.monthlyCapMinor > 0 ? Math.min(Math.round((cfg.usedMinor / cfg.monthlyCapMinor) * 100), 100) : 0);

/** Monthly rollover: reset usage when the period has ended (NFR-13). */
async function rollBudgetIfDue(cfg) {
  const now = new Date();
  if (cfg.budgetResetsAt && cfg.budgetResetsAt > now) return cfg;
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  await cfg.update({ usedMinor: 0, budgetResetsAt: next });
  return cfg;
}

/** Minor-unit cost of a provider call: one minor unit per started 1000 tokens (deterministic mode = 0). */
const costOf = (usage) => {
  const tokens = usage ? (usage.promptTokens || 0) + (usage.completionTokens || 0) : 0;
  return tokens > 0 ? Math.ceil(tokens / 1000) : 0;
};

async function addUsage(eventId, costMinor) {
  if (costMinor > 0) await models.AIConfig.increment({ usedMinor: costMinor }, { where: { eventId } });
}

const serializeConfig = (cfg) => ({
  copilotEnabled: cfg.copilotEnabled,
  answerOnly: cfg.answerOnly,
  personalContextEnabled: cfg.personalContextEnabled,
  timeoutMs: cfg.timeoutMs,
  rateLimitPerHour: cfg.rateLimitPerHour,
  helpPageUrl: cfg.helpPageUrl,
  fallbacks: cfg.fallbacks,
  modelVersion: cfg.modelVersion || modelVersion(),
  provider: config.ai.provider,
  storeTranscripts: config.ai.storeTranscripts,
  // read-only for owners (NFR-13)
  budget: {
    monthlyCapMinor: cfg.monthlyCapMinor,
    usedMinor: cfg.usedMinor,
    usedPercent: budgetUsedPercent(cfg),
    resetsAt: cfg.budgetResetsAt,
    requestedCapMinor: cfg.requestedCapMinor,
    requestedAt: cfg.requestedAt,
  },
});

/** Sources that currently feed the index (included and not backend-api-only). */
async function indexableTypes(eventId) {
  const rows = await ensureSources(eventId);
  return rows.filter((s) => s.included && s.usage !== 'backend_api_only').map((s) => s.type);
}

module.exports = { ensureConfig, ensureSources, serializeConfig, budgetExhausted, budgetUsedPercent, rollBudgetIfDue, costOf, addUsage, indexableTypes, modelVersion, SOURCE_DEFAULTS };
