'use strict';

/**
 * AI: AIConfig, KnowledgeSource, KnowledgeChunk, CopilotQuery, CopilotFeedback, AIJob, PendingAction.
 * Copilot answers are grounded ONLY in published, event-scoped chunks (AIC-002).
 */
const { Model } = require('sequelize');
const { col, opts, DataTypes } = require('../../shared/modelHelpers');
const C = require('../../shared/constants');

function define(sequelize) {
  class AIConfig extends Model {}
  AIConfig.init(
    {
      id: col.pk(),
      eventId: { ...col.fk(), unique: true },
      copilotEnabled: col.bool(true),
      /** DEC-M8-01: first release is answer-only (no save/request actions from chat). */
      answerOnly: col.bool(true),
      personalContextEnabled: col.bool(true),
      /** Monthly AI spend cap in minor units of the event currency (NFR-13). Set by the platform team. */
      monthlyCapMinor: col.int(0),
      usedMinor: col.int(0),
      budgetResetsAt: col.date(),
      requestedCapMinor: col.intNull(),
      requestedBy: col.fk(true),
      requestedAt: col.date(),
      timeoutMs: col.int(30000),
      rateLimitPerHour: col.int(30),
      helpPageUrl: col.str(300),
      /** { noAnswer: 'help_page', timeout: 'search_link', budget: 'app_search', policyConflict: 'backend_rule' } */
      fallbacks: col.json({ noAnswer: 'help_page', timeout: 'search_link', budget: 'app_search', policyConflict: 'backend_rule' }),
      modelVersion: col.str(60),
      updatedBy: col.fk(true),
    },
    opts(sequelize, 'AIConfig', 'ai_configs'),
  );

  class KnowledgeSource extends Model {}
  KnowledgeSource.init(
    {
      id: col.pk(),
      eventId: col.fk(),
      type: col.enum(C.KNOWLEDGE_SOURCE_TYPE),
      included: col.bool(true),
      /** live | daily | weekly | manual */
      freshnessRule: col.strReq(20, { defaultValue: 'live' }),
      /** search_citations | backend_api_only | search_untrusted */
      usage: col.strReq(30, { defaultValue: 'search_citations' }),
      /** Locked sources cannot be toggled (ticket rules are always served by the backend API, AIC-004). */
      locked: col.bool(false),
      itemCount: col.int(0),
      lastVerifiedAt: col.date(),
      lastIndexedAt: col.date(),
    },
    opts(sequelize, 'KnowledgeSource', 'knowledge_sources', { indexes: [{ unique: true, fields: ['event_id', 'type'] }] }),
  );

  /** Retrieval unit. Rebuilt from published records only; drafts are never indexed. */
  class KnowledgeChunk extends Model {}
  KnowledgeChunk.init(
    {
      id: col.pk(),
      eventId: col.fk(),
      sourceType: col.enum(C.KNOWLEDGE_SOURCE_TYPE),
      sourceId: col.strReq(64),
      version: col.int(1),
      language: col.strReq(8, { defaultValue: 'en' }),
      title: col.str(300),
      content: { type: DataTypes.TEXT, allowNull: false },
      deepLink: col.str(300),
      /** Untrusted text (exhibitor/news bodies) is retrieved as DATA only (prompt-injection control). */
      trusted: col.bool(true),
      lastVerifiedAt: col.date(),
    },
    opts(sequelize, 'KnowledgeChunk', 'knowledge_chunks', { indexes: [{ fields: ['event_id', 'source_type'] }, { fields: ['event_id', 'source_id'] }] }),
  );

  /** One Copilot answer (diagnostics, AIC-011). Question/answer text only when AI_STORE_TRANSCRIPTS=true (OP-009). */
  class CopilotQuery extends Model {}
  CopilotQuery.init(
    {
      id: col.pk(),
      /** Public id returned to clients: q_8f21… */
      queryId: col.strReq(24, { unique: true }),
      /** null for the platform assistants (`kind` assistant | help), which are not tied to one event. */
      eventId: col.fk(true),
      /** copilot (in-event) | assistant (M-13c events & news) | help (M-13e app help) */
      kind: col.strReq(20, { defaultValue: 'copilot' }),
      /** Client-chosen thread id of the events assistant: lets «قارن بين الفعاليتين» refer to the previous answer's events. */
      conversationId: col.str(40),
      userId: col.fk(true),
      language: col.str(8),
      confidence: col.enum(C.CONFIDENCE, 'unsupported'),
      sourceRefs: col.json([]), // [{ source_type, source_id, version }]
      tools: col.json([]), // tool names invoked (read-only)
      modelVersion: col.str(60),
      latencyMs: col.intNull(),
      costMinor: col.int(0),
      fallbackReason: col.str(40), // timeout | budget | rate_limit | disabled | no_source | provider_error | policy_conflict
      handoff: col.bool(false),
      rating: col.intNull(),
      flagged: col.bool(false),
      questionHash: col.str(64),
      questionText: col.text(),
      answerText: col.text(),
    },
    opts(sequelize, 'CopilotQuery', 'copilot_queries', { updatedAt: false, indexes: [{ fields: ['event_id', 'created_at'] }, { fields: ['user_id', 'created_at'] }] }),
  );

  class CopilotFeedback extends Model {}
  CopilotFeedback.init(
    {
      id: col.pk(),
      eventId: col.fk(true),
      queryId: col.strReq(24),
      userId: col.fk(),
      rating: col.intNull(), // 1 = helpful, -1 = not helpful
      reportType: col.str(20), // incorrect | unsafe | other
      note: col.str(500),
    },
    opts(sequelize, 'CopilotFeedback', 'copilot_feedback', { updatedAt: false, indexes: [{ fields: ['query_id'] }] }),
  );

  class AIJob extends Model {}
  AIJob.init(
    {
      id: col.pk(),
      eventId: col.fk(),
      type: col.strReq(40), // news_enrich | translate | digest
      status: col.enum(C.AI_JOB_STATUS, 'queued'),
      input: col.json({}),
      output: col.jsonNull(),
      attempts: col.int(0),
      maxAttempts: col.int(3),
      timeoutMs: col.int(30000),
      costMinor: col.int(0),
      idempotencyKey: col.str(160),
      error: col.text(),
      requestedBy: col.fk(true),
      startedAt: col.date(),
      finishedAt: col.date(),
    },
    opts(sequelize, 'AIJob', 'ai_jobs', {
      indexes: [{ fields: ['event_id', 'status'] }, { unique: true, fields: ['event_id', 'idempotency_key'], where: { idempotency_key: { [require('sequelize').Op.ne]: null } }, name: 'ai_jobs_idem_unique' }],
    }),
  );

  /** Proposed state-changing action awaiting explicit user confirmation (AIC-008). */
  class PendingAction extends Model {}
  PendingAction.init(
    {
      id: col.pk(),
      eventId: col.fk(),
      userId: col.fk(),
      type: col.enum({ save_session: 'save_session', request_meeting: 'request_meeting' }),
      payload: col.json({}),
      tokenHash: col.strReq(64, { unique: true }),
      expiresAt: col.dateReq(),
      consumedAt: col.date(),
      queryId: col.str(24),
    },
    opts(sequelize, 'PendingAction', 'pending_actions', { indexes: [{ fields: ['user_id'] }] }),
  );

  return { AIConfig, KnowledgeSource, KnowledgeChunk, CopilotQuery, CopilotFeedback, AIJob, PendingAction };
}

module.exports = { define };
