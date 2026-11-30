'use strict';

/**
 * Venue map of the event space (mobile M-11f «الخريطة»): published venues with their floors, zones, rooms and
 * entrance gates, plus — for a signed-in person — «جلستك التالية»: the next session of their agenda with the room,
 * floor and the walking time from a gate («3 دقائق سيرًا من البوابة A»).
 *
 * Gates live on `Venue.gates` and walking times on `Room.walkingMinutesFromGate` (organizer-edited, EV-001).
 * Documented cross-module contract: agenda/attendee.service `nowAndNext` + `briefCard` (the same "next session"
 * the overview M-11a shows).
 */
const { Op } = require('sequelize');
const { models } = require('../../database');
const C = require('../../shared/constants');
const { pick } = require('../../shared/i18n');
const { ACCESS_TICKET_STATUSES } = require('../../shared/middleware/eventAccess');
const agenda = require('../agenda/attendee.service');

const { Venue, VenueZone, Room, Ticket, PassType } = models;
const norm = (v) => String(v ?? '').trim().toLowerCase();

/** Gate printed on the caller's own ticket (`PassType.gate`), if any. */
async function ticketGate(event, user) {
  const tickets = await Ticket.findAll({
    where: { eventId: event.id, holderUserId: user.id, status: { [Op.in]: ACCESS_TICKET_STATUSES } },
    include: [{ model: PassType, as: 'passType' }],
    order: [['createdAt', 'ASC']],
  });
  const withGate = tickets.find((t) => t.passType && t.passType.gate);
  return withGate ? withGate.passType.gate : null;
}

/** Pick the gate to walk from: the one on the person's ticket when the room has a time for it, else the nearest. */
function walkFrom(room, venue, preferred) {
  const minutes = room.walkingMinutesFromGate || {};
  const options = ((venue && venue.gates) || []).filter((g) => Number.isFinite(minutes[g.code]));
  if (!options.length) return null;
  const wanted = norm(preferred);
  const mine = wanted && options.find((g) => norm(g.code) === wanted || Object.values(g.name || {}).some((n) => norm(n) === wanted));
  const gate = mine || options.reduce((best, g) => (minutes[g.code] < minutes[best.code] ? g : best));
  return { gate, minutes: minutes[gate.code] };
}

async function venueMap(event, user, lang, { floor } = {}) {
  const fb = event.defaultLanguage;
  const text = (value) => pick(value, lang, fb).text;
  const venues = await Venue.findAll({ where: { eventId: event.id, status: C.CONTENT_STATUS.PUBLISHED }, order: [['sortOrder', 'ASC'], ['createdAt', 'ASC']] });
  const venueIds = venues.map((v) => v.id);
  const [zones, rooms] = venueIds.length
    ? await Promise.all([
      VenueZone.findAll({ where: { eventId: event.id, venueId: { [Op.in]: venueIds } }, order: [['sortOrder', 'ASC'], ['code', 'ASC']] }),
      Room.findAll({ where: { eventId: event.id, venueId: { [Op.in]: venueIds } }, order: [['sortOrder', 'ASC'], ['createdAt', 'ASC']] }),
    ])
    : [[], []];
  const zoneBy = new Map(zones.map((z) => [z.id, z]));
  const floorOf = (room) => room.floorLabel || (zoneBy.get(room.zoneId) && zoneBy.get(room.zoneId).floor) || null;
  const onFloor = (label) => !floor || norm(label) === norm(floor);

  // chips: every floor label used by a zone, a room or a gate, in display order
  const floors = [];
  const addFloor = (label) => { if (label && !floors.some((f) => norm(f) === norm(label))) floors.push(label); };
  for (const vn of venues) {
    zones.filter((z) => z.venueId === vn.id).forEach((z) => addFloor(z.floor));
    rooms.filter((r) => r.venueId === vn.id).forEach((r) => addFloor(floorOf(r)));
    (vn.gates || []).forEach((g) => addFloor(g.floorLabel));
  }

  let nextSession = null;
  if (user) {
    const { next, ref } = await agenda.nowAndNext(event, user);
    if (next) {
      const room = rooms.find((r) => r.id === next.roomId) || null;
      const venue = room ? venues.find((v) => v.id === room.venueId) : null;
      const walk = room ? walkFrom(room, venue, await ticketGate(event, user)) : null;
      nextSession = {
        ...agenda.briefCard(event, lang, ref, next, true),
        floorLabel: room ? floorOf(room) : null,
        walkingMinutes: walk ? walk.minutes : null,
        fromGate: walk ? { code: walk.gate.code, name: text(walk.gate.name) } : null,
      };
    }
  }

  return {
    venues: venues.map((vn) => ({
      id: vn.id,
      name: text(vn.name),
      floors: vn.floors,
      mapUrl: vn.mapUrl,
      zones: zones.filter((z) => z.venueId === vn.id && onFloor(z.floor)).map((z) => ({ id: z.id, code: z.code, name: text(z.name), floor: z.floor })),
      rooms: rooms.filter((r) => r.venueId === vn.id && onFloor(floorOf(r))).map((r) => ({
        id: r.id, name: text(r.name), floorLabel: floorOf(r), zoneCode: zoneBy.has(r.zoneId) ? zoneBy.get(r.zoneId).code : null, capacity: r.capacity,
      })),
      gates: (vn.gates || []).filter((g) => onFloor(g.floorLabel)).map((g) => ({ code: g.code, name: text(g.name), floorLabel: g.floorLabel ?? null })),
    })),
    floors,
    nextSession,
  };
}

module.exports = { venueMap };
