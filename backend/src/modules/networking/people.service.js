'use strict';

/**
 * Eligibility core shared by discovery, matching and meetings (NW-001, NW-006, NW-007, AIM-003, AIM-004).
 * ONE place decides who is visible / suggestable / meetable so the three features can never disagree.
 */
const { Op } = require('sequelize');
const { models } = require('../../database');
const C = require('../../shared/constants');

const DEFAULT_WEIGHTS = Object.freeze({ objectives: 25, roles: 25, interests: 20, sector: 15, stage: 10, language: 5 });
const DEFAULT_DIVERSITY = Object.freeze({ maxSameReasonShare: 0.6, recencyBoostHours: 24, maxIdenticalScore: 3, window: 10 });
const ACTIVE_TICKETS = [C.TICKET_STATUS.ACTIVE, C.TICKET_STATUS.CHECKED_IN];

/** Policy of an event with defaults applied (not persisted until an organizer saves it). */
async function getPolicy(eventId) {
  const row = await models.MatchingPolicy.findOne({ where: { eventId } });
  return {
    enabled: row ? row.enabled : true,
    sparseProfileFallback: true, // always on (AIM-009)
    eligibility: row ? row.eligibility : [],
    meetingTypes: row ? row.meetingTypes : [],
    weights: { ...DEFAULT_WEIGHTS, ...(row ? row.weights : {}) },
    diversity: { ...DEFAULT_DIVERSITY, ...(row ? row.diversity : {}) },
  };
}

/** Pass rights: without an explicit row everything is discoverable and the pass flag decides meetings (NW-007). */
function passFlags(policy, passType) {
  const row = policy.eligibility.find((r) => r.passTypeId === passType.id);
  if (!row) return { discoverable: true, canBeSuggested: true, canRequest: Boolean(passType.meetingEligible) };
  return {
    discoverable: Boolean(row.discoverable),
    canBeSuggested: Boolean(row.canBeSuggested),
    canRequest: Boolean(row.canRequestMeetings) && Boolean(passType.meetingEligible),
  };
}

const mergeFlags = (a, b) => ({
  discoverable: a.discoverable || b.discoverable,
  canBeSuggested: a.canBeSuggested || b.canBeSuggested,
  canRequest: a.canRequest || b.canRequest,
});

/**
 * Everyone holding an active ticket in the event, with current consents and pass rights.
 * Map<userId, { userId, user, profile, flags, networking, aiMatching }>. Filtering happens in the predicates below.
 */
async function loadPool(eventId, policy, { userIds } = {}) {
  const tickets = await models.Ticket.findAll({
    where: { eventId, status: { [Op.in]: ACTIVE_TICKETS }, holderUserId: userIds ? { [Op.in]: userIds } : { [Op.ne]: null } },
    include: [{ model: models.PassType, as: 'passType' }],
  });
  const ids = [...new Set(tickets.map((t) => t.holderUserId))];
  if (!ids.length) return new Map();
  const [users, profiles, consents] = await Promise.all([
    models.User.findAll({ where: { id: { [Op.in]: ids }, status: C.USER_STATUS.ACTIVE } }),
    models.ProfessionalProfile.findAll({ where: { eventId, userId: { [Op.in]: ids } } }),
    models.ConsentRecord.findAll({ where: { eventId, userId: { [Op.in]: ids }, isCurrent: true, granted: true, purpose: { [Op.in]: [C.CONSENT_PURPOSE.NETWORKING, C.CONSENT_PURPOSE.AI_MATCHMAKING] } } }),
  ]);
  const profileBy = new Map(profiles.map((p) => [p.userId, p]));
  const consented = (userId, purpose) => consents.some((c) => c.userId === userId && c.purpose === purpose);
  const pool = new Map();
  for (const u of users) {
    const own = tickets.filter((t) => t.holderUserId === u.id && t.passType);
    if (!own.length) continue;
    const flags = own.map((t) => passFlags(policy, t.passType)).reduce(mergeFlags);
    pool.set(u.id, {
      userId: u.id,
      user: u,
      profile: profileBy.get(u.id) || null,
      flags,
      networking: consented(u.id, C.CONSENT_PURPOSE.NETWORKING),
      aiMatching: consented(u.id, C.CONSENT_PURPOSE.AI_MATCHMAKING),
    });
  }
  return pool;
}

/** Ids the user blocked or who blocked the user — blocks are bidirectional and apply across events (NW-006). */
async function blockedWith(userId) {
  const rows = await models.BlockRelation.findAll({ where: { [Op.or]: [{ blockerId: userId }, { blockedId: userId }] } });
  return new Set(rows.map((r) => (r.blockerId === userId ? r.blockedId : r.blockerId)));
}

const isBlocked = async (a, b) => (await blockedWith(a)).has(b);

const isVisible = (p) => !p.profile || p.profile.visibility === C.PROFILE_VISIBILITY.VISIBLE;

/** May `viewer` see `candidate` in manual search? (NW-001) */
const canDiscover = (viewer, candidate, blocked) =>
  candidate.userId !== viewer.userId && candidate.networking && isVisible(candidate) && candidate.flags.discoverable && !blocked.has(candidate.userId);

/** Hard filter applied BEFORE any scoring (AIM-003): discoverable AND opted into AI ranking AND suggestable. */
const canSuggest = (viewer, candidate, blocked) => canDiscover(viewer, candidate, blocked) && candidate.aiMatching && candidate.flags.canBeSuggested;

/** Both sides hold a pass that may request/receive meetings and have consented to networking. */
const canMeet = (a, b) => Boolean(a && b && a.networking && b.networking && a.flags.canRequest && b.flags.canRequest);

/** Public view of a person — private contact fields only when the owner shared them (AIM-011). */
function publicPerson(p, { full = true } = {}) {
  const prof = p.profile;
  const share = (prof && prof.sharedContact) || {};
  const contact = {};
  if (share.email === true && p.user.email) contact.email = p.user.email;
  if (share.phone === true && p.user.phone) contact.phone = p.user.phone;
  const base = {
    userId: p.userId,
    displayName: (prof && prof.displayName) || p.user.fullName,
    company: prof ? prof.company : null,
    jobTitle: prof ? prof.jobTitle : null,
    photoUrl: (prof && prof.photoUrl) || p.user.avatarUrl || null,
    sectors: prof ? prof.sectors : [],
  };
  if (!full) return base;
  return {
    ...base,
    networkingRole: prof ? prof.networkingRole : null,
    interests: prof ? prof.interests : [],
    languages: prof ? prof.languages : [],
    stage: prof ? prof.stage : null,
    geography: prof ? prof.geography : null,
    bio: prof ? prof.bio : null,
    ...(Object.keys(contact).length ? { contact } : {}),
  };
}

module.exports = { DEFAULT_WEIGHTS, DEFAULT_DIVERSITY, getPolicy, passFlags, loadPool, blockedWith, isBlocked, isVisible, canDiscover, canSuggest, canMeet, publicPerson };
