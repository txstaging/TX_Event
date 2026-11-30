'use strict';

/**
 * AI matchmaking (AIM-001..AIM-009, AIM-018). Deterministic and explainable — no model, no sensitive attributes (AIM-005).
 * Pipeline: hard eligibility filter -> weighted 0-100 score -> reasons -> diversity rule -> persisted Recommendation rows.
 */
const { Op } = require('sequelize');
const { models, sequelize } = require('../../database');
const C = require('../../shared/constants');
const analytics = require('../../shared/services/analytics');
const { pick } = require('../../shared/i18n');
const { forbidden, notFound } = require('../../shared/errors');
const people = require('./people.service');
const profileService = require('./profile.service');

/** Cached scores older than this are recomputed even if nothing flagged them stale (new attendees appear). */
const CACHE_TTL_MS = 10 * 60 * 1000;

const COMPLEMENTARY_ROLES = {
  founder: ['investor', 'mentor', 'buyer'],
  investor: ['founder'],
  mentor: ['founder'],
  buyer: ['supplier', 'founder'],
  supplier: ['buyer'],
};
const COMPLEMENTARY_GOALS = {
  raise_funding: ['invest', 'find_startups', 'find_founders'],
  find_investors: ['invest', 'find_startups'],
  invest: ['raise_funding', 'find_investors'],
  find_startups: ['raise_funding'],
  hire: ['find_jobs'],
  find_jobs: ['hire'],
  find_customers: ['find_suppliers', 'sell'],
  find_suppliers: ['find_customers', 'sell'],
  find_mentors: ['mentor'],
  mentor: ['find_mentors'],
};

const norm = (list) => [...new Set((list || []).map((s) => String(s).trim().toLowerCase()).filter(Boolean))];
const shared = (a, b) => a.filter((x) => b.includes(x));
const share = (n, a, b) => (a.length && b.length ? Math.min(1, n / Math.min(a.length, b.length)) : 0);
const equal = (a, b) => Boolean(a && b && String(a).trim().toLowerCase() === String(b).trim().toLowerCase());

const LABELS = {
  complementary_goals: () => ({ en: 'Complementary goals', ar: 'أهداف متكاملة' }),
  role_complementarity: (x) => ({ en: `Complementary roles: ${x}`, ar: `أدوار متكاملة: ${x}` }),
  shared_interest: (x) => ({ en: `Shared interest: ${x}`, ar: `اهتمام مشترك: ${x}` }),
  same_sector: (x) => ({ en: `Same sector: ${x}`, ar: `نفس القطاع: ${x}` }),
  stage_geo: (x) => ({ en: `Similar stage or region: ${x}`, ar: `مرحلة أو منطقة متقاربة: ${x}` }),
  language: (x) => ({ en: `Speaks ${x}`, ar: `يتحدث ${x}` }),
};

/** Each factor returns { fraction 0..1, detail }; fraction 0 means "no evidence" and produces no reason. */
const FACTORS = {
  objectives(a, b) {
    const mine = norm(a.goals);
    const theirs = norm(b.goals);
    const hits = mine.filter((g) => theirs.includes(g) || (COMPLEMENTARY_GOALS[g] || []).some((c) => theirs.includes(c)));
    return { fraction: share(hits.length, mine, theirs), detail: hits.join(', ') };
  },
  roles(a, b) {
    const ok = a.networkingRole && b.networkingRole && (COMPLEMENTARY_ROLES[a.networkingRole] || []).includes(b.networkingRole);
    return { fraction: ok ? 1 : 0, detail: `${a.networkingRole} / ${b.networkingRole}` };
  },
  interests(a, b) {
    const mine = norm(a.interests);
    const theirs = norm(b.interests);
    const both = shared(mine, theirs);
    return { fraction: share(both.length, mine, theirs), detail: both.join(', ') };
  },
  sector(a, b) {
    const mine = norm(a.sectors);
    const theirs = norm(b.sectors);
    const both = shared(mine, theirs);
    return { fraction: share(both.length, mine, theirs), detail: both.join(', ') };
  },
  stage(a, b) {
    const stage = equal(a.stage, b.stage);
    const geo = equal(a.geography, b.geography);
    return { fraction: (stage ? 0.5 : 0) + (geo ? 0.5 : 0), detail: [stage && b.stage, geo && b.geography].filter(Boolean).join(' · ') };
  },
  language(a, b) {
    const both = shared(norm(a.languages), norm(b.languages));
    return { fraction: both.length ? 1 : 0, detail: both.join(', ') };
  },
};
const CATEGORY = {
  objectives: C.REASON_CATEGORY.COMPLEMENTARY_GOALS,
  roles: C.REASON_CATEGORY.ROLE_COMPLEMENTARITY,
  interests: C.REASON_CATEGORY.SHARED_INTEREST,
  sector: C.REASON_CATEGORY.SAME_SECTOR,
  stage: C.REASON_CATEGORY.STAGE_GEO,
  language: C.REASON_CATEGORY.LANGUAGE,
};

const EMPTY = { sectors: [], goals: [], interests: [], languages: [] };
const attrs = (p) => (p.profile ? p.profile.get({ plain: true }) : EMPTY);

/** Score one pair. Reasons are only ever emitted for evidence that exists (UAT-18: no fabricated similarities). */
function scorePair(viewer, candidate, weights) {
  const a = attrs(viewer);
  const b = attrs(candidate);
  const total = Object.values(weights).reduce((s, w) => s + w, 0) || 1;
  let raw = 0;
  const reasons = [];
  for (const [key, factor] of Object.entries(FACTORS)) {
    const { fraction, detail } = factor(a, b);
    if (fraction <= 0 || !weights[key]) continue;
    const points = fraction * weights[key];
    raw += points;
    reasons.push({ category: CATEGORY[key], label: LABELS[CATEGORY[key]](detail), points });
  }
  reasons.sort((x, y) => y.points - x.points || x.category.localeCompare(y.category));
  return { score: Math.min(100, Math.round((raw / total) * 100)), reasons: reasons.map(({ category, label }) => ({ category, label })) };
}

/** Candidates that survive the deterministic eligibility filter (AIM-003) and have >=1 reason (AIM-006). */
function rank(viewer, pool, blocked, weights) {
  const out = [];
  for (const candidate of pool.values()) {
    if (!people.canSuggest(viewer, candidate, blocked)) continue;
    const { score, reasons } = scorePair(viewer, candidate, weights);
    if (reasons.length) out.push({ candidateUserId: candidate.userId, score, reasons });
  }
  return out;
}

/** Persist scores for one viewer; dismissed/requested state survives a recompute (AIM-008). */
async function recompute(event, viewer, pool, blocked, policy) {
  const fresh = rank(viewer, pool, blocked, policy.weights);
  await sequelize.transaction(async (transaction) => {
    await sequelize.query('SELECT pg_advisory_xact_lock(hashtext(:k))', { replacements: { k: `rec:${event.id}:${viewer.userId}` }, transaction });
    const existing = await models.Recommendation.findAll({ where: { eventId: event.id, userId: viewer.userId }, transaction });
    const byCandidate = new Map(existing.map((r) => [r.candidateUserId, r]));
    const keep = new Set(fresh.map((f) => f.candidateUserId));
    const gone = existing.filter((r) => !keep.has(r.candidateUserId)).map((r) => r.id);
    if (gone.length) await models.Recommendation.destroy({ where: { id: { [Op.in]: gone } }, transaction });
    const now = new Date();
    const fields = (f) => ({ score: f.score, reasons: f.reasons, computedAt: now, stale: false });
    await Promise.all(fresh.filter((f) => byCandidate.has(f.candidateUserId)).map((f) => byCandidate.get(f.candidateUserId).update(fields(f), { transaction })));
    await models.Recommendation.bulkCreate(
      fresh.filter((f) => !byCandidate.has(f.candidateUserId)).map((f) => ({ ...fields(f), eventId: event.id, userId: viewer.userId, candidateUserId: f.candidateUserId, status: C.RECOMMENDATION_STATUS.SHOWN })),
      { transaction },
    );
  });
}

const needsRecompute = (rows) => rows.length === 0 || rows.some((r) => r.stale) || Date.now() - Math.min(...rows.map((r) => r.computedAt.getTime())) > CACHE_TTL_MS;

/**
 * Diversity (SRS 7.3): within the top window no more than `maxIdenticalScore` identical scores and no more than
 * `maxSameReasonShare` of items sharing a primary reason category; displaced items follow the window, never vanish.
 */
function diversify(items, diversity) {
  const size = Math.max(1, diversity.window);
  const maxPerCategory = Math.max(1, Math.ceil(diversity.maxSameReasonShare * size));
  const byScore = new Map();
  const byCategory = new Map();
  const head = [];
  const tail = [];
  for (const item of items) {
    const category = item.reasons[0].category;
    const sameScore = byScore.get(item.score) || 0;
    const sameCategory = byCategory.get(category) || 0;
    if (head.length < size && sameScore < diversity.maxIdenticalScore && sameCategory < maxPerCategory) {
      head.push(item);
      byScore.set(item.score, sameScore + 1);
      byCategory.set(category, sameCategory + 1);
    } else tail.push(item);
  }
  return [...head, ...tail];
}

/** Stable order: score, then recently updated profile (within the boost window), then id (determinism). */
function ordered(rows, pool, diversity) {
  const boostMs = diversity.recencyBoostHours * 3_600_000;
  const recency = (r) => {
    const prof = pool.get(r.candidateUserId).profile;
    return prof && Date.now() - prof.updatedAt.getTime() <= boostMs ? prof.updatedAt.getTime() : 0;
  };
  return [...rows].sort((a, b) => b.score - a.score || recency(b) - recency(a) || a.candidateUserId.localeCompare(b.candidateUserId));
}

function card(viewer, candidate, extra = {}) {
  const person = people.publicPerson(candidate, { full: false });
  return {
    match_user_id: candidate.userId,
    score: null,
    reasons: [],
    can_request_meeting: people.canMeet(viewer, candidate),
    display: { name: person.displayName, company: person.company, job_title: person.jobTitle, photo_url: person.photoUrl, sectors: person.sectors },
    ...extra,
  };
}

/** Non-personalized interest/sector browsing (AIM-009): alphabetical, no scores, no invented reasons. */
function browse(viewer, pool, blocked, { sector, interest, limit }) {
  const has = (list, wanted) => !wanted || norm(list).includes(wanted.trim().toLowerCase());
  return [...pool.values()]
    .filter((c) => people.canDiscover(viewer, c, blocked) && has(c.profile && c.profile.sectors, sector) && has(c.profile && c.profile.interests, interest))
    .sort((a, b) => people.publicPerson(a, { full: false }).displayName.localeCompare(people.publicPerson(b, { full: false }).displayName) || a.userId.localeCompare(b.userId))
    .slice(0, limit)
    .map((c) => card(viewer, c));
}

function assertEligible(viewer, { needAi }) {
  if (!viewer) throw forbidden('You need an active ticket to use networking', 'NOT_ELIGIBLE');
  if (!viewer.networking) throw forbidden('Turn on networking consent to see matches', 'NETWORKING_CONSENT_REQUIRED');
  if (!viewer.flags.canBeSuggested && needAi) throw forbidden('Your pass is not eligible for AI suggestions', 'PASS_NOT_ELIGIBLE');
  if (needAi && !viewer.aiMatching) throw forbidden('Turn on AI matchmaking consent to receive personalized matches', 'AI_MATCHING_CONSENT_REQUIRED');
}

function trackImpressions(event, userId, cards) {
  const categories = {};
  for (const c of cards) for (const r of c.reason_categories.slice(0, 1)) categories[r] = (categories[r] || 0) + 1;
  analytics.track(C.ANALYTICS.MATCH_IMPRESSION, { eventId: event.id, userId, channel: 'mobile', metadata: { count: cards.length, categories } });
}

async function listMatches(event, user, { lang, mode, sector, interest, limit = 20 }) {
  const policy = await people.getPolicy(event.id);
  const [pool, blocked] = await Promise.all([people.loadPool(event.id, policy), people.blockedWith(user.id)]);
  const viewer = pool.get(user.id);
  const browseOnly = mode === 'browse' || !policy.enabled;
  assertEligible(viewer, { needAi: !browseOnly });
  const sparse = profileService.completeness(attrs(viewer)).sparse;
  if (browseOnly) return { cards: browse(viewer, pool, blocked, { sector, interest, limit }), meta: { mode: 'browse', sparse, aiEnabled: policy.enabled } };

  let rows = await models.Recommendation.findAll({ where: { eventId: event.id, userId: user.id } });
  if (needsRecompute(rows)) {
    await recompute(event, viewer, pool, blocked, policy);
    rows = await models.Recommendation.findAll({ where: { eventId: event.id, userId: user.id } });
  }
  // Live re-check so a consent withdrawal / block is honoured even before the cache flag lands (UAT-09, UAT-10).
  const live = rows.filter((r) => r.status !== C.RECOMMENDATION_STATUS.DISMISSED && pool.has(r.candidateUserId) && people.canSuggest(viewer, pool.get(r.candidateUserId), blocked));
  const items = diversify(ordered(live, pool, policy.diversity), policy.diversity).slice(0, limit);
  const cards = items.map((r) =>
    card(viewer, pool.get(r.candidateUserId), {
      score: r.score,
      reasons: r.reasons.map((x) => pick(x.label, lang, event.defaultLanguage).text),
      reason_categories: r.reasons.map((x) => x.category),
      can_request_meeting: r.status !== C.RECOMMENDATION_STATUS.REQUESTED && people.canMeet(viewer, pool.get(r.candidateUserId)),
    }),
  );
  if (!cards.length) {
    // Sparse data: fall back to browsing, never to invented similarities (AIM-009, UAT-18).
    return { cards: browse(viewer, pool, blocked, { sector, interest, limit }), meta: { mode: 'browse', sparse, aiEnabled: true, fallback: true } };
  }
  trackImpressions(event, user.id, cards);
  return { cards, meta: { mode: 'ranked', sparse, aiEnabled: true } };
}

async function findRecommendation(event, user, candidateId) {
  const row = await models.Recommendation.findOne({ where: { eventId: event.id, userId: user.id, candidateUserId: candidateId } });
  if (!row) throw notFound('Match');
  return row;
}

/** Dismiss / hide a card (AIM-007). Survives recomputation. */
async function dismiss(event, user, candidateId) {
  const row = await findRecommendation(event, user, candidateId);
  await row.update({ status: C.RECOMMENDATION_STATUS.DISMISSED });
  analytics.track(C.ANALYTICS.MATCH_HIDDEN, { eventId: event.id, userId: user.id, channel: 'mobile', metadata: { category: row.reasons[0] ? row.reasons[0].category : null } });
}

async function click(event, user, candidateId) {
  const row = await findRecommendation(event, user, candidateId);
  analytics.track(C.ANALYTICS.MATCH_CLICK, { eventId: event.id, userId: user.id, channel: 'mobile', metadata: { category: row.reasons[0] ? row.reasons[0].category : null } });
}

module.exports = { listMatches, dismiss, click, scorePair, diversify, rank };
