'use strict';

/** zod schemas for the signed-in person's own account (mobile M-03, M-14). */
const { z } = require('zod');
const { NOTIFICATION_PREF, SOCIAL_PROVIDER, values } = require('../../shared/constants');

const language = z.enum(['en', 'ar']);
/** Optional text that the app may clear by sending "" or null. */
const text = (max) => z.string().trim().max(max).nullable().transform((v) => (v === '' ? null : v));
const name = z.string().trim().min(1).max(80);
/** http(s) only — `z.string().url()` alone would also accept `javascript:` and friends. */
const imageUrl = z.string().trim().url().max(500).regex(/^https?:\/\//i, 'Must be an http(s) URL');

const updateMe = z
  .object({
    firstName: name,
    lastName: name,
    /** Legacy single-field name; `firstName` + `lastName` win when both styles are sent. */
    fullName: z.string().trim().min(1).max(160),
    jobTitle: text(160),
    /** Legacy alias of `jobTitle`. */
    headline: text(160),
    company: text(160),
    bio: text(160),
    phone: text(40),
    avatarUrl: imageUrl.nullable(),
    preferredLanguage: language,
  })
  .partial();

const socialParams = z.object({ provider: z.string().trim().toLowerCase().max(40) });
const socialLogin = z.object({
  idToken: z.string().min(20).max(8192),
  firstName: name.optional(),
  lastName: name.optional(),
  language: language.optional(),
  deviceLabel: z.string().max(120).optional(),
});

const visibility = z
  .object({
    attendeeListVisible: z.boolean().optional(),
    events: z.array(z.object({ eventId: z.string().uuid(), visible: z.boolean() })).max(200).optional(),
  })
  .refine((v) => v.attendeeListVisible !== undefined || (v.events && v.events.length > 0), { message: 'Send attendeeListVisible and/or events[]' });

const notificationPrefs = z.object({
  preferences: z.array(z.object({ key: z.enum(values(NOTIFICATION_PREF)), enabled: z.boolean() })).min(1).max(values(NOTIFICATION_PREF).length * 2),
});

const deleteAccount = z.object({ confirm: z.literal(true, { errorMap: () => ({ message: 'Send confirm: true to delete the account permanently' }) }) });

module.exports = { updateMe, socialParams, socialLogin, visibility, notificationPrefs, deleteAccount, SOCIAL_PROVIDERS: values(SOCIAL_PROVIDER) };
