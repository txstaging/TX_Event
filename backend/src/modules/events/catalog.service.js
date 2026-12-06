'use strict';

/**
 * Public catalogue of the attendee app (docs/MOBILE_APP.md §03):
 *   list()    GET /v1/events            Explore M-08a, interest page M-08d, empty search M-15d
 *   detail()  GET /v1/events/:eventId   Event details M-07 (guest M-02e)
 *   cards()   the one event card used by Explore, Home and the organizer profile
 *
 * Visibility rule (same as `publicEvent`): status published / open / closed and not hidden by the platform.
 * Nothing here returns drafts, hidden events, unpublished speakers / partners / sessions / venues, or personal data
 * of attendees (the attendee preview is a first letter + photo of people who agreed to be listed).
 */
const { Op, fn, col: sqlCol } = require('sequelize');
const config = require('../../config');
const { sequelize, models } = require('../../database');
const C = require('../../shared/constants');
const { pick, languagesOf } = require('../../shared/i18n');
const { isUuid } = require('../../shared/middleware/guard');
const { hasEventAccess, isVolunteer, ACCESS_TICKET_STATUSES } = require('../../shared/middleware/eventAccess');

const { Event, Organization, Registration, PassType, Ticket, Order, Venue, Track, Interest, EventInterest, Session, Speaker, Partner, Room, SessionType, User } = models;

const VISIBLE_STATUSES = [C.EVENT_STATUS.PUBLISHED, C.EVENT_STATUS.OPEN, C.EVENT_STATUS.CLOSED];
/** Passes that set the «يبدأ من» price: sold to the public (not allocated, no application), on sale or sold out. */
const PRICED_PASS_STATUSES = [C.PASS_STATUS.ON_SALE, C.PASS_STATUS.SOLD_OUT];
/** Used when the app does not say which time zone «اليوم / هذا الأسبوع» means. */
const DEFAULT_TIMEZONE = 'Africa/Cairo';
const DAY_MS = 86_400_000;

const quoted = (values) => values.map((v) => `'${v}'`).join(', ');
/** Correlated sub-queries on the main `"Event"` alias (constants only — never user input). */
const PUBLIC_PASS_SQL = (statuses) => `(SELECT MIN(p.price_minor) FROM pass_types p WHERE p.event_id = "Event"."id" AND p.status IN (${quoted(statuses)}) AND p.allocated = false AND p.application_required = false)`;
/** Cheapest pass on sale; falls back to the sold-out ones only when nothing is on sale (same rule as `passFigures`). */
const PRICE_SQL = `COALESCE(${PUBLIC_PASS_SQL([C.PASS_STATUS.ON_SALE])}, ${PUBLIC_PASS_SQL([C.PASS_STATUS.SOLD_OUT])})`;
const SOLD_SQL = `(SELECT COUNT(*) FROM tickets t WHERE t.event_id = "Event"."id" AND t.status IN (${quoted(ACCESS_TICKET_STATUSES)}))`;
const REGISTERED_SQL = '(SELECT COUNT(*) FROM registrations r WHERE r.event_id = "Event"."id" AND r.status = \'completed\')';

const likePattern = (q) => `%${String(q).replace(/[\\%_]/g, '\\$&')}%`;

/** Conditions every attendee-facing event query starts with. */
const visibleWhere = () => [{ hiddenByPlatform: false }, { status: { [Op.in]: VISIBLE_STATUSES } }];
const upcomingWhere = (now = new Date()) => [...visibleWhere(), { endsAt: { [Op.gte]: now } }];

// ── Time helpers (calendar days in a time zone) ─────────────
const validTimezone = (tz) => { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; } };

function zonedParts(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(date));
  const p = Object.fromEntries(parts.map((x) => [x.type, Number(x.value)]));
  return { year: p.year, month: p.month, day: p.day, hour: p.hour, minute: p.minute, second: p.second };
}

const offsetMs = (date, timeZone) => {
  const p = zonedParts(date, timeZone);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(new Date(date).getTime() / 1000) * 1000;
};

/** The UTC instant of 00:00 local time on year-month-day (month / day may overflow, like Date.UTC). */
function zonedMidnight(year, month, day, timeZone) {
  const wall = Date.UTC(year, month - 1, day);
  const first = wall - offsetMs(wall, timeZone);
  return new Date(wall - offsetMs(first, timeZone));
}

const localDate = (date, timeZone) => { const p = zonedParts(date, timeZone); return Date.UTC(p.year, p.month - 1, p.day); };
const localTime = (date, timeZone) => { const p = zonedParts(date, timeZone); return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`; };

/** Whole local calendar days from today until the event starts («بعد 3 أيام»); 0 once it has started. */
const daysUntil = (event, now = new Date()) => Math.max(Math.round((localDate(event.startsAt, event.timezone) - localDate(now, event.timezone)) / DAY_MS), 0);
const phaseOf = (event, now = new Date()) => (now < new Date(event.startsAt) ? 'upcoming' : now <= new Date(event.endsAt) ? 'live' : 'ended');

/** `[from, to)` of a «متى» chip. `this_week` = today and the six days after it. */
function whenRange(when, timeZone, now = new Date()) {
  const { year, month, day } = zonedParts(now, timeZone);
  const at = (y, m, d) => zonedMidnight(y, m, d, timeZone);
  if (when === 'today') return [at(year, month, day), at(year, month, day + 1)];
  if (when === 'this_week') return [at(year, month, day), at(year, month, day + 7)];
  if (when === 'this_month') return [at(year, month, 1), at(year, month + 1, 1)];
  if (when === 'next_month') return [at(year, month + 1, 1), at(year, month + 2, 1)];
  return null;
}

// ── Event card ──────────────────────────────────────────────
function seatsLevel(left, capacity) {
  if (capacity === null || capacity === undefined) return 'high';
  if (left <= 0) return 'sold_out';
  const ratio = left / capacity;
  return ratio > 0.5 ? 'high' : ratio > 0.2 ? 'medium' : 'low';
}

const organizerCard = (organization, lang) => (organization
  ? { id: organization.id, name: lang === 'ar' && organization.nameAr ? organization.nameAr : organization.name, logoUrl: organization.logoUrl || null, verified: Boolean(organization.verified) }
  : null);

const minOf = (values) => { const known = values.filter((v) => v !== null && v !== undefined); return known.length ? Math.min(...known) : null; };

/**
 * Price and seats of one event from its pass rows.
 *   price      cheapest public pass that is on sale or sold out (null when the event sells nothing publicly)
 *   remaining  seats still purchasable: free seats of the passes on sale (null = unlimited), capped by
 *              `registrationCapacity` when the organizer set one. Seats held by unpaid reservations count as taken,
 *              exactly like `remaining` on the ticket picker (M-09a).
 */
function passFigures(event, passes, taken) {
  const open = passes.filter((p) => !p.allocated && !p.applicationRequired);
  const priced = open.filter((p) => PRICED_PASS_STATUSES.includes(p.status));
  const onSale = priced.filter((p) => p.status === C.PASS_STATUS.ON_SALE);
  // «يبدأ من»: the cheapest pass that can still be bought; a sold-out pass only sets the price when nothing is on sale
  const cheapest = (onSale.length ? onSale : priced).reduce((best, p) => (best === null || p.priceMinor < best.priceMinor ? p : best), null);

  let passLeft = null;
  if (onSale.length) passLeft = onSale.some((p) => p.quota === null) ? null : onSale.reduce((n, p) => n + Math.max(p.quota - p.soldCount - p.reservedCount, 0), 0);
  else if (priced.length) passLeft = 0;
  const capacityLeft = event.registrationCapacity === null ? null : Math.max(event.registrationCapacity - taken, 0);
  const remaining = minOf([passLeft, capacityLeft]);
  const quotaTotal = priced.length && priced.every((p) => p.quota !== null) ? priced.reduce((n, p) => n + p.quota, 0) : null;

  return {
    priceMinor: cheapest ? cheapest.priceMinor : null,
    currency: cheapest ? cheapest.currency : event.currency,
    remaining,
    capacity: minOf([event.registrationCapacity, quotaTotal]),
    soldOut: remaining === 0,
  };
}

const countBy = async (model, where, key = 'eventId') => {
  const rows = await model.findAll({ attributes: [key, [fn('COUNT', sqlCol('id')), 'n']], where, group: [key], raw: true });
  return new Map(rows.map((r) => [r[key], Number(r.n)]));
};

/** Everything the cards of one page need, in a fixed number of queries (no query per event). */
async function loadFigures(events, user) {
  const ids = events.map((e) => e.id);
  const [organizations, registered, booked, passes, links, mine] = await Promise.all([
    Organization.findAll({ where: { id: { [Op.in]: [...new Set(events.map((e) => e.organizationId))] } }, attributes: ['id', 'name', 'nameAr', 'logoUrl', 'verified'] }),
    countBy(Registration, { eventId: { [Op.in]: ids }, status: C.REGISTRATION_STATUS.COMPLETED }),
    countBy(Ticket, { eventId: { [Op.in]: ids }, status: { [Op.in]: ACCESS_TICKET_STATUSES } }),
    PassType.findAll({ where: { eventId: { [Op.in]: ids }, status: { [Op.in]: PRICED_PASS_STATUSES } }, attributes: ['eventId', 'priceMinor', 'currency', 'quota', 'soldCount', 'reservedCount', 'status', 'allocated', 'applicationRequired'], raw: true }),
    EventInterest.findAll({ where: { eventId: { [Op.in]: ids } }, attributes: ['eventId'], include: [{ model: Interest, as: 'interest', required: true, where: { active: true }, attributes: ['id', 'key', 'name', 'sortOrder'] }] }),
    user ? Ticket.findAll({ where: { eventId: { [Op.in]: ids }, holderUserId: user.id, status: { [Op.in]: ACCESS_TICKET_STATUSES } }, attributes: ['eventId'], group: ['eventId'], raw: true }) : [],
  ]);
  const group = (rows, key) => rows.reduce((map, r) => map.set(r[key], [...(map.get(r[key]) || []), r]), new Map());
  return {
    organizations: new Map(organizations.map((o) => [o.id, o])),
    registered,
    booked,
    passes: group(passes, 'eventId'),
    interests: group(links, 'eventId'),
    mine: new Set(mine.map((t) => t.eventId)),
  };
}

function toCard(event, figures, { lang, user }) {
  const text = (v) => pick(v, lang, event.defaultLanguage).text;
  const registered = figures.registered.get(event.id) || 0;
  const booked = figures.booked.get(event.id) || 0;
  const pass = passFigures(event, figures.passes.get(event.id) || [], Math.max(registered, booked));
  const organizer = organizerCard(figures.organizations.get(event.organizationId), lang);
  const left = event.registrationCapacity === null ? null : Math.max(event.registrationCapacity - registered, 0);
  const interests = (figures.interests.get(event.id) || [])
    .map((l) => l.interest)
    .sort((a, b) => a.sortOrder - b.sortOrder || (a.key < b.key ? -1 : 1))
    .map((i) => ({ id: i.id, key: i.key, name: pick(i.name, lang, lang === 'ar' ? 'en' : 'ar').text }));
  return {
    id: event.id,
    slug: event.slug,
    name: text(event.name),
    shortDescription: text(event.shortDescription),
    type: event.type,
    status: event.status,
    registrationOpen: event.status === C.EVENT_STATUS.OPEN,
    startsAt: event.startsAt,
    endsAt: event.endsAt,
    timezone: event.timezone,
    city: event.city,
    country: event.country,
    /** Short venue label («مركز مصر للمعارض»). The event page replaces it with the venue object. */
    venue: event.venueSummary,
    venueSummary: event.venueSummary,
    coverImageUrl: event.coverImageUrl,
    logoUrl: event.logoUrl,
    organizer,
    organizerName: organizer ? organizer.name : null,
    currency: pass.currency,
    priceFromMinor: pass.priceMinor,
    /** Older name of `priceFromMinor`, kept for existing clients. */
    fromPriceMinor: pass.priceMinor,
    isFree: pass.priceMinor === 0,
    seatsRemaining: pass.remaining,
    /** Total seats behind `seatsRemaining` (pass quota / registration capacity) — «متبقٍ 340 من 800 مقعد». */
    seatsCapacity: pass.capacity,
    /** «788 حجزًا» on the trending card. */
    bookedCount: Math.max(registered, booked),
    soldOut: pass.soldOut,
    /** Registration-based figures of the organizer console, kept for existing clients. */
    seats: { left, capacity: event.registrationCapacity, level: seatsLevel(left, event.registrationCapacity) },
    languages: languagesOf(event.name),
    interests,
    /** null for a guest (unknown), otherwise whether the caller holds a valid ticket. */
    isBooked: user ? figures.mine.has(event.id) : null,
  };
}

/** Event cards in the order given. */
async function cards(events, { lang = 'en', user = null } = {}) {
  if (!events.length) return [];
  const figures = await loadFigures(events, user);
  return events.map((e) => toCard(e, figures, { lang, user }));
}

// ── Explore (M-08a) ─────────────────────────────────────────
/** `interest` is an interest id or key. Returns the id, or `false` when there is no such active interest. */
async function resolveInterestId(interest) {
  const row = await Interest.findOne({ where: { ...(isUuid(interest) ? { id: interest } : { key: String(interest).toLowerCase() }), active: true }, attributes: ['id'] });
  return row ? row.id : false;
}

/** Search text against the event's own texts in both languages, its city, venue label and published venues. */
function searchWhere(q) {
  const like = { [Op.iLike]: likePattern(q) };
  const json = (column, language) => sequelize.where(sequelize.literal(`"Event"."${column}"->>'${language}'`), like);
  const pattern = sequelize.escape(likePattern(q));
  return {
    [Op.or]: [
      json('name', 'en'), json('name', 'ar'),
      json('short_description', 'en'), json('short_description', 'ar'),
      json('description', 'en'), json('description', 'ar'),
      { city: like },
      { venueSummary: like },
      sequelize.literal(`EXISTS (SELECT 1 FROM venues v WHERE v.event_id = "Event"."id" AND v.status = '${C.CONTENT_STATUS.PUBLISHED}' AND (v.city ILIKE ${pattern} OR v.name->>'en' ILIKE ${pattern} OR v.name->>'ar' ILIKE ${pattern} OR v.address->>'en' ILIKE ${pattern} OR v.address->>'ar' ILIKE ${pattern}))`),
    ],
  };
}

const ORDERS = {
  soonest: () => [['startsAt', 'ASC'], ['id', 'ASC']],
  popular: () => [[sequelize.literal(SOLD_SQL), 'DESC'], ['startsAt', 'ASC'], ['id', 'ASC']],
  price_low: () => [sequelize.literal(`${PRICE_SQL} ASC NULLS LAST`), ['startsAt', 'ASC'], ['id', 'ASC']],
  /** Older `section=recommended`: most registrations first. */
  registered: () => [[sequelize.literal(REGISTERED_SQL), 'DESC'], ['startsAt', 'ASC'], ['id', 'ASC']],
};

/**
 * @param {object} query  q, city, interest, when | from / to, price, sort, organizerId, tz, lang — plus the older `section`, `month`
 * @returns {{ rows: object[], count: number }} `count` is the total across pages («24 فعالية»)
 */
async function list(query, { limit, offset }, user = null) {
  const lang = query.lang || 'en';
  const now = new Date();
  const and = visibleWhere();

  if (query.city) and.push({ city: { [Op.iLike]: query.city } });
  if (query.q) and.push(searchWhere(query.q));
  if (query.organizerId) and.push({ organizationId: query.organizerId });
  if (query.interest) {
    const interestId = await resolveInterestId(query.interest);
    if (!interestId) return { rows: [], count: 0 };
    and.push({ id: { [Op.in]: sequelize.literal(`(SELECT ei.event_id FROM event_interests ei WHERE ei.interest_id = ${sequelize.escape(interestId)})`) } });
  }
  if (query.price === 'free') and.push(sequelize.literal(`${PRICE_SQL} = 0`));
  if (query.price === 'paid') and.push(sequelize.literal(`${PRICE_SQL} > 0`));

  const timeZone = query.tz && validTimezone(query.tz) ? query.tz : DEFAULT_TIMEZONE;
  const range = whenRange(query.when, timeZone, now);
  if (query.from || query.to) {
    // explicit dates: every visible event that overlaps the range, past ones included
    if (query.from) and.push({ endsAt: { [Op.gte]: query.from } });
    if (query.to) and.push({ startsAt: { [Op.lte]: query.to } });
  } else if (range) {
    and.push({ startsAt: { [Op.lt]: range[1] }, endsAt: { [Op.gte]: new Date(Math.max(range[0].getTime(), now.getTime())) } });
  } else if (query.section === 'this_month' || query.month) {
    const [y, m] = query.month ? query.month.split('-').map(Number) : [now.getUTCFullYear(), now.getUTCMonth() + 1];
    and.push({ startsAt: { [Op.lt]: new Date(Date.UTC(y, m, 1)) }, endsAt: { [Op.gte]: new Date(Date.UTC(y, m - 1, 1)) } });
  } else {
    and.push({ endsAt: { [Op.gte]: now } }); // upcoming & running only
  }

  const order = (ORDERS[query.sort] || (query.section === 'recommended' ? ORDERS.registered : ORDERS.soonest))();
  const { rows, count } = await Event.findAndCountAll({ where: { [Op.and]: and }, order, limit, offset });
  return { count, rows: await cards(rows, { lang, user }) };
}

/** Visible events for a section (Home, organizer profile), already as cards. */
async function section({ where = [], order = 'soonest', limit = 10, lang, user = null, upcoming = true } = {}) {
  const rows = await Event.findAll({ where: { [Op.and]: [...(upcoming ? upcomingWhere() : visibleWhere()), ...where] }, order: ORDERS[order](), limit });
  return cards(rows, { lang, user });
}

// ── Event details (M-07) ────────────────────────────────────
const calendarUrl = (event) => `${config.appBaseUrl}/v1/events/${event.id}/calendar.ics`;
const shareUrl = (event) => `${config.appBaseUrl}/events/${event.slug}`;

const firstLetter = (user) => { const name = String(user.firstName || user.fullName || '').trim(); return name ? Array.from(name)[0].toUpperCase() : null; };

/** «حجز 788 شخصًا» + up to four faces. Only people shown on the attendee list are used, and only a letter and a photo. */
async function attendeesBlock(event, user) {
  const attendees = require('../networking/attendees.service');
  const [bookedCount, visible, listAvailable] = await Promise.all([
    Ticket.count({ where: { eventId: event.id, status: { [Op.in]: ACCESS_TICKET_STATUSES } } }),
    attendees.visibleIds(event.id),
    user ? hasEventAccess(user.id, event.id) : false,
  ]);
  const people = visible.size
    ? await User.findAll({ where: { id: { [Op.in]: [...visible] } }, attributes: ['firstName', 'fullName', 'avatarUrl'], order: [[sequelize.literal('avatar_url IS NULL'), 'ASC'], ['createdAt', 'ASC']], limit: 4 })
    : [];
  return { bookedCount, preview: people.map((u) => ({ initial: firstLetter(u), avatarUrl: u.avatarUrl || null })), listAvailable };
}

/** The next two published sessions (the first two of the programme once nothing is left), as the agenda's compact card. */
async function agendaBlock(event, lang) {
  const { briefCard } = require('../agenda/attendee.service');
  const where = { eventId: event.id, status: C.SESSION_STATUS.PUBLISHED };
  const [sessionCount, upcoming, bounds] = await Promise.all([
    Session.count({ where }),
    Session.findAll({ where: { ...where, endsAt: { [Op.gte]: new Date() } }, order: [['startsAt', 'ASC'], ['id', 'ASC']], limit: 2 }),
    Session.findAll({ where, attributes: ['startsAt', 'endsAt'], raw: true }),
  ]);
  const sessions = upcoming.length ? upcoming : await Session.findAll({ where, order: [['startsAt', 'ASC'], ['id', 'ASC']], limit: 2 });
  const [rooms, types] = await Promise.all([
    Room.findAll({ where: { eventId: event.id, id: { [Op.in]: sessions.map((s) => s.roomId).filter(Boolean) } }, include: [{ association: 'zone' }] }),
    SessionType.findAll({ where: { eventId: event.id, id: { [Op.in]: sessions.map((s) => s.sessionTypeId).filter(Boolean) } } }),
  ]);
  const ref = { rooms: new Map(rooms.map((r) => [r.id, r])), types: new Map(types.map((t) => [t.id, t])), tracks: new Map() };
  const preview = sessions.map((s) => { const { inMyAgenda, ...card } = briefCard(event, lang, ref, s, false); return card; });
  return { sessionCount, preview, bounds };
}

async function speakersBlock(event, lang) {
  const where = { eventId: event.id, status: C.CONTENT_STATUS.PUBLISHED };
  const text = (v) => pick(v, lang, event.defaultLanguage).text;
  const { rows, count } = await Speaker.findAndCountAll({ where, order: [['createdAt', 'ASC'], ['id', 'ASC']], limit: 4 });
  // `email` and the linked account are private (EV-002): never part of an attendee payload
  return { speakerCount: count, speakers: rows.map((s) => ({ id: s.id, fullName: text(s.fullName), title: text(s.title), company: s.company, role: s.role, photoUrl: s.photoUrl })) };
}

async function sponsorsBlock(event, lang) {
  const rows = await Partner.findAll({ where: { eventId: event.id, status: C.CONTENT_STATUS.PUBLISHED, kind: C.PARTNER_KIND.SPONSOR }, order: [['tier', 'ASC'], ['createdAt', 'ASC']] });
  return rows.map((p) => ({ id: p.id, name: pick(p.name, lang, event.defaultLanguage).text, logoUrl: p.logoUrl, tier: p.tier }));
}

/** «3 أيام · من 9:00 ص إلى 6:00 م»: daily hours come from the published sessions, else from the event's own start / end. */
function scheduleBlock(event, bounds) {
  const { eventDays } = require('../agenda/schedule');
  const starts = bounds.map((b) => localTime(b.startsAt, event.timezone)).sort();
  const ends = bounds.map((b) => localTime(b.endsAt, event.timezone)).sort();
  return {
    days: eventDays(event).length,
    startsAt: event.startsAt,
    endsAt: event.endsAt,
    timezone: event.timezone,
    dailyStart: starts.length ? starts[0] : localTime(event.startsAt, event.timezone),
    dailyEnd: ends.length ? ends[ends.length - 1] : localTime(event.endsAt, event.timezone),
  };
}

/** What the caller already has for this event — drives the CTA («احجز» / «تذكرتي» / «أكمل الدفع»). null for guests. */
async function myBooking(event, user) {
  if (!user) return null;
  const now = new Date();
  const [tickets, pending, volunteer] = await Promise.all([
    Ticket.findAll({ where: { eventId: event.id, holderUserId: user.id, status: { [Op.in]: ACCESS_TICKET_STATUSES } }, attributes: ['id'], order: [['position', 'ASC'], ['createdAt', 'ASC']] }),
    Order.findOne({ where: { eventId: event.id, buyerUserId: user.id, status: C.ORDER_STATUS.PENDING, [Op.or]: [{ expiresAt: null }, { expiresAt: { [Op.gt]: now } }] }, order: [['createdAt', 'DESC']] }),
    isVolunteer(user.id, event.id),
  ]);
  return {
    hasTicket: tickets.length > 0,
    ticketIds: tickets.map((t) => t.id),
    pendingOrder: pending ? { id: pending.id, number: `TX-${pending.orderNumber}`, paymentDueAt: pending.paymentDueAt } : null,
    isVolunteer: volunteer,
  };
}

async function detail(event, lang, user = null) {
  const volunteering = require('../volunteering/opportunities.service');
  const text = (v) => pick(v, lang, event.defaultLanguage).text;
  const [figures, tracks, venues, attendees, agenda, speakers, sponsors, opportunities, booking] = await Promise.all([
    loadFigures([event], user),
    Track.findAll({ where: { eventId: event.id }, order: [['sortOrder', 'ASC']] }),
    Venue.findAll({ where: { eventId: event.id, status: C.CONTENT_STATUS.PUBLISHED }, order: [['sortOrder', 'ASC'], ['createdAt', 'ASC']] }),
    attendeesBlock(event, user),
    agendaBlock(event, lang),
    speakersBlock(event, lang),
    sponsorsBlock(event, lang),
    volunteering.listOpen({ user, lang, eventId: event.id, limit: 5 }),
    myBooking(event, user),
  ]);
  const goals = (event.goals && (event.goals[lang] && event.goals[lang].length ? event.goals[lang] : event.goals[event.defaultLanguage] || event.goals.en || event.goals.ar)) || [];
  const venueCard = (v) => ({ id: v.id, name: text(v.name), address: text(v.address), city: v.city, latitude: v.latitude, longitude: v.longitude, mapUrl: v.mapUrl });
  const card = toCard(event, figures, { lang, user });
  const pass = passFigures(event, figures.passes.get(event.id) || [], Math.max(figures.registered.get(event.id) || 0, figures.booked.get(event.id) || 0));

  return {
    ...card,
    description: text(event.description),
    goals,
    schedule: scheduleBlock(event, agenda.bounds),
    venue: venues.length ? venueCard(venues[0]) : null,
    venues: venues.map(venueCard),
    /** `left` / `level` are the older registration-based figures; `capacity`, `remaining`, `soldOut` follow the tickets on sale. */
    seats: { ...card.seats, capacity: pass.capacity, remaining: pass.remaining, soldOut: pass.soldOut },
    priceFrom: { amountMinor: card.priceFromMinor, currency: card.currency, isFree: card.isFree },
    attendees,
    agendaPreview: agenda.preview,
    sessionCount: agenda.sessionCount,
    speakers: speakers.speakers,
    speakerCount: speakers.speakerCount,
    sponsors,
    volunteering: opportunities,
    myBooking: booking,
    calendarUrl: calendarUrl(event),
    shareUrl: shareUrl(event),
    legal: Object.fromEntries(Object.entries(event.legalNotices || {}).map(([k, v]) => [k, pick(v, lang, event.defaultLanguage).text])),
    tracks: tracks.map((t) => ({ id: t.id, name: text(t.name), color: t.color })),
    brand: event.brand,
  };
}

module.exports = {
  VISIBLE_STATUSES, DEFAULT_TIMEZONE, SOLD_SQL,
  visibleWhere, upcomingWhere, validTimezone, whenRange, daysUntil, phaseOf, localTime,
  seatsLevel, organizerCard, cards, list, section, detail, calendarUrl, shareUrl, resolveInterestId,
};
