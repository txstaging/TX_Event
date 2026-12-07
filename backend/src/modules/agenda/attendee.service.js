'use strict';

/**
 * Attendee-facing agenda: localized session cards with per-caller access state (TK-002, AG-005, UAT-03),
 * and My Agenda (AG-003).
 * Mobile v3: M-11b agenda (day/track/type chips, «مباشر الآن»), M-11c my agenda («تعارض»), M-11d session details.
 */
const crypto = require('crypto');
const { Op } = require('sequelize');
const { models } = require('../../database');
const access = require('../commerce/access.service');
const { pick, requestLanguage } = require('../../shared/i18n');
const { notFound } = require('../../shared/errors');
const { isUuid } = require('../../shared/middleware/guard');
const C = require('../../shared/constants');
const { localDate, eventDays, overlaps } = require('./schedule');
const { notEligible } = require('./booking.service');

const { Session, SessionSpeaker, SessionType, SavedSession, SessionBooking, Speaker, Track, Room, Event, Meeting } = models;

/** Published sessions, plus cancelled ones that were once published (so attendees see "cancelled", not a vanished entry). */
const visibleWhere = (eventId) => ({
  eventId,
  [Op.or]: [{ status: C.SESSION_STATUS.PUBLISHED }, { status: C.SESSION_STATUS.CANCELLED, publishedAt: { [Op.ne]: null } }],
});

const maxDate = (rows) => rows.reduce((m, r) => Math.max(m, new Date(r.updatedAt).getTime()), 0);

async function loadReference(eventId) {
  const [rooms, tracks, types] = await Promise.all([
    Room.findAll({ where: { eventId }, include: [{ association: 'zone' }, { association: 'venue' }] }),
    Track.findAll({ where: { eventId } }),
    SessionType.findAll({ where: { eventId } }),
  ]);
  return { rooms: new Map(rooms.map((r) => [r.id, r])), tracks: new Map(tracks.map((r) => [r.id, r])), types: new Map(types.map((r) => [r.id, r])) };
}

/** Published speakers per session id (drafts never leak onto the public agenda). */
async function loadSpeakers(sessionIds) {
  const links = sessionIds.length ? await SessionSpeaker.findAll({ where: { sessionId: { [Op.in]: sessionIds } }, order: [['sortOrder', 'ASC']] }) : [];
  const speakers = links.length ? await Speaker.findAll({ where: { id: { [Op.in]: [...new Set(links.map((l) => l.speakerId))] }, status: C.CONTENT_STATUS.PUBLISHED } }) : [];
  const byId = new Map(speakers.map((s) => [s.id, s]));
  const bySession = new Map();
  for (const l of links) {
    if (byId.has(l.speakerId)) bySession.set(l.sessionId, [...(bySession.get(l.sessionId) || []), { speaker: byId.get(l.speakerId), role: l.role }]);
  }
  return { bySession, speakers };
}

/** «● مباشر الآن»: a published session that has started and not ended yet. */
const isLive = (s, now = Date.now()) => s.status === C.SESSION_STATUS.PUBLISHED && new Date(s.startsAt).getTime() <= now && now < new Date(s.endsAt).getTime();

const typeRef = (type, lang, fb) => (type ? { id: type.id, key: type.key, name: pick(type.name, lang, fb).text, color: type.color } : null);
const roomFloor = (room) => room.floorLabel || (room.zone && room.zone.floor) || null;

const speakerCard = (s, role, lang, fb) => ({ id: s.id, fullName: pick(s.fullName, lang, fb).text, title: pick(s.title, lang, fb).text, company: s.company, photoUrl: s.photoUrl, role: role || s.role });

function sessionCard(event, lang, ref, s, extra) {
  const fb = event.defaultLanguage;
  const room = ref.rooms.get(s.roomId);
  const track = ref.tracks.get(s.trackId);
  const type = ref.types.get(s.sessionTypeId);
  const seatsLeft = s.capacity === null ? null : Math.max(s.capacity - s.bookedCount, 0);
  return {
    id: s.id,
    title: pick(s.title, lang, fb).text,
    description: pick(s.description, lang, fb).text,
    /** Local calendar day in the event timezone (YYYY-MM-DD) — «الخميس 12 مارس» on M-11d. */
    date: localDate(s.startsAt, event.timezone),
    startsAt: s.startsAt,
    endsAt: s.endsAt,
    isLive: isLive(s),
    status: s.status,
    cancelReason: s.status === C.SESSION_STATUS.CANCELLED ? s.cancelReason : null,
    language: s.language,
    tags: s.tags,
    track: track ? { id: track.id, name: pick(track.name, lang, fb).text, color: track.color } : null,
    type: typeRef(type, lang, fb),
    room: room ? {
      id: room.id, name: pick(room.name, lang, fb).text, floor: roomFloor(room),
      zone: room.zone ? { id: room.zone.id, name: pick(room.zone.name, lang, fb).text } : null,
      venue: room.venue ? { id: room.venue.id, name: pick(room.venue.name, lang, fb).text } : null,
    } : null,
    speakers: extra.speakers.map(({ speaker, role }) => speakerCard(speaker, role, lang, fb)),
    bookingRule: s.bookingRule,
    capacity: s.capacity,
    bookedCount: s.bookedCount,
    seatsLeft,
    full: seatsLeft === 0,
    access: { status: extra.access.status, reason_code: extra.access.reasonCode, upgrade_message: pick(extra.access.upgradeMessage, lang, fb).text },
    accessNote: pick(s.accessNote, lang, fb).text,
    saved: extra.saved,
    /** On the caller's My Agenda: bookmarked, or holding a seat / waitlist place (same set as GET /me/agenda). */
    inMyAgenda: Boolean(extra.saved || extra.booking),
    /** «عرض على الخريطة» → GET /events/:eventId/map */
    mapTarget: room ? { venueId: room.venueId, roomId: room.id } : null,
    booking: extra.booking ? { status: extra.booking.status, waitlistPosition: extra.booking.waitlistPosition } : null,
  };
}

/** Build cards for `sessions` as seen by `user` (may be undefined = anonymous). */
async function buildCards(event, user, lang, sessions) {
  const ref = await loadReference(event.id);
  const ids = sessions.map((s) => s.id);
  const [{ bySession, speakers }, accessMap, saved, bookings] = await Promise.all([
    loadSpeakers(ids),
    access.evaluateForUser({ eventId: event.id, userId: user && user.id, sessions, rooms: ref.rooms }),
    user && ids.length ? SavedSession.findAll({ where: { userId: user.id, sessionId: { [Op.in]: ids } } }) : [],
    user && ids.length ? SessionBooking.findAll({ where: { userId: user.id, sessionId: { [Op.in]: ids }, status: { [Op.in]: ['confirmed', 'waitlisted'] } } }) : [],
  ]);
  const savedIds = new Set(saved.map((x) => x.sessionId));
  const bookingBy = new Map(bookings.map((b) => [b.sessionId, b]));
  const cards = sessions.map((s) => sessionCard(event, lang, ref, s, {
    speakers: bySession.get(s.id) || [], access: accessMap.get(s.id), saved: savedIds.has(s.id), booking: bookingBy.get(s.id),
  }));
  return { cards, ref, speakers, accessMap };
}

const norm = (v) => String(v || '').toLowerCase();

/** Case-insensitive match against every language of the localized fields and the speaker names. */
function matchesQuery(s, q, speakerLists) {
  const hay = [JSON.stringify(s.title), JSON.stringify(s.description), ...(speakerLists.get(s.id) || []).map((x) => JSON.stringify(x.speaker.fullName))].join(' ');
  return norm(hay).includes(norm(q));
}

async function listAgenda(event, user, lang, query) {
  let sessions = await Session.findAll({ where: visibleWhere(event.id), order: [['startsAt', 'ASC'], ['createdAt', 'ASC']] });
  if (query.date) sessions = sessions.filter((s) => localDate(s.startsAt, event.timezone) === query.date);
  if (query.day) {
    // M-11b day chips: 1-based day of the event in the event timezone (a day outside the event has no sessions)
    const date = eventDays(event)[query.day - 1];
    sessions = sessions.filter((s) => localDate(s.startsAt, event.timezone) === date);
  }
  if (query.typeId) sessions = sessions.filter((s) => s.sessionTypeId === query.typeId);
  if (query.trackId) sessions = sessions.filter((s) => s.trackId === query.trackId);
  if (query.roomId) sessions = sessions.filter((s) => s.roomId === query.roomId);
  if (query.type) {
    const types = await SessionType.findAll({ where: { eventId: event.id } });
    const wanted = types.filter((t) => t.id === query.type || t.key === query.type).map((t) => t.id);
    sessions = sessions.filter((s) => wanted.includes(s.sessionTypeId));
  }
  const { bySession } = await loadSpeakers(sessions.map((s) => s.id));
  if (query.speakerId) sessions = sessions.filter((s) => (bySession.get(s.id) || []).some((x) => x.speaker.id === query.speakerId));
  if (query.q) sessions = sessions.filter((s) => matchesQuery(s, query.q, bySession));

  const { cards, ref, speakers } = await buildCards(event, user, lang, sessions);
  const data = query.eligible === 'true' ? cards.filter((c) => [C.ACCESS.INCLUDED, C.ACCESS.BOOKING_REQUIRED].includes(c.access.status)) : cards;

  // AG-004: validator depends on content freshness AND on who is asking / what they may attend
  const stamp = JSON.stringify([
    Math.max(maxDate(sessions), maxDate(speakers), maxDate([...ref.rooms.values()]), maxDate([...ref.tracks.values()])),
    user ? user.id : null, lang, query,
    data.map((c) => [c.id, c.access.status, c.access.reason_code, c.bookedCount, c.saved, c.booking && c.booking.status, c.isLive]),
  ]);
  return { data, etag: `W/"${crypto.createHash('sha1').update(stamp).digest('hex')}"` };
}

async function getSession(event, user, lang, id) {
  if (!isUuid(id)) throw notFound('Session');
  const session = await Session.findOne({ where: { ...visibleWhere(event.id), id } });
  if (!session) throw notFound('Session');
  return (await buildCards(event, user, lang, [session])).cards[0];
}

// ── My Agenda ───────────────────────────────────────────────
async function publicEventById(eventId) {
  const event = await Event.findOne({ where: { id: eventId, hiddenByPlatform: false, status: { [Op.in]: [C.EVENT_STATUS.PUBLISHED, C.EVENT_STATUS.OPEN, C.EVENT_STATUS.CLOSED] } } });
  if (!event) throw notFound('Event');
  return event;
}

const toItem = (type, id, o) => ({ type, id, startsAt: o.startsAt, endsAt: o.endsAt, ...o.extra });

/** Everything on the user's personal timeline, with `conflicts` (ids of items overlapping in time). */
async function loadItems(event, user, lang) {
  const fb = event.defaultLanguage;
  const [saved, bookings, meetings] = await Promise.all([
    SavedSession.findAll({ where: { userId: user.id, eventId: event.id } }),
    SessionBooking.findAll({ where: { userId: user.id, eventId: event.id, status: { [Op.in]: ['confirmed', 'waitlisted'] } } }),
    Meeting.findAll({ where: { eventId: event.id, status: 'accepted', [Op.or]: [{ requesterId: user.id }, { recipientId: user.id }] } }),
  ]);
  const sessionIds = [...new Set([...saved.map((x) => x.sessionId), ...bookings.map((x) => x.sessionId)])];
  const sessions = sessionIds.length ? await Session.findAll({ where: { ...visibleWhere(event.id), id: { [Op.in]: sessionIds } } }) : [];
  const ref = await loadReference(event.id);
  const sessionBy = new Map(sessions.map((s) => [s.id, s]));
  const bookingBy = new Map(bookings.map((b) => [b.sessionId, b]));
  const savedIds = new Set(saved.map((x) => x.sessionId));

  const { bySession } = await loadSpeakers(sessions.map((s) => s.id));
  const base = (s) => ({
    sessionId: s.id, title: pick(s.title, lang, fb).text, status: s.status, room: ref.rooms.get(s.roomId) ? pick(ref.rooms.get(s.roomId).name, lang, fb).text : null,
    isLive: isLive(s),
    sessionType: typeRef(ref.types.get(s.sessionTypeId), lang, fb),
    speakers: (bySession.get(s.id) || []).map(({ speaker }) => ({ id: speaker.id, fullName: pick(speaker.fullName, lang, fb).text, photoUrl: speaker.photoUrl })),
  });
  const items = [];
  for (const s of sessions) {
    const b = bookingBy.get(s.id);
    if (b) items.push(toItem('booking', b.id, { startsAt: s.startsAt, endsAt: s.endsAt, extra: { ...base(s), bookingStatus: b.status, waitlistPosition: b.waitlistPosition, saved: savedIds.has(s.id) } }));
    else items.push(toItem('session', s.id, { startsAt: s.startsAt, endsAt: s.endsAt, extra: base(s) }));
  }
  for (const m of meetings) {
    items.push(toItem('meeting', m.id, { startsAt: m.startsAt, endsAt: m.endsAt, extra: { counterpartId: m.requesterId === user.id ? m.recipientId : m.requesterId, location: m.locationText, readOnly: true } }));
  }
  items.sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt));
  const live = (i) => i.status !== C.SESSION_STATUS.CANCELLED;
  for (const i of items) i.conflicts = live(i) ? items.filter((o) => o !== i && live(o) && overlaps(i, o)).map((o) => o.id) : [];
  // M-11c «تعارض»: two sessions of the agenda at the same time (meetings stay in `conflicts` only)
  for (const i of items) if (i.sessionId) i.hasConflict = live(i) && items.some((o) => o !== i && o.sessionId && live(o) && overlaps(i, o));
  return items;
}

/**
 * Groups of agenda sessions that overlap each other — «جلستان في نفس الوقت (1:30 م). اختر واحدة أو احتفظ بالاثنتين».
 * `startsAt` is the moment the overlap begins. `items` must be sorted by start (loadItems does that).
 */
function conflictGroups(items) {
  const groups = [];
  let cluster = [];
  let clusterEnd = 0;
  const flush = () => {
    if (cluster.length > 1) groups.push({ startsAt: cluster[1].startsAt, sessionIds: cluster.map((i) => i.sessionId) });
  };
  for (const i of items.filter((x) => x.sessionId && x.hasConflict)) {
    const start = new Date(i.startsAt).getTime();
    if (cluster.length && start >= clusterEnd) { flush(); cluster = []; clusterEnd = 0; }
    cluster.push(i);
    clusterEnd = Math.max(clusterEnd, new Date(i.endsAt).getTime());
  }
  flush();
  return groups;
}

async function myAgenda(event, user, lang) {
  const items = await loadItems(event, user, lang);
  return { eventId: event.id, items, conflicts: conflictGroups(items) };
}

async function saveToAgenda(req, sessionId) {
  if (!isUuid(sessionId)) throw notFound('Session');
  const probe = await Session.findOne({ where: { id: sessionId }, attributes: ['id', 'eventId'] });
  if (!probe) throw notFound('Session');
  const event = await publicEventById(probe.eventId);
  const session = await Session.findOne({ where: { id: sessionId, status: C.SESSION_STATUS.PUBLISHED, eventId: event.id } });
  if (!session) throw notFound('Session');

  // The room is required: zone entitlements (room.zoneId) only apply when it is passed — same verdict as GET /agenda.
  const room = session.roomId ? await Room.findOne({ where: { id: session.roomId, eventId: event.id } }) : null;
  const verdict = (await access.evaluateForUser({ eventId: event.id, userId: req.user.id, sessions: [session], rooms: room ? [room] : [] })).get(session.id);
  if (![C.ACCESS.INCLUDED, C.ACCESS.BOOKING_REQUIRED].includes(verdict.status)) throw notEligible(verdict);

  const [, created] = await SavedSession.findOrCreate({ where: { userId: req.user.id, sessionId }, defaults: { eventId: event.id } });
  const items = await loadItems(event, req.user, requestLanguage(req, event.defaultLanguage));
  const mine = items.find((i) => i.sessionId === sessionId);
  const conflicts = items.filter((i) => mine && mine.conflicts.includes(i.id));
  // saving stays allowed when it clashes — the app only warns (M-11c)
  const conflictsWith = [...new Set(conflicts.filter((i) => i.sessionId).map((i) => i.sessionId))];
  return { event, saved: true, created, sessionId, conflicts, conflictsWith };
}

async function removeFromAgenda(user, sessionId) {
  if (!isUuid(sessionId)) throw notFound('Session');
  await SavedSession.destroy({ where: { userId: user.id, sessionId } });
}

// ── Event space helpers (M-11a overview, M-11f map) ─────────
/** Compact card used outside the agenda list: «الآن», «التالي في أجندتك», «جلستك التالية». */
function briefCard(event, lang, ref, s, inMyAgenda) {
  const fb = event.defaultLanguage;
  const room = ref.rooms.get(s.roomId);
  return {
    id: s.id,
    title: pick(s.title, lang, fb).text,
    date: localDate(s.startsAt, event.timezone),
    startsAt: s.startsAt,
    endsAt: s.endsAt,
    isLive: isLive(s),
    type: typeRef(ref.types.get(s.sessionTypeId), lang, fb),
    room: room ? { id: room.id, name: pick(room.name, lang, fb).text, floor: roomFloor(room), venueId: room.venueId } : null,
    inMyAgenda,
  };
}

/** Ids of the sessions on the user's My Agenda (bookmarks + confirmed / waitlisted seats). */
async function myAgendaSessionIds(eventId, userId) {
  if (!userId) return new Set();
  const [saved, bookings] = await Promise.all([
    SavedSession.findAll({ where: { userId, eventId }, attributes: ['sessionId'] }),
    SessionBooking.findAll({ where: { userId, eventId, status: { [Op.in]: ['confirmed', 'waitlisted'] } }, attributes: ['sessionId'] }),
  ]);
  return new Set([...saved, ...bookings].map((x) => x.sessionId));
}

/**
 * What is on right now and what comes next for this person:
 *   now   a published session currently running — one from the user's agenda wins, otherwise the one that started first
 *   next  the user's next agenda session that has not started yet
 * Returns the raw rows plus the reference maps so callers can add room / gate details.
 */
async function nowAndNext(event, user, now = new Date()) {
  const mine = await myAgendaSessionIds(event.id, user && user.id);
  const published = { eventId: event.id, status: C.SESSION_STATUS.PUBLISHED };
  const [running, next, ref] = await Promise.all([
    Session.findAll({ where: { ...published, startsAt: { [Op.lte]: now }, endsAt: { [Op.gt]: now } }, order: [['startsAt', 'ASC'], ['createdAt', 'ASC']] }),
    mine.size ? Session.findOne({ where: { ...published, id: { [Op.in]: [...mine] }, startsAt: { [Op.gt]: now } }, order: [['startsAt', 'ASC'], ['createdAt', 'ASC']] }) : null,
    loadReference(event.id),
  ]);
  return { now: running.find((s) => mine.has(s.id)) || running[0] || null, next, mine, ref };
}

module.exports = { listAgenda, getSession, myAgenda, saveToAgenda, removeFromAgenda, publicEventById, briefCard, nowAndNext, myAgendaSessionIds, isLive };
