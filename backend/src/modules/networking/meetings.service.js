'use strict';

/**
 * Meetings (NW-003..NW-005, NW-008, NW-009, UAT-11). Acceptance is the critical section: overlaps for BOTH users and the
 * reserved table/room are re-checked inside one transaction guarded by advisory locks so concurrent accepts serialize.
 */
const { Op } = require('sequelize');
const { models, sequelize } = require('../../database');
const C = require('../../shared/constants');
const bus = require('../../shared/bus');
const analytics = require('../../shared/services/analytics');
const { forbidden, notFound, conflict, unprocessable } = require('../../shared/errors');
const people = require('./people.service');

const ACTIVE = [C.MEETING_STATUS.REQUESTED, C.MEETING_STATUS.ACCEPTED];
const REMINDER_MINUTES = 15;

const overlapWhere = (startsAt, endsAt) => ({ startsAt: { [Op.lt]: endsAt }, endsAt: { [Op.gt]: startsAt } });

/** Local calendar date + minutes-of-day in the event time zone (resource working hours are event-local). */
function localParts(date, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(date)
      .map((p) => [p.type, p.value]),
  );
  return { ymd: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}
const toMinutes = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const dayNumber = (event, date) => Math.round((Date.parse(localParts(date, event.timezone).ymd) - Date.parse(localParts(event.startsAt, event.timezone).ymd)) / 86_400_000) + 1;

function fitsWorkingHours(event, resource, startsAt, endsAt) {
  if (!resource.workingHours.length) return true;
  const s = localParts(startsAt, event.timezone);
  const e = localParts(endsAt, event.timezone);
  if (s.ymd !== e.ymd) return false;
  const day = dayNumber(event, startsAt);
  return resource.workingHours.some((w) => (w.day === undefined || w.day === day) && s.minutes >= toMinutes(w.from) && e.minutes <= toMinutes(w.to));
}

async function loadResource(eventId, resourceId, transaction) {
  const resource = await models.MeetingResource.findOne({ where: { id: resourceId, eventId, active: true }, transaction });
  if (!resource) throw unprocessable('Meeting table/room not found or inactive', 'RESOURCE_NOT_FOUND');
  return resource;
}

async function names(userIds, eventId) {
  const [users, profiles] = await Promise.all([
    models.User.findAll({ where: { id: { [Op.in]: userIds } }, attributes: ['id', 'fullName'] }),
    models.ProfessionalProfile.findAll({ where: { eventId, userId: { [Op.in]: userIds } } }),
  ]);
  const prof = new Map(profiles.map((p) => [p.userId, p]));
  return new Map(users.map((u) => [u.id, { id: u.id, name: (prof.get(u.id) && prof.get(u.id).displayName) || u.fullName, company: prof.get(u.id) ? prof.get(u.id).company : null, jobTitle: prof.get(u.id) ? prof.get(u.id).jobTitle : null }]));
}

/** Never includes e-mail/phone, whatever the meeting state (AIM-011). */
async function serializeMany(meetings, viewerId) {
  if (!meetings.length) return [];
  const [who, resources] = await Promise.all([
    names([...new Set(meetings.flatMap((m) => [m.requesterId, m.recipientId]))], meetings[0].eventId),
    models.MeetingResource.findAll({ where: { id: { [Op.in]: meetings.map((m) => m.resourceId).filter(Boolean) } } }),
  ]);
  const res = new Map(resources.map((r) => [r.id, r]));
  return meetings.map((m) => {
    const mine = viewerId === m.requesterId;
    return {
      id: m.id,
      eventId: m.eventId,
      status: m.status,
      meetingType: m.meetingType,
      startsAt: m.startsAt,
      endsAt: m.endsAt,
      reminderAt: new Date(m.startsAt.getTime() - REMINDER_MINUTES * 60_000),
      reminderSentAt: m.reminderSentAt,
      message: m.message,
      source: m.source,
      role: mine ? 'requester' : 'recipient',
      requester: who.get(m.requesterId),
      recipient: who.get(m.recipientId),
      counterpart: who.get(mine ? m.recipientId : m.requesterId),
      resource: m.resourceId && res.get(m.resourceId) ? { id: m.resourceId, name: res.get(m.resourceId).name, kind: res.get(m.resourceId).kind } : null,
      locationText: m.locationText,
      linkUrl: m.linkUrl,
      respondedAt: m.respondedAt,
      cancelledBy: m.cancelledBy,
      createdAt: m.createdAt,
    };
  });
}
const serialize = async (m, viewerId) => (await serializeMany([m], viewerId))[0];

function emit(event, meeting, actorId) {
  bus.emit('meeting.updated', { event, meeting: meeting.get({ plain: true }), status: meeting.status, actorId });
}

// ── Request ─────────────────────────────────────────────────

async function assertCanRequest(event, requester, recipientId, input) {
  const policy = await people.getPolicy(event.id);
  const [pool, blocked] = await Promise.all([people.loadPool(event.id, policy, { userIds: [requester.id, recipientId] }), people.blockedWith(requester.id)]);
  const me = pool.get(requester.id);
  const them = pool.get(recipientId);
  if (!me || !me.networking) throw forbidden('Turn on networking consent to request meetings', 'NETWORKING_CONSENT_REQUIRED');
  if (!them || !them.networking || blocked.has(recipientId)) throw forbidden('This person is not available for meetings', 'RECIPIENT_UNAVAILABLE');
  if (!people.canMeet(me, them)) throw forbidden('One of the passes is not eligible for meetings', 'PASS_NOT_ELIGIBLE');
  if (policy.meetingTypes.length && !policy.meetingTypes.some((t) => t.key === input.meetingType)) throw unprocessable('Unknown meeting type', 'MEETING_TYPE_INVALID');
}

async function assertSlot(event, recipientId, { startsAt, endsAt }) {
  if (!(endsAt > startsAt)) throw unprocessable('The meeting must end after it starts', 'INVALID_TIME_RANGE');
  if (startsAt < event.startsAt || endsAt > event.endsAt) throw unprocessable('The meeting must be inside the event', 'SLOT_OUTSIDE_EVENT');
  const slots = await models.AvailabilitySlot.findAll({ where: { eventId: event.id, userId: recipientId } });
  // Recipients who published no availability are open for the whole event; otherwise the slot must fit one of theirs.
  if (slots.length && !slots.some((s) => s.startsAt <= startsAt && s.endsAt >= endsAt)) throw unprocessable('The recipient is not available at that time', 'OUTSIDE_AVAILABILITY');
}

async function requestMeeting(event, requester, input) {
  if (input.recipientId === requester.id) throw unprocessable('You cannot request a meeting with yourself', 'SELF_MEETING');
  await assertCanRequest(event, requester, input.recipientId, input);
  await assertSlot(event, input.recipientId, input);
  if (input.resourceId) await loadResource(event.id, input.resourceId);

  const meeting = await sequelize.transaction(async (transaction) => {
    // Serialize concurrent requests of one requester so the overlap check cannot be raced.
    await sequelize.query('SELECT pg_advisory_xact_lock(hashtext(:k))', { replacements: { k: `user:${requester.id}` }, transaction });
    const clash = await models.Meeting.findOne({
      where: { eventId: event.id, status: C.MEETING_STATUS.ACCEPTED, ...overlapWhere(input.startsAt, input.endsAt), [Op.or]: [{ requesterId: requester.id }, { recipientId: requester.id }] },
      transaction,
    });
    if (clash) throw conflict('You already have a meeting at that time', 'MEETING_OVERLAP');
    const open = await models.Meeting.findOne({
      where: {
        eventId: event.id,
        status: C.MEETING_STATUS.REQUESTED,
        ...overlapWhere(input.startsAt, input.endsAt),
        [Op.or]: [{ requesterId: requester.id, recipientId: input.recipientId }, { requesterId: input.recipientId, recipientId: requester.id }],
      },
      transaction,
    });
    if (open) throw conflict('A request between you and this person already exists for that time', 'MEETING_DUPLICATE');
    const rec = await models.Recommendation.findOne({ where: { eventId: event.id, userId: requester.id, candidateUserId: input.recipientId }, transaction });
    return models.Meeting.create(
      {
        eventId: event.id,
        requesterId: requester.id,
        recipientId: input.recipientId,
        status: C.MEETING_STATUS.REQUESTED,
        meetingType: input.meetingType,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        resourceId: input.resourceId || null,
        message: input.message || null,
        source: input.source || 'manual',
        matchCategory: input.source === 'ai_match' && rec && rec.reasons[0] ? rec.reasons[0].category : null,
      },
      { transaction },
    );
  });
  analytics.track(C.ANALYTICS.MEETING_REQUESTED, { eventId: event.id, userId: requester.id, channel: 'mobile', metadata: { source: meeting.source, matchCategory: meeting.matchCategory } });
  emit(event, meeting, requester.id);
  return serialize(meeting, requester.id);
}

// ── State changes ───────────────────────────────────────────

/** Locks keyed on sorted user ids + resource id; every concurrent accept touching either user or the table queues here. */
async function lockForAccept(meeting, resourceId, transaction) {
  const keys = [`user:${meeting.requesterId}`, `user:${meeting.recipientId}`, ...(resourceId ? [`resource:${resourceId}`] : [])].sort();
  for (const k of keys) await sequelize.query('SELECT pg_advisory_xact_lock(hashtext(:k))', { replacements: { k }, transaction });
}

async function assertAcceptable(event, meeting, resourceId, transaction) {
  const userClash = await models.Meeting.findOne({
    where: {
      eventId: meeting.eventId,
      id: { [Op.ne]: meeting.id },
      status: C.MEETING_STATUS.ACCEPTED,
      ...overlapWhere(meeting.startsAt, meeting.endsAt),
      [Op.or]: [{ requesterId: { [Op.in]: [meeting.requesterId, meeting.recipientId] } }, { recipientId: { [Op.in]: [meeting.requesterId, meeting.recipientId] } }],
    },
    transaction,
  });
  if (userClash) throw conflict('One of the participants is already booked at that time', 'MEETING_OVERLAP');
  if (!resourceId) return;
  const resource = await loadResource(meeting.eventId, resourceId, transaction);
  if (!fitsWorkingHours(event, resource, meeting.startsAt, meeting.endsAt)) throw conflict('The table/room is closed at that time', 'RESOURCE_CLOSED');
  // capacity counts seats; a meeting takes two, so a resource hosts floor(capacity / 2) concurrent meetings (min 1).
  const concurrent = await models.Meeting.count({
    where: { eventId: meeting.eventId, id: { [Op.ne]: meeting.id }, resourceId, status: C.MEETING_STATUS.ACCEPTED, ...overlapWhere(meeting.startsAt, meeting.endsAt) },
    transaction,
  });
  if (concurrent >= Math.max(1, Math.floor(resource.capacity / 2))) throw conflict('That table/room is already reserved at that time', 'RESOURCE_BUSY');
}

const TARGET = { accept: 'accepted', decline: 'declined', cancel: 'cancelled', complete: 'completed', no_show: 'no_show' };

async function transition(userId, meetingId, { action, resourceId }) {
  const first = await models.Meeting.findOne({ where: { id: meetingId, [Op.or]: [{ requesterId: userId }, { recipientId: userId }] } });
  if (!first) throw notFound('Meeting');
  const event = await models.Event.findByPk(first.eventId);
  const finalResource = action === 'accept' ? (resourceId === undefined ? first.resourceId : resourceId) : null;

  const meeting = await sequelize.transaction(async (transaction) => {
    if (action === 'accept') await lockForAccept(first, finalResource, transaction);
    const m = await models.Meeting.findByPk(first.id, { transaction, lock: transaction.LOCK.UPDATE });
    if ((action === 'accept' || action === 'decline') && m.recipientId !== userId) throw forbidden('Only the invited person can respond to a request', 'NOT_RECIPIENT');
    const to = TARGET[action];
    if (!C.canTransition(C.MEETING_TRANSITIONS, m.status, to)) throw conflict(`A ${m.status} meeting cannot be ${to}`, 'INVALID_TRANSITION');
    const patch = { status: to };
    if (action === 'accept') {
      await assertAcceptable(event, m, finalResource, transaction);
      const resource = finalResource ? await loadResource(m.eventId, finalResource, transaction) : null;
      Object.assign(patch, { resourceId: finalResource, locationText: resource ? resource.name : m.locationText, respondedAt: new Date() });
    }
    if (action === 'decline') patch.respondedAt = new Date();
    if (action === 'cancel') patch.cancelledBy = userId;
    return m.update(patch, { transaction });
  });

  const name = { accept: C.ANALYTICS.MEETING_ACCEPTED, complete: C.ANALYTICS.MEETING_COMPLETED }[action];
  if (name) analytics.track(name, { eventId: meeting.eventId, userId, channel: 'mobile', metadata: { source: meeting.source, matchCategory: meeting.matchCategory } });
  emit(event, meeting, userId);
  return serialize(meeting, userId);
}

// ── Reads & feedback ────────────────────────────────────────

async function listMine(eventId, userId, { status, page = 1, pageSize = 20 }) {
  const statuses = status ? status.split(',').map((s) => s.trim()).filter((s) => C.values(C.MEETING_STATUS).includes(s)) : [];
  const where = { eventId, [Op.or]: [{ requesterId: userId }, { recipientId: userId }], ...(statuses.length ? { status: { [Op.in]: statuses } } : {}) };
  const { rows, count } = await models.Meeting.findAndCountAll({ where, order: [['startsAt', 'ASC'], ['id', 'ASC']], limit: pageSize, offset: (page - 1) * pageSize });
  return { rows: await serializeMany(rows, userId), total: count };
}

async function getMine(meetingId, userId) {
  const m = await models.Meeting.findOne({ where: { id: meetingId, [Op.or]: [{ requesterId: userId }, { recipientId: userId }] } });
  if (!m) throw notFound('Meeting');
  return serialize(m, userId);
}

async function addFeedback(meetingId, userId, input) {
  const m = await models.Meeting.findOne({ where: { id: meetingId, [Op.or]: [{ requesterId: userId }, { recipientId: userId }] } });
  if (!m) throw notFound('Meeting');
  if (![C.MEETING_STATUS.COMPLETED, C.MEETING_STATUS.NO_SHOW].includes(m.status)) throw conflict('Feedback is possible after the meeting took place', 'MEETING_NOT_FINISHED');
  const existing = await models.MeetingFeedback.findOne({ where: { meetingId: m.id, userId } });
  const values = { rating: input.rating ?? null, attended: input.attended ?? true, note: input.note || null };
  const row = existing ? await existing.update(values) : await models.MeetingFeedback.create({ ...values, meetingId: m.id, userId });
  return { meetingId: m.id, rating: row.rating, attended: row.attended, note: row.note };
}

module.exports = { requestMeeting, transition, listMine, getMine, addFeedback, fitsWorkingHours };
