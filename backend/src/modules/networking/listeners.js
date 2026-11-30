'use strict';

/**
 * Keeps cached recommendations honest (AIM-008, UAT-09, UAT-10). Reads also re-check eligibility live,
 * so these handlers are the fast path that removes / flags rows as soon as the cause happens.
 */
const { Op } = require('sequelize');
const { models } = require('../../database');
const C = require('../../shared/constants');

const eventIdOf = (p) => (p.event && p.event.id) || p.eventId || null;
const involving = (userId) => ({ [Op.or]: [{ userId }, { candidateUserId: userId }] });
const stale = (where) => models.Recommendation.update({ stale: true }, { where });

async function onConsentChanged(p) {
  const eventId = eventIdOf(p);
  if (!eventId || ![C.CONSENT_PURPOSE.NETWORKING, C.CONSENT_PURPOSE.AI_MATCHMAKING].includes(p.purpose)) return;
  if (!p.granted) {
    // Withdrawal: gone from everyone's cards AND the person's own cache immediately.
    const where = p.purpose === C.CONSENT_PURPOSE.NETWORKING ? involving(p.userId) : { userId: p.userId };
    await models.Recommendation.destroy({ where: { eventId, ...where } });
    if (p.purpose === C.CONSENT_PURPOSE.AI_MATCHMAKING) await models.Recommendation.destroy({ where: { eventId, candidateUserId: p.userId } });
    return;
  }
  await stale({ eventId });
}

async function onProfileChanged(p) {
  const eventId = eventIdOf(p);
  if (!eventId) return;
  await stale(p.created ? { eventId } : { eventId, ...involving(p.userId) });
}

async function onBlockChanged(p) {
  const pair = [p.userId, p.otherUserId].filter(Boolean);
  if (p.blocked) {
    await models.Recommendation.destroy({ where: { userId: { [Op.in]: pair }, candidateUserId: { [Op.in]: pair } } });
    return;
  }
  await stale({ userId: { [Op.in]: pair } });
}

async function onMeetingUpdated(p) {
  const m = p.meeting;
  if (!m) return;
  const pair = { eventId: m.eventId, userId: m.requesterId, candidateUserId: m.recipientId };
  const open = [C.MEETING_STATUS.REQUESTED, C.MEETING_STATUS.ACCEPTED].includes(m.status);
  const status = open ? C.RECOMMENDATION_STATUS.REQUESTED : C.RECOMMENDATION_STATUS.SHOWN;
  // A dismissed card stays dismissed; everything else mirrors whether a request is open.
  await models.Recommendation.update({ status, stale: true }, { where: { ...pair, status: { [Op.ne]: C.RECOMMENDATION_STATUS.DISMISSED } } });
  await stale({ eventId: m.eventId, userId: m.recipientId });
}

function register(bus) {
  bus.on('consent.changed', onConsentChanged);
  bus.on('profile.changed', onProfileChanged);
  bus.on('block.changed', onBlockChanged);
  bus.on('meeting.updated', onMeetingUpdated);
}

module.exports = { register };
