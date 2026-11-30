'use strict';

/**
 * AI module routes (paths relative to /v1).
 *
 *  Attendee
 *    POST /ai/copilot/query                         grounded answer (auth)
 *    POST /ai/copilot/queries/:queryId/feedback     rate / report an answer (own queries)
 *    POST /ai/actions/confirm                       explicit confirmation of a proposed action
 *    GET  /events/:eventId/copilot/help             MA-14 help sheet + the M-11k suggestion chips
 *    POST /ai/assistant/query                       M-13c events assistant across all public events and TX news (auth)
 *    GET  /ai/help/topics, POST /ai/help/query      M-13e app-help Copilot (works signed-out)
 *  Admin
 *    GET|PATCH /admin/events/:eventId/ai/config, GET .../ai/status, POST .../ai/budget-request,
 *    GET|PATCH .../ai/knowledge-sources[/:type], POST .../ai/knowledge/reindex, GET .../ai/diagnostics, GET .../ai/fallbacks
 *  Platform
 *    POST /platform/events/:eventId/ai/budget
 */
const express = require('express');
const { asyncHandler, ok, paginated, parsePagination, buildMeta } = require('../../shared/http');
const validate = require('../../shared/middleware/validate');
const { authenticate, optionalAuth } = require('../../shared/middleware/auth');
const { guard, publicEvent } = require('../../shared/middleware/guard');
const { P } = require('../../shared/permissions');
const { requestLanguage, pick } = require('../../shared/i18n');
const { forbidden, notFound } = require('../../shared/errors');
const C = require('../../shared/constants');
const { models } = require('../../database');
const copilot = require('./copilot.service');
const assistant = require('./assistant.service');
const help = require('./help.service');
const actions = require('./actions.service');
const admin = require('./admin.service');
const cfgService = require('./config.service');
const v = require('./ai.validation');

const router = express.Router();

// ── attendee ─────────────────────────────────────────────────────────────────────────────
router.post('/ai/copilot/query', authenticate, validate({ body: v.query }), asyncHandler(async (req, res) => {
  ok(res, await copilot.query({ req, user: req.user, body: req.body }));
}));

router.post('/ai/copilot/queries/:queryId/feedback', authenticate, validate({ body: v.feedback }), asyncHandler(async (req, res) => {
  const q = await models.CopilotQuery.findOne({ where: { queryId: req.params.queryId, userId: req.user.id } });
  if (!q) throw notFound('Copilot query');
  const { rating, reportType, note } = req.body;
  await models.CopilotFeedback.create({ eventId: q.eventId || null, queryId: q.queryId, userId: req.user.id, rating, reportType, note });
  await q.update({ rating: rating ?? q.rating, flagged: q.flagged || Boolean(reportType) });
  ok(res, { queryId: q.queryId, rating: q.rating, reported: Boolean(reportType) });
}));

router.post('/ai/actions/confirm', authenticate, validate({ body: v.confirm }), asyncHandler(async (req, res) => {
  ok(res, await actions.confirm({ req, user: req.user, token: req.body.token }));
}));

// ── platform assistants (not tied to one event) ──────────────────────────────────────────
router.post('/ai/assistant/query', authenticate, validate({ body: v.assistantQuery }), asyncHandler(async (req, res) => {
  ok(res, await assistant.query({ req, user: req.user, body: req.body }));
}));

const helpLanguage = (req) => requestLanguage(req, (req.user && req.user.preferredLanguage) || 'ar');

router.get('/ai/help/topics', optionalAuth, asyncHandler(async (req, res) => ok(res, help.topics(helpLanguage(req)))));

router.post('/ai/help/query', optionalAuth, validate({ body: v.helpQuery }), asyncHandler(async (req, res) => {
  ok(res, await help.query({ req, user: req.user, body: req.body }));
}));

/** M-11k: the chips under the composer. Each is sent as a normal question to POST /ai/copilot/query. */
const SUGGESTIONS = [
  { id: 'next-session', question: { en: 'Where is my next session?', ar: 'أين جلستي التالية؟' } },
  { id: 'restroom', question: { en: 'Nearest restroom', ar: 'أقرب دورة مياه' } },
  { id: 'lunch', question: { en: 'When is lunch?', ar: 'متى الغداء؟' } },
  { id: 'attendees', question: { en: 'Who is attending from my field?', ar: 'من يحضر من مجالي؟' } },
  { id: 'ticket-problem', question: { en: 'A problem with my ticket', ar: 'مشكلة في تذكرتي' } },
];

/** MA-14: quick questions answered from the app's own structure (no model involved). */
const QUICK_QUESTIONS = [
  { id: 'find-ticket', question: { en: 'Where do I find my ticket?', ar: 'أين أجد تذكرتي؟' }, answer: { en: 'Your ticket is in the "My ticket" tab at the bottom of the screen. Tap it to show your entry code.', ar: 'تذكرتك في تبويب «تذكرتي» أسفل الشاشة. اضغط عليها لعرض رمز الدخول.' }, action: { label: { en: 'Open my ticket', ar: 'افتح تذكرتي' }, deepLink: 'app://ticket' } },
  { id: 'refund', question: { en: 'How do I get a refund?', ar: 'كيف أسترد قيمة التذكرة؟' }, answer: { en: 'Refund rules are shown in your order details and follow the event refund policy.', ar: 'تظهر قواعد الاسترداد في تفاصيل طلبك وفق سياسة الفعالية.' }, action: { label: { en: 'Open my orders', ar: 'افتح طلباتي' }, deepLink: 'app://orders' } },
  { id: 'language', question: { en: 'Change app language', ar: 'تغيير لغة التطبيق' }, answer: { en: 'Open Account, then Language, and choose English or Arabic.', ar: 'افتح حسابي ثم اللغة واختر العربية أو الإنجليزية.' }, action: { label: { en: 'Open settings', ar: 'افتح الإعدادات' }, deepLink: 'app://account/language' } },
  { id: 'notifications', question: { en: "I'm not getting notifications", ar: 'لا تصلني الإشعارات' }, answer: { en: 'Check that notifications are allowed for this app in your phone settings and in Account, then Notifications.', ar: 'تأكد من السماح بالإشعارات للتطبيق في إعدادات الهاتف وفي حسابي ثم الإشعارات.' }, action: { label: { en: 'Open notification settings', ar: 'افتح إعدادات الإشعارات' }, deepLink: 'app://account/notifications' } },
];

router.get('/events/:eventId/copilot/help', optionalAuth, publicEvent, asyncHandler(async (req, res) => {
  const event = req.ctx.event;
  const lang = requestLanguage(req, event.defaultLanguage);
  const cfg = await cfgService.ensureConfig(event.id);
  ok(res, {
    enabled: cfg.copilotEnabled,
    answerOnly: cfg.answerOnly,
    helpPageUrl: copilot.helpUrl(cfg),
    suggestions: SUGGESTIONS.map((s) => ({ id: s.id, question: pick(s.question, lang).text })),
    quickQuestions: QUICK_QUESTIONS.map((q) => ({
      id: q.id,
      question: pick(q.question, lang).text,
      answer: pick(q.answer, lang).text,
      action: { label: pick(q.action.label, lang).text, deepLink: q.action.deepLink },
    })),
  });
}));

// ── admin ────────────────────────────────────────────────────────────────────────────────
const base = '/admin/events/:eventId/ai';

router.get(`${base}/config`, ...guard(P.AI_READ), asyncHandler(async (req, res) => {
  ok(res, cfgService.serializeConfig(await cfgService.rollBudgetIfDue(await cfgService.ensureConfig(req.ctx.event.id))));
}));

/** Budget keys are never organizer-editable (NFR-13): refuse loudly instead of silently stripping them. */
const refuseBudgetKeys = (req, res, next) => {
  const hit = ['monthlyCapMinor', 'usedMinor', 'budgetResetsAt', 'requestedCapMinor'].some((k) => k in (req.body || {}));
  next(hit ? forbidden('AI budget is managed by the platform team; request a change instead', 'AI_BUDGET_READ_ONLY') : undefined);
};

router.patch(`${base}/config`, ...guard(P.AI_WRITE), refuseBudgetKeys, validate({ body: v.patchConfig }), asyncHandler(async (req, res) => {
  ok(res, await admin.updateConfig(req, req.ctx.event, req.body));
}));

router.get(`${base}/status`, ...guard(P.AI_READ), asyncHandler(async (req, res) => ok(res, await admin.status(req.ctx.event))));

router.post(`${base}/budget-request`, ...guard(P.AI_BUDGET_REQUEST), validate({ body: v.budgetRequest }), asyncHandler(async (req, res) => {
  ok(res, await admin.requestBudget(req, req.ctx.event, req.body.requestedCapMinor));
}));

router.get(`${base}/knowledge-sources`, ...guard(P.AI_READ), asyncHandler(async (req, res) => ok(res, await admin.listSources(req.ctx.event))));

router.patch(`${base}/knowledge-sources/:type`, ...guard(P.AI_WRITE), validate({ body: v.patchSource }), asyncHandler(async (req, res) => {
  if (!Object.values(C.KNOWLEDGE_SOURCE_TYPE).includes(req.params.type)) throw notFound('Knowledge source');
  ok(res, await admin.updateSource(req, req.ctx.event, req.params.type, req.body));
}));

router.post(`${base}/knowledge/reindex`, ...guard(P.AI_WRITE), validate({ body: v.reindex }), asyncHandler(async (req, res) => {
  ok(res, await admin.reindex(req, req.ctx.event, req.body.types));
}));

router.get(`${base}/diagnostics`, ...guard(P.AI_READ), validate({ query: v.diagnostics }), asyncHandler(async (req, res) => {
  const pg = parsePagination(req.query);
  const { rows, count } = await admin.diagnostics(req.ctx.event, req.query, pg);
  paginated(res, rows, buildMeta(pg, count));
}));

router.get(`${base}/fallbacks`, ...guard(P.AI_READ), asyncHandler(async (req, res) => ok(res, await admin.fallbackSummary(req.ctx.event))));

// ── platform ─────────────────────────────────────────────────────────────────────────────
router.post('/platform/events/:eventId/ai/budget', ...guard(P.AI_BUDGET_SET), validate({ body: v.setBudget }), asyncHandler(async (req, res) => {
  ok(res, await admin.setBudget(req, req.ctx.event, req.body.monthlyCapMinor));
}));

module.exports = router;
