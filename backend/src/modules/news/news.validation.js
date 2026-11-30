'use strict';

const { z } = require('zod');
const C = require('../../shared/constants');
const { i18nString, i18nStringOptional } = require('../../shared/i18n');

const SOURCE_TYPES = ['official', 'session_record', 'speaker_record', 'external'];
const LINKED_TYPES = ['session', 'speaker', 'partner', 'event'];

/** NH-003: everyone, or holders of specific pass types. */
const audience = z.union([
  z.object({ all: z.literal(true) }),
  z.object({ passTypeIds: z.array(z.string().uuid()).min(1).max(50) }),
]);

const fields = {
  feed: z.enum(Object.values(C.NEWS_FEED)),
  type: z.enum(Object.values(C.NEWS_TYPE)),
  category: z.string().trim().max(60).nullable(),
  title: i18nString(200),
  excerpt: i18nStringOptional(500),
  body: i18nStringOptional(10000),
  audience,
  scheduledAt: z.string().datetime().nullable(),
  sourceType: z.enum(SOURCE_TYPES),
  sourceUrl: z.string().trim().url().max(1000).nullable(),
  sourceName: z.string().trim().max(160).nullable(),
  originalPublishedAt: z.string().datetime().nullable(),
  linkedRecordType: z.enum(LINKED_TYPES).nullable(),
  linkedRecordId: z.string().uuid().nullable(),
  isUrgent: z.boolean(),
  aiDisclosed: z.boolean(),
  tags: z.array(z.string().trim().max(40)).max(10),
  sponsorPartnerId: z.string().uuid().nullable(),
};

const createNews = z.object({ ...fields, feed: fields.feed.default('event_news'), type: fields.type.default('announcement') }).partial({
  category: true, excerpt: true, body: true, audience: true, scheduledAt: true, sourceType: true, sourceUrl: true, sourceName: true,
  originalPublishedAt: true, linkedRecordType: true, linkedRecordId: true, isUrgent: true, aiDisclosed: true, tags: true, sponsorPartnerId: true,
});

const updateNews = z.object(fields).partial();

const listNews = z.object({
  page: z.string().optional(),
  pageSize: z.string().optional(),
  status: z.enum(Object.values(C.NEWS_STATUS)).optional(),
  type: z.enum(Object.values(C.NEWS_TYPE)).optional(),
  category: z.string().max(60).optional(),
  language: z.enum(['en', 'ar']).optional(),
  feed: z.enum(Object.values(C.NEWS_FEED)).optional(),
  q: z.string().max(100).optional(),
});

const note = z.object({ note: z.string().trim().max(500).optional() });
const schedule = z.object({ scheduledAt: z.string().datetime() });
const retract = z.object({ reason: z.string().trim().min(3).max(300) });
const correct = z.object({
  title: fields.title.optional(),
  excerpt: fields.excerpt.optional(),
  body: fields.body.optional(),
  note: z.string().trim().min(3).max(300),
});

const enrich = z.object({ tasks: z.array(z.enum(['summary', 'tags', 'translate'])).min(1).max(3) });
const enrichAlias = enrich.extend({ eventId: z.string().uuid(), newsItemId: z.string().uuid() });
const insert = z.object({ fields: z.array(z.enum(['excerpt', 'tags', 'translation'])).min(1) });

const feedQuery = z.object({
  page: z.string().optional(),
  pageSize: z.string().optional(),
  feed: z.enum(Object.values(C.NEWS_FEED)).optional(),
  filter: z.enum(['official', 'sessions', 'sponsors', 'industry']).optional(),
  lang: z.enum(['en', 'ar']).optional(),
});

// ── platform editorial news (M-13a/b) ────────────────────────────────────────────────────
const platformFields = {
  title: fields.title,
  excerpt: fields.excerpt,
  body: fields.body,
  categoryKey: z.string().trim().min(1).max(60),
  relatedEventId: z.string().uuid().nullable(),
  /** Editor's one-liner under the related event («لقاءات مباشرة مع المستثمرين»). */
  relatedEventNote: i18nStringOptional(160),
  /** Leave empty to have it computed from the article text. */
  readMinutes: z.number().int().min(1).max(120).nullable(),
  featured: z.boolean(),
  imageUrl: z.string().trim().url().max(500).nullable(),
  /** Defaults to «فريق تحرير TX». */
  authorLabel: z.string().trim().max(160).nullable(),
  tags: fields.tags,
};
const createPlatformNews = z.object(platformFields).partial().required({ title: true, categoryKey: true });
const updatePlatformNews = z.object(platformFields).partial();
const listPlatformNews = z.object({
  page: z.string().optional(),
  pageSize: z.string().optional(),
  status: z.enum(Object.values(C.NEWS_STATUS)).optional(),
  categoryKey: z.string().max(60).optional(),
  language: z.enum(['en', 'ar']).optional(),
  q: z.string().max(100).optional(),
});
const feature = z.object({ featured: z.boolean() });

const categoryKey = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{0,58}[a-z0-9]$|^[a-z0-9]$/, 'Use lower-case letters, digits and dashes');
const createCategory = z.object({ key: categoryKey, name: i18nString(60), sortOrder: z.number().int().min(0).max(1000).optional(), active: z.boolean().optional() });
const updateCategory = z.object({ name: i18nString(60), sortOrder: z.number().int().min(0).max(1000), active: z.boolean() }).partial();

const platformFeedQuery = z.object({
  page: z.string().optional(),
  pageSize: z.string().optional(),
  category: z.string().trim().max(60).optional(),
  lang: z.enum(['en', 'ar']).optional(),
});

module.exports = {
  createNews, updateNews, listNews, note, schedule, retract, correct, enrich, enrichAlias, insert, feedQuery,
  createPlatformNews, updatePlatformNews, listPlatformNews, feature, createCategory, updateCategory, platformFeedQuery,
};
