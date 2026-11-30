'use strict';

/**
 * Sessions (admin): CRUD with overlap validation, publish/cancel lifecycle, rule-change audit, list, grid, preview.
 * SRS AG-001, AG-004, AG-006, UAT-04.
 */
const { Op } = require('sequelize');
const { sequelize, models } = require('../../database');
const bus = require('../../shared/bus');
const audit = require('../../shared/services/audit');
const access = require('../commerce/access.service');
const { notFound, conflict, unprocessable, validation } = require('../../shared/errors');
const { isUuid } = require('../../shared/middleware/guard');
const C = require('../../shared/constants');
const { findOverlaps, likePattern, localDate, eventDays } = require('./schedule');
const booking = require('./booking.service');

const { Session, SessionSpeaker, SavedSession, SessionBooking, SessionType, Speaker, Track, Room, ContentRevision, AuditEvent } = models;

const NIL = '00000000-0000-0000-0000-000000000000';

// ── helpers ─────────────────────────────────────────────────
const emitContent = (event, entityId, action) => bus.emit('content.changed', { event, entityType: 'session', entityId, action });
const emitSession = (event, session, changeType) => bus.emit('session.changed', { event, session, changeType });
const titleOf = (s) => s.title.en || s.title.ar;

async function snapshot(req, session, action, transaction) {
  await ContentRevision.create({ eventId: session.eventId, entityType: 'session', entityId: session.id, version: session.version, action, snapshot: session.toJSON(), editedBy: req.user.id }, { transaction });
}

async function load(event, id, opts = {}) {
  if (!isUuid(id)) throw notFound('Session');
  const include = opts.include === undefined ? [{ model: SessionSpeaker, as: 'speakerLinks' }] : opts.include;
  const session = await Session.findOne({ where: { id, eventId: event.id }, ...opts, include });
  if (!session) throw notFound('Session');
  return session;
}

/** SessionSpeaker rows grouped by session id. */
async function speakerMap(sessionIds) {
  const links = sessionIds.length ? await SessionSpeaker.findAll({ where: { sessionId: { [Op.in]: sessionIds } }, order: [['sortOrder', 'ASC']] }) : [];
  const map = new Map();
  for (const l of links) map.set(l.sessionId, [...(map.get(l.sessionId) || []), l]);
  return map;
}

/** Check that every referenced record belongs to the event and the time window is sane (AG-005). */
async function assertReferences(event, data, { transaction } = {}) {
  const checks = [[data.trackId, Track, 'Track'], [data.roomId, Room, 'Room'], [data.sessionTypeId, SessionType, 'Session type']];
  for (const [id, model, label] of checks) {
    if (id && !(await model.count({ where: { id, eventId: event.id }, transaction }))) throw unprocessable(`${label} does not belong to this event`, 'REFERENCE_MISMATCH', [{ field: label }]);
  }
  if (data.speakers && data.speakers.length) {
    const ids = [...new Set(data.speakers.map((s) => s.speakerId))];
    const found = await Speaker.findAll({ where: { id: { [Op.in]: ids }, eventId: event.id }, transaction });
    if (found.length !== ids.length) throw unprocessable('A speaker does not belong to this event', 'REFERENCE_MISMATCH');
    const draft = found.filter((s) => s.status !== C.CONTENT_STATUS.PUBLISHED);
    if (draft.length) throw unprocessable('Only published speakers can be attached to a session', 'SPEAKER_NOT_PUBLISHED', draft.map((s) => ({ speakerId: s.id })));
  }
  if (new Date(data.endsAt) <= new Date(data.startsAt)) throw validation([{ field: 'endsAt', code: 'invalid', message: 'End must be after start' }]);
  if (new Date(data.startsAt) < new Date(event.startsAt) || new Date(data.endsAt) > new Date(event.endsAt)) {
    throw unprocessable('The session must fall within the event dates', 'OUTSIDE_EVENT_DATES');
  }
}

/** ROOM_OVERLAP / SPEAKER_OVERLAP errors for a prospective schedule (UAT-04). */
async function validateSchedule(event, target, transaction) {
  const others = await Session.findAll({
    where: { eventId: event.id, status: { [Op.ne]: C.SESSION_STATUS.CANCELLED }, id: { [Op.ne]: target.id || NIL }, startsAt: { [Op.lt]: target.endsAt }, endsAt: { [Op.gt]: target.startsAt } },
    transaction,
  });
  const spk = await speakerMap(others.map((o) => o.id));
  return findOverlaps(target, others.map((o) => ({ id: o.id, roomId: o.roomId, title: o.title, startsAt: o.startsAt, endsAt: o.endsAt })), (id) => (spk.get(id) || []).map((l) => l.speakerId));
}

const targetOf = (session, speakerIds) => ({ id: session.id, roomId: session.roomId, startsAt: session.startsAt, endsAt: session.endsAt, speakerIds });

async function replaceSpeakers(session, speakers, transaction) {
  await SessionSpeaker.destroy({ where: { sessionId: session.id }, transaction });
  const unique = [...new Map(speakers.map((s) => [s.speakerId, s])).values()];
  await SessionSpeaker.bulkCreate(unique.map((s, i) => ({ sessionId: session.id, speakerId: s.speakerId, role: s.role, sortOrder: i })), { transaction });
}

const RULE_FIELDS = ['bookingRule', 'capacity'];

/** AG-006: booking-rule / capacity changes are audited as before → after. */
async function auditRuleChange(req, session, before, transaction) {
  const changed = RULE_FIELDS.filter((f) => before[f] !== session[f]);
  if (!changed.length) return;
  await audit.record(req, {
    action: 'session.rule_changed', objectType: 'session', objectId: session.id, objectLabel: titleOf(session),
    before: Object.fromEntries(changed.map((f) => [f, before[f]])), after: Object.fromEntries(changed.map((f) => [f, session[f]])), transaction,
  });
}

// ── serialization ───────────────────────────────────────────
async function serialize(session, extra = {}) {
  const links = session.speakerLinks || (await SessionSpeaker.findAll({ where: { sessionId: session.id } }));
  const speakers = await Speaker.findAll({ where: { id: { [Op.in]: links.map((l) => l.speakerId) } }, attributes: ['id', 'fullName', 'status'] });
  const byId = new Map(speakers.map((s) => [s.id, s]));
  const { speakerLinks, ...plain } = session.toJSON();
  return {
    ...plain,
    speakers: [...links].sort((a, b) => a.sortOrder - b.sortOrder).map((l) => ({ speakerId: l.speakerId, role: l.role, fullName: byId.get(l.speakerId)?.fullName || null, status: byId.get(l.speakerId)?.status || null })),
    ...extra,
  };
}

// ── CRUD ────────────────────────────────────────────────────
async function defaultRule(event, sessionTypeId) {
  const type = sessionTypeId ? await SessionType.findOne({ where: { id: sessionTypeId, eventId: event.id } }) : null;
  return type ? type.defaultBookingRule : C.BOOKING_RULE.FIRST_COME;
}

async function create(req, event, body) {
  const data = { ...body, bookingRule: body.bookingRule || (await defaultRule(event, body.sessionTypeId)) };
  await assertReferences(event, data);
  const speakers = data.speakers || [];
  const { session, errors } = await sequelize.transaction(async (transaction) => {
    const row = await Session.create({ ...data, speakers: undefined, eventId: event.id, createdBy: req.user.id, updatedBy: req.user.id }, { transaction });
    await replaceSpeakers(row, speakers, transaction);
    await snapshot(req, row, 'created', transaction);
    await audit.record(req, { action: 'session.created', objectType: 'session', objectId: row.id, objectLabel: titleOf(row), after: row, transaction });
    return { session: row, errors: await validateSchedule(event, targetOf(row, speakers.map((s) => s.speakerId)), transaction) };
  });
  emitContent(event, session.id, 'created');
  return serialize(await load(event, session.id), { validation: { errors } });
}

async function update(req, event, id, body) {
  const result = await sequelize.transaction(async (transaction) => {
    const session = await load(event, id, { transaction, lock: transaction.LOCK.UPDATE, include: [] });
    if (session.status === C.SESSION_STATUS.CANCELLED) throw conflict('A cancelled session cannot be edited', 'SESSION_CANCELLED');
    const before = session.toJSON();
    const merged = { ...before, ...body };
    await assertReferences(event, merged, { transaction });
    if (body.capacity !== undefined && body.capacity !== null && body.capacity < session.bookedCount) {
      throw unprocessable(`${session.bookedCount} seats are already booked`, 'CAPACITY_BELOW_BOOKED');
    }
    const speakerIds = body.speakers ? body.speakers.map((s) => s.speakerId) : (await SessionSpeaker.findAll({ where: { sessionId: id }, transaction })).map((l) => l.speakerId);
    const errors = await validateSchedule(event, targetOf(merged, speakerIds), transaction);
    const wasPublished = session.status === C.SESSION_STATUS.PUBLISHED;
    if (wasPublished && errors.length) throw unprocessable('Fix the overlaps before changing a published session', 'SESSION_VALIDATION_FAILED', { errors });

    await session.update({ ...body, speakers: undefined, updatedBy: req.user.id, version: session.version + 1 }, { transaction });
    if (body.speakers) await replaceSpeakers(session, body.speakers, transaction);
    await booking.promoteWaitlist(session, transaction);
    await snapshot(req, session, 'updated', transaction);
    await auditRuleChange(req, session, before, transaction);
    await audit.record(req, { action: 'session.updated', objectType: 'session', objectId: session.id, objectLabel: titleOf(session), before, after: session, transaction });
    const moved = ['startsAt', 'endsAt', 'roomId'].some((f) => String(before[f]) !== String(session[f]));
    return { session, errors, wasPublished, moved };
  });
  emitContent(event, id, 'updated');
  if (result.wasPublished) emitSession(event, result.session, result.moved ? 'moved' : 'updated');
  return serialize(await load(event, id), { validation: { errors: result.errors } });
}

async function publish(req, event, id) {
  const { session, changed } = await sequelize.transaction(async (transaction) => {
    const row = await load(event, id, { transaction, lock: transaction.LOCK.UPDATE, include: [] });
    if (row.status === C.SESSION_STATUS.CANCELLED) throw conflict('A cancelled session cannot be published', 'SESSION_CANCELLED');
    if (row.status === C.SESSION_STATUS.PUBLISHED) return { session: row, changed: false };
    const speakerIds = (await SessionSpeaker.findAll({ where: { sessionId: id }, transaction })).map((l) => l.speakerId);
    const errors = await validateSchedule(event, targetOf(row, speakerIds), transaction);
    if (errors.length) throw unprocessable('Resolve the schedule conflicts before publishing', 'SESSION_VALIDATION_FAILED', { errors });
    await row.update({ status: C.SESSION_STATUS.PUBLISHED, publishedAt: new Date(), publishedBy: req.user.id, updatedBy: req.user.id, version: row.version + 1 }, { transaction });
    await snapshot(req, row, 'published', transaction);
    await audit.record(req, { action: 'session.published', objectType: 'session', objectId: id, objectLabel: titleOf(row), transaction });
    return { session: row, changed: true };
  });
  if (changed) {
    emitContent(event, id, 'published');
    emitSession(event, session, 'published');
  }
  return serialize(await load(event, id), { validation: { errors: [] } });
}

async function unpublish(req, event, id) {
  const session = await sequelize.transaction(async (transaction) => {
    const row = await load(event, id, { transaction, lock: transaction.LOCK.UPDATE, include: [] });
    if (row.status !== C.SESSION_STATUS.PUBLISHED) throw conflict('Only published sessions can be unpublished', 'SESSION_NOT_PUBLISHED');
    await row.update({ status: C.SESSION_STATUS.DRAFT, updatedBy: req.user.id, version: row.version + 1 }, { transaction });
    await snapshot(req, row, 'unpublished', transaction);
    await audit.record(req, { action: 'session.unpublished', objectType: 'session', objectId: id, objectLabel: titleOf(row), transaction });
    return row;
  });
  emitContent(event, id, 'unpublished');
  emitSession(event, session, 'updated');
  return serialize(await load(event, id));
}

/** Cancel: bookings are cancelled, savers keep the (cancelled) entry so My Agenda can show it. */
async function cancel(req, event, id, reason) {
  const { session, wasPublished } = await sequelize.transaction(async (transaction) => {
    const row = await load(event, id, { transaction, lock: transaction.LOCK.UPDATE, include: [] });
    if (row.status === C.SESSION_STATUS.CANCELLED) throw conflict('Session is already cancelled', 'SESSION_CANCELLED');
    const published = row.status === C.SESSION_STATUS.PUBLISHED;
    await SessionBooking.update({ status: 'cancelled', waitlistPosition: null }, { where: { sessionId: id, status: { [Op.in]: ['confirmed', 'waitlisted'] } }, transaction });
    await row.update({ status: C.SESSION_STATUS.CANCELLED, cancelledAt: new Date(), cancelReason: reason, bookedCount: 0, updatedBy: req.user.id, version: row.version + 1 }, { transaction });
    await snapshot(req, row, 'cancelled', transaction);
    await audit.record(req, { action: 'session.cancelled', objectType: 'session', objectId: id, objectLabel: titleOf(row), reason, transaction });
    return { session: row, wasPublished: published };
  });
  emitContent(event, id, 'updated');
  if (wasPublished) emitSession(event, session, 'cancelled');
  return serialize(await load(event, id));
}

async function remove(req, event, id) {
  const session = await load(event, id, { include: [] });
  const savers = await SavedSession.count({ where: { sessionId: id } });
  const advice = `${savers} attendee(s) saved this session — cancel it instead of deleting`;
  if (session.status === C.SESSION_STATUS.PUBLISHED) {
    throw conflict(savers ? advice : 'Unpublish or cancel a published session instead of deleting it', 'SESSION_PUBLISHED', { savedBy: savers });
  }
  if (savers) throw conflict(advice, 'SESSION_HAS_SAVERS', { savedBy: savers });
  await sequelize.transaction(async (transaction) => {
    await SessionSpeaker.destroy({ where: { sessionId: id }, transaction });
    await SessionBooking.destroy({ where: { sessionId: id }, transaction });
    await session.destroy({ transaction });
    await audit.record(req, { action: 'session.deleted', objectType: 'session', objectId: id, objectLabel: titleOf(session), before: session, transaction });
  });
  emitContent(event, id, 'deleted');
}

async function get(event, id) {
  const session = await load(event, id);
  const errors = session.status === C.SESSION_STATUS.CANCELLED ? [] : await validateSchedule(event, targetOf(session, session.speakerLinks.map((l) => l.speakerId)));
  const savedBy = await SavedSession.count({ where: { sessionId: id } });
  return serialize(session, { validation: { errors }, savedBy });
}

// ── rule changes (AG-006) ───────────────────────────────────
const FIELD_LABEL = { capacity: 'Capacity', bookingRule: 'Booking rule' };
const show = (v) => (v === null || v === undefined ? 'unlimited' : v);

async function ruleChanges(event, id) {
  await load(event, id, { include: [] });
  const rows = await AuditEvent.findAll({ where: { eventId: event.id, objectType: 'session', objectId: id, action: 'session.rule_changed' }, order: [['createdAt', 'DESC']], limit: 100 });
  return rows.map((r) => {
    const changes = Object.keys(r.after || {}).map((field) => ({ field, from: (r.before || {})[field] ?? null, to: r.after[field] }));
    return { id: r.id, at: r.createdAt, actor: r.actorLabel, actorId: r.actorId, changes, summary: changes.map((c) => `${FIELD_LABEL[c.field] || c.field} ${show(c.from)} → ${show(c.to)}`).join(', ') };
  });
}

// ── list / grid / reference / preview ───────────────────────
async function accessResolver(event, rooms) {
  const [rulesByPass, passTypes] = await Promise.all([access.loadRules(event.id), access.loadPassTypes(event.id)]);
  const ctx = { rulesByPass, passTypes };
  return (session) => [...passTypes.values()]
    .map((p) => ({ p, a: access.evaluateSession(ctx, [p.id], session, rooms.get(session.roomId)) }))
    .filter(({ a }) => [C.ACCESS.INCLUDED, C.ACCESS.BOOKING_REQUIRED].includes(a.status))
    .map(({ p, a }) => ({ passTypeId: p.id, key: p.key, name: p.name, status: a.status }));
}

const roomMap = async (eventId) => new Map((await Room.findAll({ where: { eventId } })).map((r) => [r.id, r]));

async function matchingSessionIds(event, q) {
  const speakers = await Speaker.findAll({ where: { eventId: event.id, [Op.and]: [sequelize.where(sequelize.cast(sequelize.col('full_name'), 'text'), { [Op.iLike]: likePattern(q) })] }, attributes: ['id'] });
  if (!speakers.length) return [];
  const links = await SessionSpeaker.findAll({ where: { speakerId: { [Op.in]: speakers.map((s) => s.id) } }, attributes: ['sessionId'] });
  return links.map((l) => l.sessionId);
}

async function typeFilter(event, type) {
  if (isUuid(type)) return type;
  const row = await SessionType.findOne({ where: { eventId: event.id, key: type } });
  return row ? row.id : NIL;
}

async function list(event, query, pg) {
  const where = { eventId: event.id };
  if (query.trackId) where.trackId = query.trackId;
  if (query.roomId) where.roomId = query.roomId;
  if (query.status) where.status = query.status;
  if (query.access) where.accessGroup = query.access;
  if (query.type) where.sessionTypeId = await typeFilter(event, query.type);
  if (query.q) {
    const ids = await matchingSessionIds(event, query.q);
    where[Op.and] = [{ [Op.or]: [sequelize.where(sequelize.cast(sequelize.col('Session.title'), 'text'), { [Op.iLike]: likePattern(query.q) }), { id: { [Op.in]: ids } }] }];
  }
  const dir = query.dir.toUpperCase();
  const order = query.sort === 'title' ? [[sequelize.literal('"Session"."title"->>\'en\''), dir]] : [[query.sort, dir], ['startsAt', 'ASC']];
  // the date filter is in the event's timezone, so it is applied (and paged) in memory
  const paging = query.date ? {} : { limit: pg.limit, offset: pg.offset };
  let { rows, count } = await Session.findAndCountAll({ where, order, ...paging, include: [{ model: SessionSpeaker, as: 'speakerLinks' }], distinct: true });
  if (query.date) {
    rows = rows.filter((s) => localDate(s.startsAt, event.timezone) === query.date);
    count = rows.length;
    rows = rows.slice(pg.offset, pg.offset + pg.limit);
  }

  const [rooms, tracks, types] = await Promise.all([roomMap(event.id), Track.findAll({ where: { eventId: event.id } }), SessionType.findAll({ where: { eventId: event.id } })]);
  const trackBy = new Map(tracks.map((t) => [t.id, t]));
  const typeBy = new Map(types.map((t) => [t.id, t]));
  const speakers = await Speaker.findAll({ where: { id: { [Op.in]: rows.flatMap((r) => r.speakerLinks.map((l) => l.speakerId)) } }, attributes: ['id', 'fullName'] });
  const speakerBy = new Map(speakers.map((s) => [s.id, s]));
  const passesOf = await accessResolver(event, rooms);

  const data = rows.map((s) => ({
    id: s.id, title: s.title, startsAt: s.startsAt, endsAt: s.endsAt, status: s.status,
    room: rooms.get(s.roomId) ? { id: s.roomId, name: rooms.get(s.roomId).name } : null,
    track: trackBy.get(s.trackId) ? { id: s.trackId, name: trackBy.get(s.trackId).name, color: trackBy.get(s.trackId).color } : null,
    type: typeBy.get(s.sessionTypeId) ? { id: s.sessionTypeId, key: typeBy.get(s.sessionTypeId).key, name: typeBy.get(s.sessionTypeId).name } : null,
    speakers: [...s.speakerLinks].sort((a, b) => a.sortOrder - b.sortOrder).map((l) => ({ id: l.speakerId, fullName: speakerBy.get(l.speakerId)?.fullName || null, role: l.role })),
    capacity: s.capacity, bookedCount: s.bookedCount, bookingRule: s.bookingRule, accessGroup: s.accessGroup,
    access: { passes: passesOf(s) },
  }));
  return { data, count };
}

function gridItem(s, typeBy, flags) {
  const type = typeBy.get(s.sessionTypeId);
  return {
    id: s.id, title: s.title, startsAt: s.startsAt, endsAt: s.endsAt, status: s.status, trackId: s.trackId, roomId: s.roomId,
    type: type ? { id: type.id, key: type.key, name: type.name, color: type.color } : null,
    capacity: s.capacity, bookedCount: s.bookedCount, overlaps: flags,
  };
}

async function grid(event, query) {
  const days = eventDays(event);
  const date = query.date || days[0];
  const [all, rooms, trackCount, types] = await Promise.all([
    Session.findAll({ where: { eventId: event.id }, include: [{ model: SessionSpeaker, as: 'speakerLinks' }], order: [['startsAt', 'ASC']] }),
    Room.findAll({ where: { eventId: event.id }, order: [['sortOrder', 'ASC'], ['createdAt', 'ASC']] }),
    Track.count({ where: { eventId: event.id } }),
    SessionType.findAll({ where: { eventId: event.id } }),
  ]);
  const typeBy = new Map(types.map((t) => [t.id, t]));
  const typeId = query.type ? await typeFilter(event, query.type) : null;
  const live = all.filter((s) => s.status !== C.SESSION_STATUS.CANCELLED);
  const day = live.filter((s) => localDate(s.startsAt, event.timezone) === date);
  const speakersOf = (id) => (day.find((o) => o.id === id)?.speakerLinks || []).map((l) => l.speakerId);

  // overlaps are computed on the whole day before display filters so a clash with a hidden session still flags
  const flagsOf = (s) => {
    const errs = findOverlaps(targetOf(s, s.speakerLinks.map((l) => l.speakerId)), day, speakersOf);
    return { room: errs.some((e) => e.code === 'ROOM_OVERLAP'), speaker: errs.some((e) => e.code === 'SPEAKER_OVERLAP'), with: [...new Set(errs.map((e) => e.sessionId))] };
  };
  const cancelled = all.filter((s) => s.status === C.SESSION_STATUS.CANCELLED && localDate(s.startsAt, event.timezone) === date);
  const shown = [...day, ...cancelled].filter((s) => (!query.trackId || s.trackId === query.trackId) && (!typeId || s.sessionTypeId === typeId) && (!query.status || s.status === query.status));
  const items = shown.map((s) => gridItem(s, typeBy, s.status === C.SESSION_STATUS.CANCELLED ? { room: false, speaker: false, with: [] } : flagsOf(s)));

  return {
    date, days,
    counts: { sessions: live.length, tracks: trackCount, rooms: rooms.length, published: all.filter((s) => s.status === 'published').length, drafts: all.filter((s) => s.status === 'draft').length, cancelled: all.length - live.length },
    summary: `${live.length} sessions · ${trackCount} tracks · ${rooms.length} rooms`,
    rooms: rooms.map((r) => ({ id: r.id, name: r.name, zoneId: r.zoneId, capacity: r.capacity, sessions: items.filter((i) => i.roomId === r.id) })),
    unassigned: items.filter((i) => !i.roomId),
  };
}

/** AG-02: tracks with session counts, rooms with zone/capacity, session types with default rule. */
async function reference(event) {
  const [tracks, rooms, types, sessions] = await Promise.all([
    Track.findAll({ where: { eventId: event.id }, order: [['sortOrder', 'ASC']] }),
    Room.findAll({ where: { eventId: event.id }, include: [{ association: 'zone', attributes: ['id', 'code', 'name', 'floor'] }], order: [['sortOrder', 'ASC']] }),
    SessionType.findAll({ where: { eventId: event.id } }),
    Session.findAll({ where: { eventId: event.id }, attributes: ['trackId', 'roomId', 'sessionTypeId'] }),
  ]);
  const count = (key, id) => sessions.filter((s) => s[key] === id).length;
  return {
    tracks: tracks.map((t) => ({ id: t.id, name: t.name, color: t.color, sessions: count('trackId', t.id) })),
    rooms: rooms.map((r) => ({ id: r.id, name: r.name, capacity: r.capacity, floor: r.floorLabel, zone: r.zone ? { id: r.zone.id, code: r.zone.code, name: r.zone.name, floor: r.zone.floor } : null, sessions: count('roomId', r.id) })),
    sessionTypes: types.map((t) => ({ id: t.id, key: t.key, name: t.name, defaultBookingRule: t.defaultBookingRule, color: t.color, sessions: count('sessionTypeId', t.id) })),
  };
}

/** "Preview as pass": what a holder of `passTypeId` would see (published sessions only). */
async function previewAgenda(event, passTypeId) {
  const passType = isUuid(passTypeId) ? await models.PassType.findOne({ where: { id: passTypeId, eventId: event.id } }) : null;
  if (!passType) throw notFound('Pass type');
  const [sessions, rooms, rulesByPass, passTypes] = await Promise.all([
    Session.findAll({ where: { eventId: event.id, status: C.SESSION_STATUS.PUBLISHED }, order: [['startsAt', 'ASC']] }),
    roomMap(event.id), access.loadRules(event.id), access.loadPassTypes(event.id),
  ]);
  const data = sessions.map((s) => {
    const a = access.evaluateSession({ rulesByPass, passTypes }, [passType.id], s, rooms.get(s.roomId));
    return { id: s.id, title: s.title, startsAt: s.startsAt, endsAt: s.endsAt, roomId: s.roomId, access: { status: a.status, reason_code: a.reasonCode, upgrade_message: a.upgradeMessage } };
  });
  return { passType: { id: passType.id, key: passType.key, name: passType.name }, sessions: data };
}

module.exports = { create, update, publish, unpublish, cancel, remove, get, ruleChanges, list, grid, reference, previewAgenda, roomMap };
