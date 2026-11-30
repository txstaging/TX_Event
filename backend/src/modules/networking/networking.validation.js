'use strict';

const { z } = require('zod');
const { i18nString } = require('../../shared/i18n');

const uuid = z.string().uuid();
const tag = z.string().trim().min(1).max(60);
const tags = (max = 20) => z.array(tag).max(max);
const optText = (max) => z.string().trim().max(max).nullable().optional();

const ROLES = ['founder', 'investor', 'mentor', 'buyer', 'supplier', 'other'];

const eventQuery = z.object({ eventId: uuid });

const profile = z.object({
  displayName: z.string().trim().min(1).max(160).optional(),
  company: optText(160),
  jobTitle: optText(160),
  networkingRole: z.enum(ROLES).nullable().optional(),
  sectors: tags().optional(),
  goals: tags().optional(),
  interests: tags().optional(),
  stage: optText(40),
  geography: optText(80),
  languages: tags(10).optional(),
  bio: optText(1000),
  visibility: z.enum(['visible', 'hidden']).optional(),
  photoUrl: z.string().url().max(500).nullable().optional(),
  sharedContact: z.object({ email: z.boolean().optional(), phone: z.boolean().optional() }).optional(),
});

const availability = z.object({
  slots: z.array(z.object({ startsAt: z.coerce.date(), endsAt: z.coerce.date() })).max(100),
});

const people = z.object({
  lang: z.enum(['en', 'ar']).optional(),
  q: z.string().trim().max(100).optional(),
  sector: z.string().trim().max(60).optional(),
  role: z.enum(ROLES).optional(),
  interest: z.string().trim().max(60).optional(),
  language: z.string().trim().max(30).optional(),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});

/** M-11g attendee list / suggestions */
const attendees = z.object({
  lang: z.enum(['en', 'ar']).optional(),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});
const suggestedAttendees = z.object({ lang: z.enum(['en', 'ar']).optional(), limit: z.coerce.number().int().min(1).max(20).optional() });

const matchesQuery = z.object({
  eventId: uuid,
  lang: z.enum(['en', 'ar']).optional(),
  mode: z.enum(['ranked', 'browse']).optional(),
  sector: z.string().trim().max(60).optional(),
  interest: z.string().trim().max(60).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
});

const blockBody = z.object({ userId: uuid, eventId: uuid.optional(), reason: z.string().trim().max(200).optional() });

const meetingCreate = z.object({
  eventId: uuid,
  recipientId: uuid,
  startsAt: z.coerce.date(),
  endsAt: z.coerce.date(),
  meetingType: z.string().trim().min(1).max(60),
  message: z.string().trim().max(500).optional(),
  resourceId: uuid.optional(),
  source: z.enum(['manual', 'ai_match']).optional(),
});

const meetingAction = z.object({
  action: z.enum(['accept', 'decline', 'cancel', 'complete', 'no_show']),
  resourceId: uuid.nullable().optional(),
});

const meetingList = z.object({
  eventId: uuid,
  status: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});

const feedback = z.object({
  rating: z.number().int().min(1).max(5).optional(),
  attended: z.boolean().optional(),
  note: z.string().trim().max(500).optional(),
});

// ── Organizer ───────────────────────────────────────────────
const weightKeys = ['objectives', 'roles', 'interests', 'sector', 'stage', 'language'];
const weights = z.object(Object.fromEntries(weightKeys.map((k) => [k, z.number().int().min(0).max(100)]))).strict();

const policy = z.object({
  enabled: z.boolean().optional(),
  eligibility: z
    .array(z.object({ passTypeId: uuid, discoverable: z.boolean(), canRequestMeetings: z.boolean(), canBeSuggested: z.boolean() }))
    .max(50)
    .optional(),
  meetingTypes: z
    .array(z.object({ key: z.string().trim().min(1).max(40), label: i18nString(80), durationMinutes: z.number().int().min(5).max(480) }))
    .max(20)
    .optional(),
  weights: weights.optional(),
  diversity: z
    .object({
      maxSameReasonShare: z.number().min(0.1).max(1).optional(),
      recencyBoostHours: z.number().int().min(0).max(720).optional(),
      maxIdenticalScore: z.number().int().min(1).max(50).optional(),
    })
    .optional(),
});

const workingHours = z
  .array(z.object({ day: z.number().int().min(1).max(31).optional(), from: z.string().regex(/^\d{2}:\d{2}$/), to: z.string().regex(/^\d{2}:\d{2}$/) }))
  .max(31);

const resourceBase = {
  name: z.string().trim().min(1).max(120),
  kind: z.enum(['table', 'room', 'online']),
  capacity: z.number().int().min(1).max(500),
  workingHours,
  active: z.boolean(),
};
const resourceCreate = z.object(resourceBase).partial({ kind: true, capacity: true, workingHours: true, active: true });
const resourceUpdate = z.object(resourceBase).partial();

const analyticsQuery = z.object({ from: z.coerce.date().optional(), to: z.coerce.date().optional() });

module.exports = {
  uuid, eventQuery, profile, availability, people, attendees, suggestedAttendees, matchesQuery, blockBody, meetingCreate, meetingAction, meetingList, feedback,
  policy, weightKeys, resourceCreate, resourceUpdate, analyticsQuery,
};
