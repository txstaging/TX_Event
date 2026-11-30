'use strict';

const { z } = require('zod');
const { i18nString, i18nStringOptional } = require('../../shared/i18n');
const C = require('../../shared/constants');

const timezone = z.string().max(60).refine((tz) => {
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; }
}, 'Unknown IANA time zone (e.g. Africa/Cairo)');

const lang = z.enum(['en', 'ar']);
const isoDate = z.coerce.date();
const url = z.string().url().max(500);
const goals = z.object({ en: z.array(z.string().max(300)).max(20).optional(), ar: z.array(z.string().max(300)).max(20).optional() });

const eventBody = {
  name: i18nString(200),
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'lowercase letters, digits and dashes').min(3).max(120),
  shortDescription: i18nStringOptional(300),
  description: i18nStringOptional(5000),
  goals,
  type: z.enum(C.values(C.EVENT_TYPE)),
  startsAt: isoDate,
  endsAt: isoDate,
  timezone,
  defaultLanguage: lang,
  fallbackLanguage: lang,
  currency: z.string().trim().toUpperCase().length(3),
  city: z.string().trim().max(100),
  country: z.string().trim().toUpperCase().length(2),
  venueSummary: z.string().trim().max(200),
  registrationCapacity: z.number().int().min(1).max(10_000_000).nullable(),
  coverImageUrl: url.nullable(),
  logoUrl: url.nullable(),
  appIconUrl: url.nullable(),
  brand: z.record(z.any()),
  legalNotices: z.record(z.any()),
  reEntryPolicy: z.enum(['single', 'multiple']),
  settings: z.record(z.any()),
  /** What the event is about (Explore filter, Home «يناسب اهتمامك»). The list replaces the previous tags; at most 5. */
  interestIds: z.array(z.string().uuid()).max(5),
};

const createEvent = z
  .object({ ...eventBody, organizationId: z.string().uuid().optional() })
  .partial()
  .required({ name: true, startsAt: true, endsAt: true })
  .superRefine((v, ctx) => {
    if (v.endsAt <= v.startsAt) ctx.addIssue({ code: 'custom', path: ['endsAt'], message: 'End must be after start' });
  });

const updateEvent = z.object(eventBody).partial();

const listEvents = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.string().optional(), // comma separated
  city: z.string().optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  organizationId: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});

const changeStatus = z.object({ to: z.enum(C.values(C.EVENT_STATUS)), note: z.string().max(300).optional() });

/** Venue map (M-11f): entrance gates of a venue and the walking time from each gate to a room. */
const gateCode = z.string().trim().min(1).max(20);
const gates = z
  .array(z.object({ code: gateCode, name: i18nString(80), floorLabel: z.string().trim().max(40).nullable().optional() }))
  .max(30)
  .refine((list) => new Set(list.map((g) => g.code.toLowerCase())).size === list.length, { message: 'Gate codes must be unique within a venue' });
const walkingMinutesFromGate = z.record(gateCode, z.number().int().min(0).max(240)).refine((m) => Object.keys(m).length <= 30, { message: 'Too many gates' });

const venue = {
  gates,
  name: i18nString(200),
  city: z.string().max(100).nullable(),
  address: i18nStringOptional(300),
  floors: z.number().int().min(1).max(200),
  mapUrl: url.nullable(),
  latitude: z.string().max(32).nullable(),
  longitude: z.string().max(32).nullable(),
  accessibilityNotes: i18nStringOptional(1000),
  sortOrder: z.number().int().min(0),
  status: z.enum(C.values(C.CONTENT_STATUS)),
};
const createVenue = z.object(venue).partial().required({ name: true });
const updateVenue = z.object(venue).partial();

const zone = { code: z.string().trim().min(1).max(20), name: i18nString(120), floor: z.string().max(40).nullable(), sortOrder: z.number().int().min(0) };
const createZone = z.object(zone).partial().required({ code: true, name: true });
const updateZone = z.object(zone).partial();

const room = { name: i18nString(120), zoneId: z.string().uuid().nullable(), venueId: z.string().uuid(), capacity: z.number().int().min(1).max(1_000_000).nullable(), floorLabel: z.string().max(40).nullable(), walkingMinutesFromGate, sortOrder: z.number().int().min(0) };
const createRoom = z.object(room).partial().required({ name: true, venueId: true });
const updateRoom = z.object(room).partial();

const track = { name: i18nString(120), color: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable(), sortOrder: z.number().int().min(0) };
const createTrack = z.object(track).partial().required({ name: true });
const updateTrack = z.object(track).partial();

/** Explore (M-08a). `section` / `month` are the older filters and keep working. */
const publicList = z.object({
  q: z.string().trim().max(100).optional(),
  city: z.string().trim().max(100).optional(),
  /** interest id or key */
  interest: z.string().trim().min(1).max(60).optional(),
  when: z.enum(['today', 'this_week', 'this_month', 'next_month']).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  /** IANA zone used for `when` (default Africa/Cairo) */
  tz: timezone.optional(),
  price: z.enum(['free', 'paid']).optional(),
  sort: z.enum(['soonest', 'popular', 'price_low']).optional(),
  organizerId: z.string().uuid().optional(),
  section: z.enum(['recommended', 'this_month', 'upcoming']).optional(),
  month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
  lang: lang.optional(),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(50).optional(),
});

const langQuery = z.object({ lang: lang.optional() }).passthrough();

module.exports = {
  langQuery,
  createEvent, updateEvent, listEvents, changeStatus, createVenue, updateVenue, createZone, updateZone, createRoom, updateRoom, createTrack, updateTrack, publicList };
