'use strict';

/** Organizer side: matching policy (AIM-010), meeting resources (NW-009), analytics (AIM-012, NW-010, OP-009). */
const { Op } = require('sequelize');
const { models } = require('../../database');
const C = require('../../shared/constants');
const audit = require('../../shared/services/audit');
const { unprocessable, notFound, conflict } = require('../../shared/errors');
const { isUuid } = require('../../shared/middleware/guard');
const people = require('./people.service');

/** Read-only guardrails shown on screen AIM-01 ("Always enforced / Not configurable", SRS 7.3). */
const GUARDRAILS = [
  'Only attendees with current networking consent are discoverable (NW-001)',
  'Hidden, opted-out, blocked, inactive and ineligible people are excluded (AIM-003, NW-006)',
  'Professional-fit features only; no protected or sensitive attributes (AIM-005)',
  'Every suggestion shows at least one reason (AIM-006)',
  'Private phone/e-mail is never exposed unless the attendee shares it (AIM-011)',
];

async function readPolicy(event) {
  const [policy, passes] = await Promise.all([people.getPolicy(event.id), models.PassType.findAll({ where: { eventId: event.id }, order: [['sortOrder', 'ASC'], ['createdAt', 'ASC']] })]);
  const eligibility = passes.map((p) => {
    const row = policy.eligibility.find((r) => r.passTypeId === p.id);
    const flags = people.passFlags(policy, p);
    return {
      passTypeId: p.id,
      passKey: p.key,
      passName: p.name,
      meetingEligible: p.meetingEligible,
      discoverable: row ? row.discoverable : flags.discoverable,
      canRequestMeetings: row ? row.canRequestMeetings : p.meetingEligible,
      canBeSuggested: row ? row.canBeSuggested : flags.canBeSuggested,
    };
  });
  const total = Object.values(policy.weights).reduce((s, w) => s + w, 0);
  return { ...policy, eligibility, weightsTotal: total, defaultWeights: people.DEFAULT_WEIGHTS, guardrails: GUARDRAILS };
}

async function savePolicy(req, event, input) {
  if (input.weights) {
    const total = Object.values(input.weights).reduce((s, w) => s + w, 0);
    if (total !== 100) throw unprocessable(`Ranking weights must total exactly 100 (currently ${total})`, 'WEIGHTS_MUST_TOTAL_100', { total });
  }
  if (input.eligibility) {
    const ids = new Set((await models.PassType.findAll({ where: { eventId: event.id }, attributes: ['id'] })).map((p) => p.id));
    const unknown = input.eligibility.filter((r) => !ids.has(r.passTypeId));
    if (unknown.length) throw unprocessable('Eligibility rows must reference passes of this event', 'UNKNOWN_PASS_TYPE', { passTypeIds: unknown.map((r) => r.passTypeId) });
  }
  const before = await people.getPolicy(event.id);
  const patch = {
    ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
    ...(input.eligibility ? { eligibility: input.eligibility } : {}),
    ...(input.meetingTypes ? { meetingTypes: input.meetingTypes } : {}),
    ...(input.weights ? { weights: input.weights } : {}),
    ...(input.diversity ? { diversity: { ...before.diversity, ...input.diversity } } : {}),
    updatedBy: req.user.id,
  };
  const existing = await models.MatchingPolicy.findOne({ where: { eventId: event.id } });
  if (existing) await existing.update(patch);
  else await models.MatchingPolicy.create({ eventId: event.id, ...patch });
  // AIM-008: every score depends on the policy, so all cached recommendations of the event are flagged.
  await models.Recommendation.update({ stale: true }, { where: { eventId: event.id } });
  await audit.record(req, { action: 'matching.policy.updated', objectType: 'matching_policy', objectId: event.id, before, after: patch });
  return readPolicy(event);
}

// ── Resources ───────────────────────────────────────────────

async function findResource(eventId, id) {
  const row = isUuid(id) ? await models.MeetingResource.findOne({ where: { id, eventId } }) : null;
  if (!row) throw notFound('Meeting resource');
  return row;
}

const listResources = (eventId) => models.MeetingResource.findAll({ where: { eventId }, order: [['name', 'ASC']] });

async function createResource(req, event, input) {
  const row = await models.MeetingResource.create({ ...input, eventId: event.id });
  await audit.record(req, { action: 'meeting_resource.created', objectType: 'meeting_resource', objectId: row.id, objectLabel: row.name, after: row });
  return row;
}

async function updateResource(req, event, id, input) {
  const row = await findResource(event.id, id);
  const before = row.get({ plain: true });
  await row.update(input);
  await audit.record(req, { action: 'meeting_resource.updated', objectType: 'meeting_resource', objectId: row.id, objectLabel: row.name, before, after: row });
  return row;
}

async function deleteResource(req, event, id) {
  const row = await findResource(event.id, id);
  const inUse = await models.Meeting.count({ where: { eventId: event.id, resourceId: id, status: C.MEETING_STATUS.ACCEPTED, endsAt: { [Op.gt]: new Date() } } });
  if (inUse) throw conflict('Upcoming accepted meetings use this table/room; cancel them or deactivate the resource instead', 'RESOURCE_IN_USE');
  await row.destroy();
  await audit.record(req, { action: 'meeting_resource.deleted', objectType: 'meeting_resource', objectId: id, objectLabel: row.name });
}

// ── Analytics (aggregates only) ─────────────────────────────

const rate = (num, den) => (den ? Math.round((num / den) * 1000) / 10 : 0);

async function analyticsFor(event, { from, to }) {
  const range = { ...(from ? { [Op.gte]: from } : {}), ...(to ? { [Op.lte]: to } : {}) };
  const dated = (field) => (Object.getOwnPropertySymbols(range).length ? { [field]: range } : {});
  const [consents, meetings, impressions] = await Promise.all([
    models.ConsentRecord.findAll({ where: { eventId: event.id, isCurrent: true, granted: true, purpose: { [Op.in]: [C.CONSENT_PURPOSE.NETWORKING, C.CONSENT_PURPOSE.AI_MATCHMAKING] } }, attributes: ['userId', 'purpose'] }),
    models.Meeting.findAll({ where: { eventId: event.id, ...dated('createdAt') }, attributes: ['status', 'source', 'matchCategory', 'respondedAt'] }),
    models.AnalyticsEvent.findAll({ where: { eventId: event.id, name: C.ANALYTICS.MATCH_IMPRESSION, ...dated('occurredAt') }, attributes: ['metadata'] }),
  ]);
  const networking = new Set(consents.filter((c) => c.purpose === C.CONSENT_PURPOSE.NETWORKING).map((c) => c.userId));
  const optedInAi = consents.filter((c) => c.purpose === C.CONSENT_PURPOSE.AI_MATCHMAKING && networking.has(c.userId)).length;

  const S = C.MEETING_STATUS;
  const count = (list, ...st) => list.filter((m) => st.includes(m.status)).length;
  const answered = (m) => [S.ACCEPTED, S.COMPLETED, S.NO_SHOW].includes(m.status) || (m.status === S.CANCELLED && m.respondedAt);
  const accepted = meetings.filter(answered).length;

  const shown = {};
  let views = 0;
  for (const e of impressions) {
    views += e.metadata.count || 0;
    for (const [cat, n] of Object.entries(e.metadata.categories || {})) shown[cat] = (shown[cat] || 0) + n;
  }
  const reasonCategories = C.values(C.REASON_CATEGORY).map((category) => {
    const mine = meetings.filter((m) => m.matchCategory === category);
    const acc = mine.filter(answered).length;
    return { category, shown: shown[category] || 0, requests: mine.length, accepted: acc, rate: rate(acc, mine.length) };
  });

  return {
    optedInToAiRanking: optedInAi,
    networkingConsented: networking.size,
    suggestionViews: views,
    requests: meetings.length,
    accepted,
    declined: count(meetings, S.DECLINED),
    cancelled: count(meetings, S.CANCELLED),
    completed: count(meetings, S.COMPLETED),
    noShow: count(meetings, S.NO_SHOW),
    conversion: rate(accepted, meetings.length),
    reasonCategories,
  };
}

module.exports = { readPolicy, savePolicy, listResources, createResource, updateResource, deleteResource, analyticsFor };
