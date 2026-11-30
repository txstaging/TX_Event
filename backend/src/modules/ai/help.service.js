'use strict';

/**
 * App-help Copilot (M-13e): questions about the app, booking and tickets — not about one event.
 * Deterministic on purpose: the answer is the best-matching entry of the curated knowledge base (help.kb.js), or
 * of the help-centre FAQ when that table exists. No model is called, so a policy can never be made up; an unknown
 * question gets an honest fallback and the support hand-off. Works signed-out (the chips are on the sign-in path).
 */
const crypto = require('crypto');
const { models } = require('../../database');
const C = require('../../shared/constants');
const config = require('../../config');
const analytics = require('../../shared/services/analytics');
const logger = require('../../shared/logger');
const { sha256 } = require('../../shared/crypto');
const { pick } = require('../../shared/i18n');
const { isInjection, isArabic, STOPWORDS } = require('./safety');
const { norm, words } = require('./text');
const kb = require('./help.kb');

const KIND = 'help';
/** Share of the question's words an FAQ question must contain to count as the same question. */
const FAQ_MIN_COVERAGE = 0.6;
const STOP = new Set([...STOPWORDS].map(norm));

const supportEmail = () => (config.app && config.app.supportEmail) || 'support@txevents.com';
const action = (type, lang) => ({ type, label: kb.ACTION_LABELS[type][lang] || kb.ACTION_LABELS[type].en });

function topics(lang) {
  return kb.ENTRIES.filter((e) => e.chip).map((e) => ({ key: e.key, label: e.chip[lang] || e.chip.en }));
}

/** Help-centre FAQ entries (another module's table). Absent table or schema drift must never break the Copilot. */
async function faqEntries() {
  if (!models.HelpFaqItem) return [];
  try {
    const rows = await models.HelpFaqItem.findAll({ order: [['sortOrder', 'ASC']], limit: 200 });
    return rows.filter((r) => r.active !== false && r.question && r.answer);
  } catch (err) {
    logger.warn({ err }, 'help FAQ could not be read; answering from the built-in knowledge base only');
    return [];
  }
}

const contentWords = (text) => [...new Set(words(norm(text)).filter((w) => !STOP.has(w) && w.length > 1))];

/** The FAQ item whose question shares most words with the user's question (and enough of them). */
function bestFaq(question, rows) {
  const asked = contentWords(question);
  if (!asked.length) return null;
  let best = null;
  for (const row of rows) {
    const hay = new Set(contentWords(`${(row.question.ar || '')} ${(row.question.en || '')}`));
    const coverage = asked.filter((w) => hay.has(w) || hay.has(w.replace(/^ال/, '')) || hay.has(`ال${w}`)).length / asked.length;
    if (coverage >= FAQ_MIN_COVERAGE && (!best || coverage > best.coverage)) best = { row, coverage };
  }
  return best && best.row;
}

function fromEntry(entry, lang) {
  return {
    topic: entry.key,
    answer: entry.answer[lang] || entry.answer.en,
    steps: entry.steps[lang] || entry.steps.en,
    notes: entry.notes[lang] || entry.notes.en,
    actions: entry.actions.map((type) => action(type, lang)),
  };
}

async function answer(question, lang) {
  const q = norm(question);
  if (isInjection(question)) return { matched: false, flagged: true, topic: null, answer: kb.FALLBACK.answer[lang] || kb.FALLBACK.answer.en, steps: [], notes: [], actions: [action('contact_support', lang)] };
  const entry = kb.ENTRIES.find((e) => e.match.some((re) => re.test(q)));
  if (entry) return { matched: true, source: 'kb', ...fromEntry(entry, lang) };
  const faq = bestFaq(question, await faqEntries());
  if (faq) return { matched: true, source: 'faq', topic: `faq:${faq.id}`, answer: pick(faq.answer, lang, 'ar').text, steps: [], notes: [], actions: [action('contact_support', lang)] };
  return { matched: false, topic: null, answer: kb.FALLBACK.answer[lang] || kb.FALLBACK.answer.en, steps: [], notes: [], actions: [action('contact_support', lang)] };
}

async function query({ req, user, body }) {
  const started = Date.now();
  const question = body.question;
  // Answer in the language of the question (like the Copilot), unless the app names one.
  const lang = body.language || (isArabic(question) ? 'ar' : 'en');
  const result = await answer(question, lang);
  const queryId = `q_${crypto.randomBytes(9).toString('hex')}`;
  const store = config.ai.storeTranscripts;
  await models.CopilotQuery.create({
    queryId,
    eventId: null,
    kind: KIND,
    userId: user ? user.id : null,
    language: lang,
    confidence: result.matched ? C.CONFIDENCE.GROUNDED : C.CONFIDENCE.UNSUPPORTED,
    sourceRefs: result.matched ? [{ source_type: result.source === 'faq' ? 'help_faq' : 'help_kb', source_id: result.topic, version: 1 }] : [],
    tools: [],
    modelVersion: 'deterministic-v1',
    latencyMs: Date.now() - started,
    fallbackReason: result.matched ? null : result.flagged ? 'injection' : 'no_source',
    handoff: !result.matched,
    flagged: Boolean(result.flagged),
    questionHash: sha256(question.toLowerCase().trim()),
    questionText: store ? question : null,
    answerText: store ? result.answer : null,
  });
  analytics.track(result.matched ? C.ANALYTICS.COPILOT_SUCCESS : C.ANALYTICS.COPILOT_FALLBACK, { req, userId: user ? user.id : null, metadata: { kind: KIND, topic: result.topic, reason: result.matched ? undefined : 'no_source' } });
  return {
    query_id: queryId,
    language: lang,
    matched: result.matched,
    topic: result.topic,
    answer: result.answer,
    steps: result.steps,
    notes: result.notes,
    actions: result.actions,
    topics: topics(lang),
    supportHandoff: { email: supportEmail() },
  };
}

module.exports = { topics, query, answer, supportEmail, KIND };
