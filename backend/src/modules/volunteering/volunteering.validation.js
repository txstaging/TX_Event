'use strict';

const { z } = require('zod');
const C = require('../../shared/constants');
const { i18nString, i18nStringOptional } = require('../../shared/i18n');

const uuid = z.string().uuid();
const page = { page: z.coerce.number().int().min(1).optional(), pageSize: z.coerce.number().int().min(1).max(100).optional() };
const lang = z.enum(['en', 'ar']).optional();

// ── Attendee ────────────────────────────────────────────────
const publicList = z.object({
  city: z.string().trim().min(1).max(100).optional(),
  organizerId: uuid.optional(),
  eventId: uuid.optional(),
  lang,
  ...page,
});

/** M-17b. Name and e-mail come from the account; `consent` must be ticked. */
const apply = z.object({
  phone: z.string().trim().regex(/^\+?[0-9][0-9 ()-]{5,22}[0-9]$/, 'Enter a valid phone number'),
  roleId: uuid,
  motivation: z.string().trim().max(500).optional().nullable(),
  consent: z.literal(true, { errorMap: () => ({ message: 'You must accept the volunteering rules and sharing your name and phone with the organizer' }) }),
});

const myList = z.object({ status: z.string().optional(), eventId: uuid.optional(), lang, ...page });

// ── Organizer ───────────────────────────────────────────────
const role = z.object({
  id: uuid.optional(),
  name: i18nString(120),
  capacity: z.number().int().min(1).max(10000),
  sortOrder: z.number().int().min(0).max(100000).optional(),
});

const fields = {
  title: i18nString(200),
  description: i18nStringOptional(4000),
  shiftStartsAt: z.coerce.date(),
  shiftEndsAt: z.coerce.date(),
  applicationDeadline: z.coerce.date(),
  venueName: i18nStringOptional(200),
  city: z.string().trim().max(100).nullable(),
  perks: z.array(i18nString(120)).max(12),
  respondWithinDays: z.number().int().min(1).max(60),
  gate: i18nStringOptional(120),
  reportAt: z.coerce.date().nullable(),
};

const opportunityCreate = z.object({
  title: fields.title,
  description: fields.description.optional(),
  shiftStartsAt: fields.shiftStartsAt,
  shiftEndsAt: fields.shiftEndsAt,
  applicationDeadline: fields.applicationDeadline,
  venueName: fields.venueName.optional(),
  city: fields.city.optional(),
  perks: fields.perks.optional(),
  respondWithinDays: fields.respondWithinDays.optional(),
  gate: fields.gate.optional(),
  reportAt: fields.reportAt.optional(),
  roles: z.array(role.omit({ id: true })).min(1).max(30),
});

/** `roles`, when sent, is the full list: items with `id` are updated, items without are created, missing ones are deleted. */
const opportunityUpdate = z.object({
  ...Object.fromEntries(Object.entries(fields).map(([k, schema]) => [k, schema.optional()])),
  roles: z.array(role).min(1).max(30).optional(),
});

const opportunityList = z.object({ status: z.enum(C.values(C.VOLUNTEER_OPPORTUNITY_STATUS)).optional(), ...page });

const applicationList = z.object({
  opportunityId: uuid.optional(),
  roleId: uuid.optional(),
  status: z.string().optional(), // comma separated
  q: z.string().trim().max(100).optional(),
  page: page.page,
  pageSize: z.coerce.number().int().min(1).max(200).optional(),
});

const accept = z.object({ roleId: uuid.optional() });

const reject = z.object({
  reasonCode: z.enum(C.values(C.VOLUNTEER_REJECT_REASON)),
  message: z.string().trim().max(500).optional().nullable(),
});

module.exports = { publicList, apply, myList, opportunityCreate, opportunityUpdate, opportunityList, applicationList, accept, reject };
