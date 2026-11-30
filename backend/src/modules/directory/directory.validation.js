'use strict';

const { z } = require('zod');
const { i18nString, i18nStringOptional } = require('../../shared/i18n');
const C = require('../../shared/constants');
const { safeUrl } = require('./links');

const uuid = z.string().uuid();
const lang = z.enum(['en', 'ar']);

const speakerFields = {
  fullName: i18nString(160),
  title: i18nStringOptional(160),
  company: z.string().trim().max(160).nullable(),
  role: z.enum(C.values(C.SPEAKER_ROLE)),
  bio: i18nStringOptional(3000),
  photoUrl: safeUrl.nullable(),
  email: z.string().trim().toLowerCase().email().max(255).nullable(),
  linkedinUrl: safeUrl.nullable(),
  websiteUrl: safeUrl.nullable(),
};
const createSpeaker = z.object(speakerFields).partial().required({ fullName: true });
const updateSpeaker = z.object(speakerFields).partial();
const listSpeakers = z.object({
  role: z.enum(C.values(C.SPEAKER_ROLE)).optional(),
  status: z.enum(C.values(C.CONTENT_STATUS)).optional(),
  gap: lang.optional(), // speakers missing content in this language
  q: z.string().trim().max(120).optional(),
}).passthrough();

const partnerFields = {
  kind: z.enum(C.values(C.PARTNER_KIND)),
  name: i18nString(160),
  category: z.string().trim().max(80).nullable(),
  tier: z.string().trim().max(40).nullable(),
  boothId: uuid.nullable(),
  websiteUrl: safeUrl.nullable(),
  description: i18nStringOptional(3000),
  logoUrl: safeUrl.nullable(),
};
const createPartner = z.object(partnerFields).partial().required({ name: true });
const updatePartner = z.object(partnerFields).partial();
const listPartners = z.object({
  kind: z.enum(C.values(C.PARTNER_KIND)).optional(),
  status: z.enum(C.values(C.CONTENT_STATUS)).optional(),
  category: z.string().max(80).optional(),
  q: z.string().trim().max(120).optional(),
}).passthrough();
/** Partner users may edit only these fields of their own record (EX-002). */
const partnerSelfUpdate = z.object({
  description: partnerFields.description,
  websiteUrl: partnerFields.websiteUrl,
  logoUrl: partnerFields.logoUrl,
  category: partnerFields.category,
}).partial();

const boothFields = { code: z.string().trim().min(1).max(20), zoneId: uuid.nullable(), locationNote: i18nStringOptional(300) };
const createBooth = z.object(boothFields).partial().required({ code: true });
const updateBooth = z.object(boothFields).partial();

const contact = z.object({
  name: z.string().trim().min(1).max(160),
  email: z.string().trim().toLowerCase().email().max(255),
  access: z.enum(['admin', 'representative']).default('representative'),
  invite: z.boolean().default(false),
});

const faqFields = {
  question: i18nString(500),
  answer: i18nString(5000),
  category: z.string().trim().max(60).nullable(),
  lastVerifiedAt: z.coerce.date().nullable(),
  sortOrder: z.number().int().min(0).max(100000),
};
const createFaq = z.object(faqFields).partial().required({ question: true, answer: true });
const updateFaq = z.object(faqFields).partial();
const listFaq = z.object({
  language: lang.optional(), // items that have content in this language
  missing: lang.optional(), // items lacking this language
  status: z.enum(C.values(C.CONTENT_STATUS)).optional(),
  category: z.string().max(60).optional(),
  q: z.string().trim().max(120).optional(),
}).passthrough();

const pageFields = {
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'lowercase letters, digits and dashes').max(120),
  kind: z.enum(['practical_info', 'legal', 'general']),
  title: i18nString(200),
  body: i18nStringOptional(20000),
  lastVerifiedAt: z.coerce.date().nullable(),
  sortOrder: z.number().int().min(0).max(100000),
};
const createPage = z.object(pageFields).partial().required({ slug: true, title: true });
const updatePage = z.object(pageFields).partial();

const importBody = z.object({
  kind: z.enum(['speakers', 'partners']),
  rows: z.array(z.record(z.any())).max(2000).optional(),
  csv: z.string().max(5_000_000).optional(),
  mode: z.literal('valid_only').optional(),
});

module.exports = {
  createSpeaker, updateSpeaker, listSpeakers, createPartner, updatePartner, listPartners, partnerSelfUpdate,
  createBooth, updateBooth, contact, createFaq, updateFaq, listFaq, createPage, updatePage, importBody,
};
