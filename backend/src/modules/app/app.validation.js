'use strict';

const { z } = require('zod');
const { i18nString, i18nStringOptional } = require('../../shared/i18n');
const { LEGAL_KIND, SUPPORT_TICKET_KIND, UPLOAD_PURPOSE, values } = require('../../shared/constants');
const { CONTENT_TYPES } = require('./uploads.service');

const id = z.object({ id: z.string().uuid() });

// ── Uploads ─────────────────────────────────────────────────
const upload = z.object({
  purpose: z.enum(values(UPLOAD_PURPOSE)),
  contentType: z.enum(CONTENT_TYPES),
  /** base64 (a `data:image/...;base64,` prefix is tolerated). Size is limited by the route's body parser and checked again on the decoded bytes. */
  data: z.string().min(1),
});

// ── Legal texts ─────────────────────────────────────────────
const legalKind = z.object({ kind: z.enum(values(LEGAL_KIND)) });
const legalDocument = z.object({
  title: i18nStringOptional(200).optional(),
  sections: z.array(z.object({ title: i18nString(200), body: i18nString(10000) })).max(100),
});

// ── Help centre ─────────────────────────────────────────────
const helpQuery = z.object({ q: z.string().trim().max(100).optional(), lang: z.enum(['en', 'ar']).optional() }).passthrough();
const faqCreate = z.object({
  question: i18nString(300),
  answer: i18nString(4000),
  sortOrder: z.number().int().min(0).max(100000).default(0),
  active: z.boolean().default(true),
});
const faqUpdate = z.object({ question: i18nString(300), answer: i18nString(4000), sortOrder: z.number().int().min(0).max(100000), active: z.boolean() }).partial();

// ── Support ─────────────────────────────────────────────────
const supportTicket = z.object({
  kind: z.enum(values(SUPPORT_TICKET_KIND)).default('support'),
  message: z.string().trim().min(5).max(4000),
  subject: z.string().trim().max(200).optional(),
  /** Required for signed-out users; ignored for signed-in users (their account e-mail is used). */
  email: z.string().trim().toLowerCase().email().max(255).optional(),
  name: z.string().trim().max(160).optional(),
  language: z.enum(['en', 'ar']).optional(),
  /** Diagnostics for bug reports. Free-form strings only — never tokens or personal data. */
  appVersion: z.string().trim().max(40).optional(),
  platform: z.enum(['ios', 'android', 'web']).optional(),
  device: z.string().trim().max(120).optional(),
  screen: z.string().trim().max(80).optional(),
});

module.exports = { id, upload, legalKind, legalDocument, helpQuery, faqCreate, faqUpdate, supportTicket };
