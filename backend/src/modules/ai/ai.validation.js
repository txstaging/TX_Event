'use strict';

const { z } = require('zod');

const FALLBACK_ACTION = z.enum(['help_page', 'search_link', 'app_search', 'backend_rule']);

const query = z.object({
  eventId: z.string().uuid(),
  question: z.string().trim().min(1).max(1000),
  language: z.enum(['en', 'ar']).optional(),
  context: z.object({ screen: z.string().max(60).optional(), sessionId: z.string().uuid().optional() }).optional(),
});

/** M-13c events assistant: `newsId` = «اسأل المساعد عن هذا الخبر», `conversationId` keeps follow-ups in one thread. */
const assistantQuery = z.object({
  question: z.string().trim().min(1).max(1000),
  newsId: z.string().uuid().optional(),
  conversationId: z.string().trim().regex(/^[A-Za-z0-9_-]{6,40}$/).optional(),
  language: z.enum(['en', 'ar']).optional(),
});

/** M-13e app help. */
const helpQuery = z.object({ question: z.string().trim().min(1).max(500), language: z.enum(['en', 'ar']).optional() });

const feedback = z.object({
  rating: z.union([z.literal(1), z.literal(-1)]).optional(),
  reportType: z.enum(['incorrect', 'unsafe', 'other']).optional(),
  note: z.string().trim().max(500).optional(),
}).refine((v) => v.rating !== undefined || v.reportType !== undefined, { message: 'Provide a rating or a report type' });

const confirm = z.object({ token: z.string().min(16).max(200) });

const patchConfig = z.object({
  copilotEnabled: z.boolean().optional(),
  answerOnly: z.boolean().optional(),
  personalContextEnabled: z.boolean().optional(),
  timeoutMs: z.number().int().min(1000).max(60000).optional(),
  rateLimitPerHour: z.number().int().min(1).max(1000).optional(),
  helpPageUrl: z.string().trim().max(300).nullable().optional(),
  fallbacks: z.object({ noAnswer: FALLBACK_ACTION, timeout: FALLBACK_ACTION, budget: FALLBACK_ACTION, policyConflict: FALLBACK_ACTION }).partial().optional(),
});

const budgetRequest = z.object({ requestedCapMinor: z.number().int().min(0).max(1_000_000_000) });
const setBudget = z.object({ monthlyCapMinor: z.number().int().min(0).max(1_000_000_000).optional() });

const patchSource = z.object({ included: z.boolean().optional(), freshnessRule: z.enum(['live', 'daily', 'weekly', 'manual']).optional() });
const reindex = z.object({ types: z.array(z.enum(['agenda', 'venue', 'faq', 'info_pages', 'news', 'exhibitors'])).optional() });

const diagnostics = z.object({
  page: z.string().optional(),
  pageSize: z.string().optional(),
  confidence: z.enum(['grounded', 'partial', 'unsupported']).optional(),
  fallback: z.string().max(40).optional(),
  language: z.enum(['en', 'ar']).optional(),
  flagged: z.enum(['true', 'false']).optional(),
});

module.exports = { query, assistantQuery, helpQuery, feedback, confirm, patchConfig, budgetRequest, setBudget, patchSource, reindex, diagnostics };
