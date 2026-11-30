import { http, httpList, sessionStore, source } from '@/lib/api';
import { analyticsMock, copilotMock, diagnosticsMock, faqMock, fallbackMock, matchMock, sourcesMock, weightsMock } from './mock';

const path = (eventId, tail) => `/admin/events/${eventId}/${tail}`;
const mockNoop = (v = { ok: true }) => () => Promise.resolve(v);

const tz = () => sessionStore.load()?.event?.timezone || 'Africa/Cairo';
const fmtDate = (iso, opts) => (iso ? new Intl.DateTimeFormat('en-GB', { timeZone: tz(), ...opts }).format(new Date(iso)) : '—');
const dateTime = (iso) => fmtDate(iso, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const day = (iso) => fmtDate(iso, { day: 'numeric', month: 'short' });
const secs = (ms) => (ms == null ? '—' : `${(ms / 1000).toFixed(1)} s`);

// ── Copilot status & guardrails ─────────────────────────────────────────────────────────────
const ENFORCED = copilotMock.enforced; // static guardrails (not configurable) — same list the backend enforces

async function copilot(id) {
  const [cfg, st] = await Promise.all([http(path(id, 'ai/config')), http(path(id, 'ai/status'))]);
  const b = cfg.budget;
  return {
    kpis: [
      { key: 'q', label: 'Questions today', value: String(st.questionsToday), hint: 'Arabic / English (AIC-001)', icon: 'help', tint: 'purple' },
      { key: 'g', label: 'Grounded answers', value: st.groundedPercent == null ? '—' : `${st.groundedPercent}%`, hint: 'cite a published source (§2.4)', icon: 'check', tint: 'lime' },
      { key: 'f', label: 'Fallbacks', value: String(st.fallbacksToday), hint: 'sent to Help page (DEC-M8-02)', icon: 'warn', tint: 'warning' },
      { key: 'l', label: 'Latency p95', value: secs(st.p95LatencyMs), hint: 'NFR-04', icon: 'clock', tint: 'teal' },
    ],
    enabled: cfg.copilotEnabled,
    answerOnly: cfg.answerOnly, personalContext: cfg.personalContextEnabled,
    provider: cfg.provider, modelVersion: cfg.modelVersion,
    budget: {
      cap: b.monthlyCapMinor / 100, used: b.usedMinor / 100, resets: day(b.resetsAt), exhausted: st.budgetExhausted,
      requested: b.requestedCapMinor == null ? null : b.requestedCapMinor / 100, usedPercent: b.usedPercent,
    },
    enforced: ENFORCED,
  };
}

// ── Knowledge sources ───────────────────────────────────────────────────────────────────────
const SOURCE_NAME = { agenda: 'Agenda & sessions', venue: 'Venue, rooms & maps', ticket_rules: 'Ticket & pass rules', faq: 'Event FAQ', info_pages: 'Practical info pages', news: 'Published news', exhibitors: 'Exhibitor descriptions' };
const USAGE = { search_citations: 'Search + citations', search_untrusted: 'Search · untrusted text', backend_api_only: 'Backend API only (AIC-004)' };
const FRESH = { live: 'Live (on publish)', daily: 'Re-check daily', weekly: 'Re-check weekly', manual: 'Manual re-index' };

const toSource = (s) => ({
  id: s.type, name: SOURCE_NAME[s.type] || s.type, type: s.usage === 'backend_api_only' ? 'API' : 'Text', use: USAGE[s.usage] || s.usage,
  items: s.itemCount, verified: s.locked ? 'Live' : dateTime(s.lastVerifiedAt), rule: s.locked ? 'Always live' : FRESH[s.freshnessRule] || s.freshnessRule,
  included: s.included, locked: s.locked,
});

// ── FAQ (backend module `directory`) ────────────────────────────────────────────────────────
const toFaq = (f) => ({
  id: f.id, q: f.question?.en || f.question?.ar || '(untitled)', qEn: f.question?.en || '', qAr: f.question?.ar || '', aEn: f.answer?.en || '', aAr: f.answer?.ar || '',
  lang: (f.languages || []).map((l) => l.toUpperCase()).join(' · ') || '—', status: f.status === 'published' ? 'Published' : 'Draft', verified: f.lastVerifiedAt ? day(f.lastVerifiedAt) : '—', version: f.version,
});
const faqBody = (f) => ({ question: { en: f.qEn.trim(), ar: f.qAr.trim() }, answer: { en: f.aEn.trim(), ar: f.aAr.trim() } });

// ── Fallback ────────────────────────────────────────────────────────────────────────────────
const ACTION = { help_page: 'Help page link', search_link: 'Static search link (§7.2)', app_search: 'Regular app search (UAT-24)', backend_rule: 'Backend rule wins and is flagged (§7.2)' };
const SITUATIONS = [
  ['noAnswer', 'No reliable answer', ['no_source', 'unsupported']], ['timeout', 'Provider timeout or error', ['timeout', 'provider_error']],
  ['budget', 'AI budget reached', ['budget']], ['policyConflict', 'Policy conflict', ['policy_conflict']],
];

async function fallback(id) {
  const d = await http(path(id, 'ai/fallbacks'));
  const served = (reasons) => d.counts.filter((c) => reasons.includes(c.reason)).reduce((a, c) => a + c.count, 0);
  return {
    situations: SITUATIONS.filter(([k]) => k !== 'noAnswer').map(([k, name, reasons]) => ({ id: k, situation: name, gets: ACTION[d.rules[k]] || d.rules[k], served: served(reasons) })),
    noAnswer: { gets: ACTION[d.rules.noAnswer] || d.rules.noAnswer, served: served(SITUATIONS[0][2]) },
    helpPageUrl: d.helpPageUrl,
    timeout: `${d.timeoutMs / 1000} s (NFR-04)`, rate: `${d.rateLimitPerHour} questions per hour, then app search`,
  };
}

// ── Diagnostics ─────────────────────────────────────────────────────────────────────────────
const CONF = { grounded: 'Grounded', partial: 'Partial', unsupported: 'Unsupported' };
const CONF_KEY = Object.fromEntries(Object.entries(CONF).map(([k, v]) => [v, k]));
const cite = (r) => (typeof r === 'string' ? r : `${r.source_type}_${String(r.source_id).slice(0, 6)} v${r.version}`);

async function diagnostics(id, { page = 1, pageSize = 20, confidence, language, fallback: fb, flagged } = {}) {
  const r = await httpList(path(id, 'ai/diagnostics'), { query: { page, pageSize, confidence: CONF_KEY[confidence], language: language?.toLowerCase(), fallback: fb, flagged } });
  return {
    total: r.meta?.total ?? r.items.length,
    rows: r.items.map((q) => ({
      id: q.queryId, time: dateTime(q.time), lang: String(q.language || '').toUpperCase() || '—', confidence: CONF[q.confidence] || q.confidence,
      sources: (q.sourcesCited || []).map(cite).join(', ') || '—', tools: (q.toolsUsed || []).join(', ') || '—', model: q.modelVersion || '—',
      latency: secs(q.latencyMs), rating: q.rating === 1 ? '👍' : q.rating === -1 ? '👎' : '—', fallback: q.fallbackReason || null,
    })),
  };
}

// ── Matchmaking (backend module `networking`) ───────────────────────────────────────────────
const FACTORS = [
  ['objectives', 'Compatible meeting objectives', 'Complementary goals'], ['roles', 'Role complementarity', 'Investor ↔ founder'],
  ['interests', 'Shared professional interests', 'Shared fintech interest'], ['sector', 'Sector relevance', 'Same sector'],
  ['stage', 'Stage / geographic relevance', 'Seed stage · MENA'], ['language', 'Preferred working language', 'Speaks Arabic'],
];
const policy = (id) => http(path(id, 'matching/policy'));

async function matchmaking(id) {
  const p = await policy(id);
  return {
    enabled: p.enabled, sparseFallback: p.sparseProfileFallback,
    roles: p.eligibility.map((e) => ({ id: e.passTypeId, role: e.passName?.en || e.passKey, discoverable: e.discoverable, request: e.canRequestMeetings ? 'Yes' : 'No', suggested: e.canBeSuggested, meetingEligible: e.meetingEligible })),
    enforced: p.guardrails,
  };
}

async function weights(id) {
  const p = await policy(id);
  const d = p.diversity || {};
  return {
    factors: FACTORS.map(([key, name, reason]) => ({ id: key, name, def: p.defaultWeights[key], value: p.weights[key], reason })),
    never: weightsMock.never,
    diversity: `No reason category fills more than ${Math.round((d.maxSameReasonShare ?? 0.6) * 100)}% of a list · new profiles get a ${d.recencyBoostHours ?? 24} h boost · at most ${d.maxIdenticalScore ?? 3} identical scores in the top ${d.window ?? 10}`,
  };
}

const REASON = { complementary_goals: 'Complementary goals', role_complementarity: 'Role complementarity', shared_interest: 'Shared interest', same_sector: 'Same sector', stage_geo: 'Stage / geography', language: 'Language' };
const num = (n) => new Intl.NumberFormat('en-US').format(n);

async function analytics(id) {
  const a = await http(path(id, 'matching/analytics'));
  return {
    kpis: [
      { key: 'o', label: 'Opted in to AI ranking', value: num(a.optedInToAiRanking), hint: `of ${num(a.networkingConsented)} networking-consented`, icon: 'users', tint: 'purple' },
      { key: 'v', label: 'Suggestion views', value: num(a.suggestionViews), hint: 'match_impression (§13.2)', icon: 'eye', tint: 'teal' },
      { key: 'r', label: 'Meeting requests', value: num(a.requests), hint: 'meeting_requested', icon: 'cal', tint: 'navy' },
      { key: 'a', label: 'Accepted', value: num(a.accepted), hint: 'request → accepted', icon: 'check', tint: 'lime' },
    ],
    reasons: a.reasonCategories.map((r) => ({ id: r.category, name: REASON[r.category] || r.category, shown: r.shown, requests: r.requests, accepted: r.accepted, pct: r.rate })),
  };
}

export const aiApi = {
  copilot: source({ mock: copilotMock, api: copilot }),
  sources: source({ mock: sourcesMock, api: async (id) => (await http(path(id, 'ai/knowledge-sources'))).map(toSource) }),
  fallback: source({ mock: fallbackMock, api: fallback }),
  diagnostics: source({ mock: () => ({ total: diagnosticsMock.length, rows: diagnosticsMock }), api: diagnostics }),
  matchmaking: source({ mock: matchMock, api: matchmaking }),
  weights: source({ mock: weightsMock, api: weights }),
  analytics: source({ mock: analyticsMock, api: analytics }),

  // mutations
  setCopilotEnabled: source({ mock: mockNoop(), api: (id, on) => http(path(id, 'ai/config'), { method: 'PATCH', body: { copilotEnabled: on } }) }),
  // GAP: the budget-request endpoint only takes the requested cap — the reason text typed in the dialog is not stored.
  requestBudget: source({ mock: mockNoop(), api: (id, capMajor) => http(path(id, 'ai/budget-request'), { method: 'POST', body: { requestedCapMinor: Math.round(capMajor * 100) } }) }),
  setSourceIncluded: source({ mock: mockNoop(), api: (id, type, included) => http(path(id, `ai/knowledge-sources/${type}`), { method: 'PATCH', body: { included } }) }),

  faqList: source({
    mock: () => faqMock.map((r) => ({ ...r, qEn: r.q, qAr: '', aEn: 'Answer text…', aAr: r.lang.includes('AR') ? 'نص الإجابة…' : '' })),
    api: async (id, { q, language, status } = {}) => (await httpList(path(id, 'faq'), { query: { q, language: language?.toLowerCase(), status, pageSize: 200 } })).items.map(toFaq),
  }),
  /** Create (row.id 'new') or update; publish=true also publishes. Returns the saved row. */
  faqSave: source({
    mock: (id, row) => Promise.resolve({ ...row, id: row.id === 'new' ? `f-${Date.now()}` : row.id }),
    api: async (id, row, publish) => {
      let saved = row.id === 'new'
        ? await http(path(id, 'faq'), { method: 'POST', body: faqBody(row) })
        : await http(path(id, `faq/${row.id}`), { method: 'PATCH', body: faqBody(row) });
      if (publish && saved.status !== 'published') saved = await http(path(id, `faq/${saved.id}/publish`), { method: 'POST' });
      return toFaq(saved);
    },
  }),

  saveEligibility: source({
    mock: mockNoop(),
    api: (id, { enabled, roles }) => http(path(id, 'matching/policy'), {
      method: 'PUT',
      body: { enabled, eligibility: roles.map((r) => ({ passTypeId: r.id, discoverable: r.discoverable, canRequestMeetings: r.request === 'Yes', canBeSuggested: r.discoverable && r.suggested })) },
    }),
  }),
  saveWeights: source({ mock: mockNoop(), api: (id, vals) => http(path(id, 'matching/policy'), { method: 'PUT', body: { weights: vals } }) }),
};
