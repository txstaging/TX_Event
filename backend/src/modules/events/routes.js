'use strict';

/**
 * Events: lifecycle, versions, readiness, venues/zones/rooms, tracks, public catalog.
 *
 *  Admin (organizer console)
 *    GET|POST  /v1/admin/events                                  (EV-01, EV-03)
 *    GET|PATCH /v1/admin/events/:eventId                         (EV-02, EV-04)
 *    GET       /v1/admin/events/:eventId/readiness               (publish readiness checks)
 *    POST      /v1/admin/events/:eventId/status   { to }         (Draft → Published → Open → Closed → Archived)
 *    GET       /v1/admin/events/:eventId/versions                (PL-005)
 *    CRUD      /v1/admin/events/:eventId/{venues,zones,rooms,tracks}   (EV-001, AG-02)
 *  Public / mobile (optional auth — everything works signed-out)
 *    GET /v1/home                              Home in one call               — M-05, M-05b
 *    GET /v1/events                            explore, search, filters       — M-08a, M-08d, M-15d
 *    GET /v1/events/:eventId                   event page                     — M-07
 *    GET /v1/events/:eventId/calendar.ics      «أضف إلى التقويم»
 *    GET /v1/organizers/:orgId                 organizer profile              — M-08e
 */
const express = require('express');
const { z } = require('zod');
const { asyncHandler, ok, created, paginated, parsePagination, buildMeta } = require('../../shared/http');
const validate = require('../../shared/middleware/validate');
const { authenticate, optionalAuth } = require('../../shared/middleware/auth');
const { guard, publicEvent } = require('../../shared/middleware/guard');
const { eventCrud } = require('../../shared/crud');
const { P } = require('../../shared/permissions');
const { requestLanguage, pick } = require('../../shared/i18n');
const { conflict } = require('../../shared/errors');
const { models } = require('../../database');
const service = require('./events.service');
const catalog = require('./catalog.service');
const homeService = require('./home.service');
const organizers = require('./organizer.service');
const { buildEventCalendar } = require('./ics');
const v = require('./events.validation');

const router = express.Router();
const { Venue, VenueZone, Room, Track, Session } = models;

// ── Admin: events ───────────────────────────────────────────
router.get('/admin/events', authenticate, validate({ query: v.listEvents }), asyncHandler(async (req, res) => {
  const pg = parsePagination(req.query);
  const { rows, count, statusCounts } = await service.listForUser(req.user, req.query, pg);
  paginated(res, rows, buildMeta(pg, count), { statusCounts });
}));

router.post('/admin/events', authenticate, validate({ body: v.createEvent }), asyncHandler(async (req, res) => {
  const event = await service.createEvent(req, req.body);
  created(res, await service.adminPayload(event));
}));

router.get('/admin/events/:eventId', ...guard(P.EVENTS_READ), asyncHandler(async (req, res) => {
  const event = req.ctx.event;
  const [payload, readiness, venues, versions] = await Promise.all([
    service.adminPayload(event),
    service.readiness(event),
    Venue.findAll({ where: { eventId: event.id }, include: [{ model: VenueZone, as: 'zones', attributes: ['id'] }, { model: Room, as: 'rooms', attributes: ['id'] }], order: [['sortOrder', 'ASC']] }),
    service.listVersions(event),
  ]);
  ok(res, {
    ...payload,
    permissions: [...req.ctx.permissions],
    roles: req.ctx.roles,
    readiness,
    venues: venues.map((x) => ({ id: x.id, name: x.name, city: x.city, status: x.status, floors: x.floors, zones: x.zones.length, rooms: x.rooms.length })),
    versionHistory: versions.slice(0, 5),
  });
}));

router.patch('/admin/events/:eventId', ...guard(P.EVENTS_WRITE), validate({ body: v.updateEvent }), asyncHandler(async (req, res) => {
  ok(res, await service.adminPayload(await service.updateEvent(req, req.ctx.event, req.body)));
}));

router.get('/admin/events/:eventId/readiness', ...guard(P.EVENTS_READ), asyncHandler(async (req, res) => ok(res, await service.readiness(req.ctx.event))));
router.get('/admin/events/:eventId/versions', ...guard(P.EVENTS_READ), asyncHandler(async (req, res) => ok(res, await service.listVersions(req.ctx.event))));

router.post('/admin/events/:eventId/status', ...guard(P.EVENTS_STATUS), validate({ body: v.changeStatus }), asyncHandler(async (req, res) => {
  ok(res, await service.adminPayload(await service.changeStatus(req, req.ctx.event, req.body.to, req.body.note)));
}));

// ── Admin: venues, zones, rooms, tracks ─────────────────────
eventCrud(router, {
  path: 'venues', model: Venue, name: 'venue', read: P.CONTENT_READ, write: P.CONTENT_WRITE,
  createSchema: v.createVenue, updateSchema: v.updateVenue, order: [['sortOrder', 'ASC'], ['createdAt', 'ASC']], paginateList: false,
  include: [{ model: VenueZone, as: 'zones', attributes: ['id'] }, { model: Room, as: 'rooms', attributes: ['id'] }],
  label: (r) => r.name.en || r.name.ar,
  hooks: {
    serialize: (r) => ({ ...r.toJSON(), zones: undefined, rooms: undefined, zoneCount: (r.zones || []).length, roomCount: (r.rooms || []).length }),
    beforeDelete: async (req, row) => {
      if (await Room.count({ where: { venueId: row.id } })) throw conflict('Remove or move this venue’s rooms first', 'VENUE_HAS_ROOMS');
      await VenueZone.destroy({ where: { venueId: row.id } });
    },
  },
});

eventCrud(router, {
  path: 'zones', model: VenueZone, name: 'zone', read: P.CONTENT_READ, write: P.CONTENT_WRITE,
  createSchema: v.createZone.extend({ venueId: z.string().uuid() }), updateSchema: v.updateZone, order: [['sortOrder', 'ASC'], ['code', 'ASC']], paginateList: false,
  filters: (req) => (req.query.venueId ? { venueId: req.query.venueId } : {}),
  label: (r) => r.code,
  hooks: {
    beforeCreate: async (req, data) => {
      const venue = await Venue.findOne({ where: { id: data.venueId, eventId: req.ctx.event.id } });
      if (!venue) throw conflict('Venue does not belong to this event', 'VENUE_MISMATCH');
      return data;
    },
    beforeDelete: async (req, row) => {
      if (await Room.count({ where: { zoneId: row.id } })) throw conflict('Move this zone’s rooms first', 'ZONE_HAS_ROOMS');
    },
  },
});

eventCrud(router, {
  path: 'rooms', model: Room, name: 'room', read: P.CONTENT_READ, write: P.CONTENT_WRITE,
  createSchema: v.createRoom, updateSchema: v.updateRoom, order: [['sortOrder', 'ASC'], ['createdAt', 'ASC']], paginateList: false,
  include: [{ model: VenueZone, as: 'zone', attributes: ['id', 'code', 'floor'] }, { model: Venue, as: 'venue', attributes: ['id', 'name'] }],
  filters: (req) => ({ ...(req.query.venueId ? { venueId: req.query.venueId } : {}), ...(req.query.zoneId ? { zoneId: req.query.zoneId } : {}) }),
  label: (r) => r.name.en || r.name.ar,
  hooks: {
    beforeCreate: async (req, data) => validateRoomLinks(req, data),
    beforeUpdate: async (req, row, data) => (data.venueId || data.zoneId !== undefined ? validateRoomLinks(req, { venueId: row.venueId, ...data }, data) : data),
    beforeDelete: async (req, row) => {
      if (await Session.count({ where: { roomId: row.id } })) throw conflict('Sessions are scheduled in this room', 'ROOM_IN_USE');
    },
  },
});

async function validateRoomLinks(req, merged, original = merged) {
  const eventId = req.ctx.event.id;
  if (merged.venueId && !(await Venue.count({ where: { id: merged.venueId, eventId } }))) throw conflict('Venue does not belong to this event', 'VENUE_MISMATCH');
  if (merged.zoneId && !(await VenueZone.count({ where: { id: merged.zoneId, eventId, venueId: merged.venueId } }))) throw conflict('Zone does not belong to that venue', 'ZONE_MISMATCH');
  return original;
}

eventCrud(router, {
  path: 'tracks', model: Track, name: 'track', read: P.CONTENT_READ, write: P.CONTENT_WRITE,
  createSchema: v.createTrack, updateSchema: v.updateTrack, order: [['sortOrder', 'ASC'], ['createdAt', 'ASC']], paginateList: false,
  label: (r) => r.name.en || r.name.ar,
  hooks: {
    beforeDelete: async (req, row) => {
      if (await Session.count({ where: { trackId: row.id } })) throw conflict('Sessions use this track', 'TRACK_IN_USE');
    },
  },
});

// ── Public: Home, explore, event page, organizer profile ────
/** `?lang=`, then Accept-Language, then the signed-in person's language. */
const appLanguage = (req) => requestLanguage(req, (req.user && req.user.preferredLanguage) || 'en');

router.get('/home', optionalAuth, validate({ query: v.langQuery }), asyncHandler(async (req, res) => ok(res, await homeService.home(req.user || null, appLanguage(req)))));

router.get('/events', optionalAuth, validate({ query: v.publicList }), asyncHandler(async (req, res) => {
  const pg = parsePagination(req.query, { defaultSize: 20, maxSize: 50 });
  const { rows, count } = await catalog.list({ ...req.query, lang: req.query.lang || requestLanguage(req) }, pg, req.user || null);
  paginated(res, rows, buildMeta(pg, count));
}));

router.get('/events/:eventId', optionalAuth, publicEvent, asyncHandler(async (req, res) => ok(res, await catalog.detail(req.ctx.event, requestLanguage(req, req.ctx.event.defaultLanguage), req.user || null))));

router.get('/events/:eventId/calendar.ics', publicEvent, asyncHandler(async (req, res) => {
  const event = req.ctx.event;
  const lang = requestLanguage(req, event.defaultLanguage);
  const text = (value) => pick(value, lang, event.defaultLanguage).text;
  const venue = await Venue.findOne({ where: { eventId: event.id, status: 'published' }, order: [['sortOrder', 'ASC'], ['createdAt', 'ASC']] });
  const location = venue ? [text(venue.name), text(venue.address), venue.city].filter(Boolean).join(', ') : [event.venueSummary, event.city].filter(Boolean).join(', ');
  const body = buildEventCalendar({
    uid: `event-${event.id}@tx-events`,
    startsAt: event.startsAt,
    endsAt: event.endsAt,
    updatedAt: event.updatedAt,
    summary: text(event.name),
    description: text(event.shortDescription) || text(event.description),
    location,
    url: catalog.shareUrl(event),
  });
  res.set({ 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': `attachment; filename="${event.slug}.ics"`, 'Cache-Control': 'public, max-age=300' });
  res.send(body);
}));

router.get('/organizers/:orgId', optionalAuth, validate({ query: v.langQuery }), asyncHandler(async (req, res) => ok(res, await organizers.profile(req.params.orgId, { lang: appLanguage(req), user: req.user || null }))));

module.exports = router;
