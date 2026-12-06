'use strict';

const { z } = require('zod');
const C = require('../../shared/constants');
const { i18nString, i18nStringOptional } = require('../../shared/i18n');

const values = (o) => Object.values(o);
const lang = z.enum(['en', 'ar']).optional();
const paging = { page: z.coerce.number().int().min(1).optional(), pageSize: z.coerce.number().int().min(1).max(100).optional(), lang };
const url = z.string().trim().url().max(500);
const flag = z.enum(['true', 'false']).transform((v) => v === 'true');

// ── Attendee ────────────────────────────────────────────────
const list = z.object({
  scope: z.enum(['mine', 'discover']).default('mine'),
  q: z.string().trim().max(100).optional(),
  /** Interest id or key. */
  interest: z.string().trim().min(1).max(60).optional(),
  ...paging,
});

const suggested = z.object({ limit: z.coerce.number().int().min(1).max(20).default(5), lang });

const posts = z.object({ type: z.enum(values(C.COMMUNITY_POST_TYPE)).optional(), sort: z.enum(['latest', 'top']).default('latest'), ...paging });
const comments = z.object({ ...paging });

const createPost = z.object({
  type: z.enum(C.COMMUNITY_MEMBER_POST_TYPES).default(C.COMMUNITY_POST_TYPE.POST),
  body: z.string().trim().min(1).max(1000),
  imageUrl: url.optional().nullable(),
  linkedEventId: z.string().uuid().optional().nullable(),
});

const createComment = z.object({
  body: z.string().trim().min(1).max(500),
  parentId: z.string().uuid().optional().nullable(),
});

const report = z.object({
  reason: z.enum(values(C.COMMUNITY_REPORT_REASON)),
  note: z.string().trim().max(500).optional().nullable(),
});

/** A message id or an ISO time. */
const cursor = z.string().trim().refine((v) => z.string().uuid().safeParse(v).success || !Number.isNaN(Date.parse(v)), { message: 'Must be a message id or an ISO date-time' });
const messages = z
  .object({ before: cursor.optional(), after: cursor.optional(), limit: z.coerce.number().int().min(1).max(100).default(30), lang })
  .refine((v) => !(v.before && v.after), { message: 'Use either `before` or `after`, not both', path: ['after'] });

const sendMessage = z.object({ body: z.string().trim().min(1).max(1000) });

// ── Organizer: event group posts ────────────────────────────
const groupPosts = z.object({
  status: z.enum([C.COMMUNITY_CONTENT_STATUS.VISIBLE, C.COMMUNITY_CONTENT_STATUS.HIDDEN]).optional(),
  pinned: flag.optional(),
  fromOrganizer: flag.optional(),
  ...paging,
});

const groupPostFields = {
  type: z.enum(values(C.COMMUNITY_POST_TYPE)),
  body: z.string().trim().min(1).max(1000),
  imageUrl: url.nullable(),
  linkedEventId: z.string().uuid().nullable(),
};

const createGroupPost = z.object({
  type: groupPostFields.type.default(C.COMMUNITY_POST_TYPE.ANNOUNCEMENT),
  body: groupPostFields.body,
  imageUrl: groupPostFields.imageUrl.optional(),
  linkedEventId: groupPostFields.linkedEventId.optional(),
  pinned: z.boolean().default(false),
});

const updateGroupPost = z
  .object({
    type: groupPostFields.type.optional(),
    body: groupPostFields.body.optional(),
    imageUrl: groupPostFields.imageUrl.optional(),
    linkedEventId: groupPostFields.linkedEventId.optional(),
    pinned: z.boolean().optional(),
    hidden: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update' });

// ── Platform: TX communities & moderation ───────────────────
const communityFields = {
  name: i18nString(120),
  tagline: i18nStringOptional(160),
  description: i18nStringOptional(2000),
  rules: z.array(i18nString(300)).max(20),
  imageUrl: url.nullable(),
  interestIds: z.array(z.string().uuid()).max(30),
  official: z.boolean(),
  featured: z.boolean(),
  status: z.enum(values(C.COMMUNITY_STATUS)),
};

const createCommunity = z.object({
  name: communityFields.name,
  tagline: communityFields.tagline.default({}),
  description: communityFields.description.default({}),
  rules: communityFields.rules.default([]),
  imageUrl: communityFields.imageUrl.optional(),
  interestIds: communityFields.interestIds.default([]),
  official: communityFields.official.default(true),
  featured: communityFields.featured.default(false),
  status: communityFields.status.default(C.COMMUNITY_STATUS.ACTIVE),
});

const updateCommunity = z
  .object(Object.fromEntries(Object.entries(communityFields).map(([k, schema]) => [k, schema.optional()])))
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update' });

const platformCommunities = z.object({ q: z.string().trim().max(100).optional(), status: z.enum(values(C.COMMUNITY_STATUS)).optional(), ...paging });

const reports = z.object({
  status: z.enum(values(C.COMMUNITY_REPORT_STATUS)).default(C.COMMUNITY_REPORT_STATUS.OPEN),
  reason: z.enum(values(C.COMMUNITY_REPORT_REASON)).optional(),
  targetType: z.enum(values(C.COMMUNITY_REPORT_TARGET)).optional(),
  communityId: z.string().uuid().optional(),
  ...paging,
});

const resolveReport = z.object({
  action: z.enum(values(C.COMMUNITY_REPORT_ACTION)),
  note: z.string().trim().max(500).optional().nullable(),
});

module.exports = {
  list, suggested, posts, comments, createPost, createComment, report, messages, sendMessage,
  groupPosts, createGroupPost, updateGroupPost,
  createCommunity, updateCommunity, platformCommunities, reports, resolveReport,
};
