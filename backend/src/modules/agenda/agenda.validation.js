'use strict';

const { z } = require('zod');
const { i18nString, i18nStringOptional } = require('../../shared/i18n');
const C = require('../../shared/constants');

const uuid = z.string().uuid();
const date = z.coerce.date();

const speakerRef = z.object({ speakerId: uuid, role: z.enum(C.values(C.SESSION_SPEAKER_ROLE)).default('speaker') });

const sessionFields = {
  title: i18nString(300),
  description: i18nStringOptional(5000),
  startsAt: date,
  endsAt: date,
  trackId: uuid.nullable(),
  roomId: uuid.nullable(),
  sessionTypeId: uuid.nullable(),
  capacity: z.number().int().min(0).max(1_000_000).nullable(),
  bookingRule: z.enum(C.values(C.BOOKING_RULE)),
  accessGroup: z.string().trim().max(60).nullable(),
  accessNote: i18nStringOptional(500),
  language: z.string().trim().max(10).nullable(),
  tags: z.array(z.string().trim().max(40)).max(20),
  speakers: z.array(speakerRef).max(30),
};

const createSession = z.object({ ...sessionFields }).partial().required({ title: true, startsAt: true, endsAt: true });
const updateSession = z.object({ ...sessionFields }).partial();

const listSessions = z.object({
  trackId: uuid.optional(),
  roomId: uuid.optional(),
  type: z.string().max(60).optional(),
  access: z.string().max(60).optional(), // access group key
  status: z.enum(C.values(C.SESSION_STATUS)).optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  q: z.string().trim().max(120).optional(),
  sort: z.enum(['startsAt', 'title', 'status', 'capacity', 'bookedCount']).default('startsAt'),
  dir: z.enum(['asc', 'desc']).default('asc'),
}).passthrough();

const gridQuery = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  trackId: uuid.optional(),
  type: z.string().max(60).optional(),
  status: z.enum(C.values(C.SESSION_STATUS)).optional(),
});

const cancelSession = z.object({ reason: z.string().trim().min(1).max(300) });

const sessionType = z.object({
  key: z.string().trim().toLowerCase().regex(/^[a-z0-9_]+$/).max(40),
  name: i18nString(80),
  defaultBookingRule: z.enum(C.values(C.BOOKING_RULE)),
  color: z.string().trim().max(20).nullable(),
});
const createSessionType = sessionType.partial({ defaultBookingRule: true, color: true });
const updateSessionType = sessionType.omit({ key: true }).partial();

const publicAgenda = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  /** M-11b day chips: 1-based day of the event (event timezone). */
  day: z.coerce.number().int().min(1).max(60).optional(),
  typeId: uuid.optional(),
  trackId: uuid.optional(),
  speakerId: uuid.optional(),
  roomId: uuid.optional(),
  type: z.string().max(60).optional(),
  eligible: z.enum(['true', 'false']).optional(),
  q: z.string().trim().max(120).optional(),
}).passthrough();

module.exports = { createSession, updateSession, listSessions, gridQuery, cancelSession, createSessionType, updateSessionType, publicAgenda, uuid };
