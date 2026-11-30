'use strict';

/**
 * Entitlement evaluation — the SINGLE implementation of "may this pass access that session / zone?"
 * (SRS TK-001..TK-003, TK-009). Agenda, check-in, Copilot, networking and the UI all call this so the
 * attendee app, the scanner and the Copilot always show the same deterministic answer (UAT-03).
 *
 * Rule resolution (most specific wins):
 *     session  >  session_group (session.accessGroup)  >  session_type  >  track  >  zone (room.zoneId)
 * If no rule matches, access is `prohibited`.
 *
 * Result of evaluating one session for one holder:
 *   { status: 'included' | 'booking_required' | 'waitlisted' | 'upgrade' | 'prohibited',
 *     reasonCode: string | null,          // e.g. PASS_NOT_ELIGIBLE (matches the SRS §9.4 example)
 *     upgradeMessage: {en,ar} | null,     // pass.upgradeMessage when status is `upgrade`
 *     passTypeId: string | null }         // the pass that produced the best access
 */
const { Op } = require('sequelize');
const { models } = require('../../database');
const { ACCESS, TICKET_STATUS, ENTITLEMENT_SUBJECT: SUBJECT } = require('../../shared/constants');

const RANK = { [ACCESS.INCLUDED]: 4, [ACCESS.BOOKING_REQUIRED]: 3, [ACCESS.WAITLISTED]: 2, [ACCESS.UPGRADE]: 1, [ACCESS.PROHIBITED]: 0 };

const REASON = Object.freeze({
  NO_TICKET: 'NO_TICKET',
  PASS_NOT_ELIGIBLE: 'PASS_NOT_ELIGIBLE',
  PASS_PROHIBITED: 'PASS_PROHIBITED',
  BOOKING_REQUIRED: 'BOOKING_REQUIRED',
  SESSION_FULL: 'SESSION_FULL',
  SESSION_CANCELLED: 'SESSION_CANCELLED',
});

/** Ticket statuses that confer access to content. */
const ACTIVE_TICKET_STATUSES = [TICKET_STATUS.ACTIVE, TICKET_STATUS.CHECKED_IN];

/** All rules of an event grouped by passTypeId (load once per request, evaluate many sessions). */
async function loadRules(eventId) {
  const rows = await models.EntitlementRule.findAll({ where: { eventId } });
  const byPass = new Map();
  for (const r of rows) {
    if (!byPass.has(r.passTypeId)) byPass.set(r.passTypeId, []);
    byPass.get(r.passTypeId).push(r);
  }
  return byPass;
}

/** Pass types (with upgrade messages) keyed by id. */
async function loadPassTypes(eventId) {
  const rows = await models.PassType.findAll({ where: { eventId } });
  return new Map(rows.map((p) => [p.id, p]));
}

/** Pass types the user currently holds for the event (active or checked-in tickets only). */
async function holderPassTypeIds(userId, eventId) {
  if (!userId) return [];
  const tickets = await models.Ticket.findAll({ where: { eventId, holderUserId: userId, status: { [Op.in]: ACTIVE_TICKET_STATUSES } }, attributes: ['passTypeId'] });
  return [...new Set(tickets.map((t) => t.passTypeId))];
}

/** The most specific rule of one pass that applies to a session. `room` may be omitted (zone rule is then skipped). */
function matchRule(rules, session, room) {
  const find = (type, test) => rules.find((r) => r.subjectType === type && test(r));
  return (
    find(SUBJECT.SESSION, (r) => r.subjectId === session.id) ||
    (session.accessGroup && find(SUBJECT.SESSION_GROUP, (r) => r.subjectKey === session.accessGroup)) ||
    (session.sessionTypeId && find(SUBJECT.SESSION_TYPE, (r) => r.subjectId === session.sessionTypeId)) ||
    (session.trackId && find(SUBJECT.TRACK, (r) => r.subjectId === session.trackId)) ||
    (room && room.zoneId && find(SUBJECT.ZONE, (r) => r.subjectId === room.zoneId)) ||
    null
  );
}

/**
 * Evaluate a session for a holder with `passTypeIds` (empty = no ticket).
 * @param {{rulesByPass: Map, passTypes: Map}} ctx  result of loadRules / loadPassTypes
 */
function evaluateSession({ rulesByPass, passTypes }, passTypeIds, session, room) {
  if (session.status === 'cancelled') return { status: ACCESS.PROHIBITED, reasonCode: REASON.SESSION_CANCELLED, upgradeMessage: null, passTypeId: null };
  if (!passTypeIds || passTypeIds.length === 0) return { status: ACCESS.UPGRADE, reasonCode: REASON.NO_TICKET, upgradeMessage: null, passTypeId: null };

  let best = null;
  for (const passTypeId of passTypeIds) {
    const rule = matchRule(rulesByPass.get(passTypeId) || [], session, room);
    const access = rule ? rule.access : ACCESS.PROHIBITED;
    if (!best || RANK[access] > RANK[best.access]) best = { access, passTypeId };
  }

  let status = best.access;
  let reasonCode = null;
  const pass = passTypes.get(best.passTypeId);

  if (status === ACCESS.INCLUDED && session.bookingRule === 'booking_required') {
    status = ACCESS.BOOKING_REQUIRED;
    reasonCode = REASON.BOOKING_REQUIRED;
  }
  if ((status === ACCESS.INCLUDED || status === ACCESS.BOOKING_REQUIRED) && session.capacity !== null && session.capacity !== undefined && session.bookedCount >= session.capacity && session.bookingRule !== 'first_come') {
    status = ACCESS.WAITLISTED;
    reasonCode = REASON.SESSION_FULL;
  }
  if (status === ACCESS.UPGRADE) reasonCode = REASON.PASS_NOT_ELIGIBLE;
  if (status === ACCESS.PROHIBITED) reasonCode = REASON.PASS_PROHIBITED;

  return { status, reasonCode, upgradeMessage: status === ACCESS.UPGRADE && pass ? pass.upgradeMessage : null, passTypeId: best.passTypeId };
}

/** Convenience: load context + evaluate a list of sessions for a user. Returns Map(sessionId -> access). */
async function evaluateForUser({ eventId, userId, sessions, rooms }) {
  const [rulesByPass, passTypes, passTypeIds] = await Promise.all([loadRules(eventId), loadPassTypes(eventId), holderPassTypeIds(userId, eventId)]);
  const roomById = rooms instanceof Map ? rooms : new Map((rooms || []).map((r) => [r.id, r]));
  const out = new Map();
  for (const s of sessions) out.set(s.id, evaluateSession({ rulesByPass, passTypes }, passTypeIds, s, roomById.get(s.roomId)));
  return out;
}

/**
 * Zone check for scanners (CK-002 `wrong_zone`): may a ticket of `passTypeId` enter `zoneId`?
 * No rule for the zone = not allowed. `booking_required` still allows entering the zone itself.
 */
async function canEnterZone(eventId, passTypeId, zoneId) {
  if (!zoneId) return true; // device has no zone restriction
  const rule = await models.EntitlementRule.findOne({ where: { eventId, passTypeId, subjectType: SUBJECT.ZONE, subjectId: zoneId } });
  return Boolean(rule) && [ACCESS.INCLUDED, ACCESS.BOOKING_REQUIRED].includes(rule.access);
}

/** Whether the pass includes a benefit key such as 'meetings' or 'workshop_booking'. */
async function hasBenefit(eventId, passTypeIds, key) {
  if (!passTypeIds.length) return false;
  const n = await models.EntitlementRule.count({ where: { eventId, passTypeId: { [Op.in]: passTypeIds }, subjectType: SUBJECT.BENEFIT, subjectKey: key, access: { [Op.in]: [ACCESS.INCLUDED, ACCESS.BOOKING_REQUIRED] } } });
  return n > 0;
}

module.exports = { REASON, ACTIVE_TICKET_STATUSES, loadRules, loadPassTypes, holderPassTypeIds, matchRule, evaluateSession, evaluateForUser, canEnterZone, hasBenefit };
