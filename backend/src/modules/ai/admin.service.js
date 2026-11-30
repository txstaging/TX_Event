'use strict';

/** Organizer-facing AI governance: status, diagnostics, budget workflow, knowledge sources (AIC-01..AIC-05, NFR-13). */
const { Op, fn, col: sqlCol } = require('sequelize');
const { models } = require('../../database');
const audit = require('../../shared/services/audit');
const config = require('../../config');
const { unprocessable, conflict, notFound } = require('../../shared/errors');
const cfgService = require('./config.service');
const knowledge = require('./knowledge.service');

const startOfUtcDay = () => {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
};

const p95 = (values) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(Math.ceil(sorted.length * 0.95) - 1, sorted.length - 1)];
};

/** AIC-01 "Copilot status & guardrails" numbers. */
async function status(event) {
  const cfg = await cfgService.rollBudgetIfDue(await cfgService.ensureConfig(event.id));
  const rows = await models.CopilotQuery.findAll({ where: { eventId: event.id, createdAt: { [Op.gte]: startOfUtcDay() } }, attributes: ['confidence', 'fallbackReason', 'latencyMs'], limit: 10000 });
  const grounded = rows.filter((r) => r.confidence === 'grounded').length;
  return {
    copilotEnabled: cfg.copilotEnabled,
    answerOnly: cfg.answerOnly,
    provider: config.ai.provider,
    modelVersion: cfg.modelVersion || cfgService.modelVersion(),
    questionsToday: rows.length,
    groundedPercent: rows.length ? Math.round((grounded / rows.length) * 100) : null,
    fallbacksToday: rows.filter((r) => r.fallbackReason || r.confidence === 'unsupported').length,
    p95LatencyMs: p95(rows.map((r) => r.latencyMs).filter((n) => n !== null)),
    budgetUsedPercent: cfgService.budgetUsedPercent(cfg),
    budgetExhausted: cfgService.budgetExhausted(cfg),
  };
}

/** AIC-011: never exposes question/answer text unless transcripts are stored (those columns are then populated). */
async function diagnostics(event, query, pg) {
  const where = { eventId: event.id };
  if (query.confidence) where.confidence = query.confidence;
  if (query.fallback) where.fallbackReason = query.fallback;
  if (query.language) where.language = query.language;
  if (query.flagged === 'true') where.flagged = true;
  const { rows, count } = await models.CopilotQuery.findAndCountAll({ where, order: [['createdAt', 'DESC']], limit: pg.limit, offset: pg.offset });
  return {
    count,
    rows: rows.map((q) => ({
      queryId: q.queryId,
      time: q.createdAt,
      language: q.language,
      confidence: q.confidence,
      sourcesCited: q.sourceRefs,
      toolsUsed: q.tools,
      modelVersion: q.modelVersion,
      latencyMs: q.latencyMs,
      costMinor: q.costMinor,
      fallbackReason: q.fallbackReason,
      rating: q.rating,
      flagged: q.flagged,
      ...(config.ai.storeTranscripts ? { question: q.questionText, answer: q.answerText } : {}),
    })),
  };
}

/** AIC-04 summary of what attendees were served instead of an AI answer. */
async function fallbackSummary(event) {
  const cfg = await cfgService.ensureConfig(event.id);
  const grouped = await models.CopilotQuery.findAll({
    where: { eventId: event.id, [Op.or]: [{ fallbackReason: { [Op.ne]: null } }, { confidence: 'unsupported' }] },
    attributes: ['fallbackReason', [fn('COUNT', sqlCol('id')), 'count']],
    group: ['fallbackReason'],
    raw: true,
  });
  return {
    helpPageUrl: cfg.helpPageUrl,
    rules: cfg.fallbacks,
    timeoutMs: cfg.timeoutMs,
    rateLimitPerHour: cfg.rateLimitPerHour,
    counts: grouped.map((g) => ({ reason: g.fallbackReason || 'unsupported', count: Number(g.count) })),
  };
}

async function updateConfig(req, event, patch) {
  if (patch.answerOnly === false) throw unprocessable('Answer-only mode is locked on in this release', 'ANSWER_ONLY_LOCKED');
  const cfg = await cfgService.ensureConfig(event.id);
  const before = cfgService.serializeConfig(cfg);
  await cfg.update({ ...patch, ...(patch.fallbacks ? { fallbacks: { ...cfg.fallbacks, ...patch.fallbacks } } : {}), updatedBy: req.user.id });
  const after = cfgService.serializeConfig(cfg);
  await audit.record(req, { action: 'ai.config_updated', objectType: 'ai_config', objectId: cfg.id, before, after });
  return after;
}

async function requestBudget(req, event, requestedCapMinor) {
  const cfg = await cfgService.ensureConfig(event.id);
  await cfg.update({ requestedCapMinor, requestedBy: req.user.id, requestedAt: new Date() });
  await audit.record(req, { action: 'ai.budget_requested', objectType: 'ai_config', objectId: cfg.id, before: { monthlyCapMinor: cfg.monthlyCapMinor }, after: { requestedCapMinor } });
  return cfgService.serializeConfig(cfg);
}

/** Platform admin only (NFR-13): applies an explicit cap or the pending request. */
async function setBudget(req, event, monthlyCapMinor) {
  const cfg = await cfgService.ensureConfig(event.id);
  const cap = monthlyCapMinor ?? cfg.requestedCapMinor;
  if (cap === null || cap === undefined) throw unprocessable('Provide monthlyCapMinor or wait for a pending request', 'NO_BUDGET_REQUEST');
  const before = { monthlyCapMinor: cfg.monthlyCapMinor, requestedCapMinor: cfg.requestedCapMinor };
  await cfg.update({ monthlyCapMinor: cap, requestedCapMinor: null, requestedBy: null, requestedAt: null, updatedBy: req.user.id });
  await audit.record(req, { action: 'ai.budget_set', objectType: 'ai_config', objectId: cfg.id, before, after: { monthlyCapMinor: cap } });
  return cfgService.serializeConfig(cfg);
}

const serializeSource = (s) => ({
  type: s.type, usage: s.usage, included: s.included, freshnessRule: s.freshnessRule, locked: s.locked,
  itemCount: s.itemCount, lastVerifiedAt: s.lastVerifiedAt, lastIndexedAt: s.lastIndexedAt,
  status: s.locked ? 'always_live' : s.included ? 'on' : 'off',
});

async function listSources(event) {
  return (await cfgService.ensureSources(event.id)).map(serializeSource);
}

async function updateSource(req, event, type, patch) {
  const sources = await cfgService.ensureSources(event.id);
  const src = sources.find((s) => s.type === type);
  if (!src) throw notFound('Knowledge source');
  if (src.locked) throw conflict('This source is locked: ticket rules are always served by the backend API', 'SOURCE_LOCKED');
  const before = serializeSource(src);
  await src.update(patch);
  await knowledge.rebuild(event.id, { types: [type] });
  await src.reload();
  await audit.record(req, { action: 'ai.source_updated', objectType: 'knowledge_source', objectId: src.id, objectLabel: type, before, after: serializeSource(src) });
  return serializeSource(src);
}

async function reindex(req, event, types) {
  const result = await knowledge.rebuild(event.id, { types });
  await audit.record(req, { action: 'ai.reindex', objectType: 'knowledge_index', objectId: event.id, after: result });
  return { chunks: result, sources: await listSources(event) };
}

module.exports = { status, diagnostics, fallbackSummary, updateConfig, requestBudget, setBudget, listSources, updateSource, reindex };
