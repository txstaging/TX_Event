'use strict';

/**
 * App-level content: start-up configuration (SP-3), legal texts (M-14j), help centre + support requests (M-14e).
 * Texts are bilingual `{ en, ar }`; the app endpoints return the picked language, the platform endpoints the raw object.
 */
const config = require('../../config');
const { models } = require('../../database');
const C = require('../../shared/constants');
const audit = require('../../shared/services/audit');
const counter = require('../../shared/services/counter');
const mailer = require('../../shared/services/mailer');
const logger = require('../../shared/logger');
const { pick } = require('../../shared/i18n');
const { notFound, validation } = require('../../shared/errors');
const social = require('../auth/social.service');
const uploads = require('./uploads.service');

const { AppDocument, HelpFaqItem, SupportTicket } = models;

const text = (value, lang) => pick(value, lang, lang === 'ar' ? 'en' : 'ar').text;

// ── GET /app/config ─────────────────────────────────────────
function appConfig() {
  return {
    languages: [
      { code: 'ar', name: 'العربية', direction: 'rtl' },
      { code: 'en', name: 'English', direction: 'ltr' },
    ],
    defaultLanguage: 'ar',
    support: { email: config.app.supportEmail, responseTimeHours: config.app.supportResponseHours },
    paymentMethods: config.app.paymentMethods,
    otp: {
      length: 6,
      expiresInSeconds: config.auth.otpTtlMinutes * 60,
      resendAfterSeconds: config.auth.otpResendSeconds,
      maxAttempts: config.auth.otpMaxAttempts,
    },
    socialProviders: Object.fromEntries(Object.values(C.SOCIAL_PROVIDER).map((p) => [p, social.isEnabled(p)])),
    minimumVersion: { ios: config.app.minVersionIos, android: config.app.minVersionAndroid },
    uploads: { maxBytes: config.uploads.maxBytes, contentTypes: uploads.CONTENT_TYPES },
    profile: { bioMaxLength: 160, recommendedInterests: 3 },
  };
}

// ── Legal texts ─────────────────────────────────────────────
const KINDS = Object.values(C.LEGAL_KIND);

const rawDocument = (kind, doc) => ({
  kind,
  title: doc ? doc.title : {},
  sections: doc ? doc.sections : [],
  version: doc ? doc.version : 0,
  updatedAt: doc ? doc.updatedAt : null,
});

/** Both documents in one call — the screen switches between them with a segmented control. */
async function legal(lang) {
  const docs = new Map((await AppDocument.findAll()).map((d) => [d.kind, d]));
  return Object.fromEntries(KINDS.map((kind) => {
    const doc = docs.get(kind);
    return [kind, {
      kind,
      title: doc ? text(doc.title, lang) : null,
      updatedAt: doc ? doc.updatedAt : null,
      version: doc ? doc.version : 0,
      sections: doc ? doc.sections.map((s) => ({ title: text(s.title, lang), body: text(s.body, lang) })) : [],
    }];
  }));
}

const getLegal = async (kind) => rawDocument(kind, await AppDocument.findOne({ where: { kind } }));

async function putLegal(req, kind, { title, sections }) {
  let doc = await AppDocument.findOne({ where: { kind } });
  const before = doc ? { version: doc.version, sections: doc.sections.length } : null;
  if (doc) await doc.update({ title: title || doc.title, sections, version: doc.version + 1, updatedBy: req.user.id });
  else doc = await AppDocument.create({ kind, title: title || {}, sections, version: 1, updatedBy: req.user.id });
  await audit.record(req, { action: 'app.legal_updated', objectType: 'app_document', objectId: doc.id, objectLabel: kind, before, after: { version: doc.version, sections: sections.length } });
  return rawDocument(kind, doc);
}

// ── Help centre ─────────────────────────────────────────────
const FAQ_ORDER = [['sortOrder', 'ASC'], ['createdAt', 'ASC']];

/** FAQ list (optionally filtered by `q`, matched in both languages) + how to reach the support team. */
async function help({ q, lang }) {
  const rows = await HelpFaqItem.findAll({ where: { active: true }, order: FAQ_ORDER });
  const needle = q ? q.toLowerCase() : null;
  const matches = (item) => !needle || [item.question, item.answer].some((v) => ['en', 'ar'].some((l) => v && v[l] && String(v[l]).toLowerCase().includes(needle)));
  const hours = config.app.supportResponseHours;
  return {
    faq: rows.filter(matches).map((item) => ({ id: item.id, question: text(item.question, lang), answer: text(item.answer, lang) })),
    contact: {
      email: config.app.supportEmail,
      responseTimeHours: hours,
      responseTime: lang === 'ar' ? `نرد خلال ${hours} ساعة` : `We reply within ${hours} hours`,
    },
  };
}

const rawFaq = (item) => ({ id: item.id, question: item.question, answer: item.answer, sortOrder: item.sortOrder, active: item.active, createdAt: item.createdAt, updatedAt: item.updatedAt });

const listFaq = async () => (await HelpFaqItem.findAll({ order: FAQ_ORDER })).map(rawFaq);

async function createFaq(req, input) {
  const item = await HelpFaqItem.create({ ...input, createdBy: req.user.id, updatedBy: req.user.id });
  await audit.record(req, { action: 'app.faq_created', objectType: 'help_faq_item', objectId: item.id, objectLabel: text(item.question, 'en'), after: rawFaq(item) });
  return rawFaq(item);
}

async function findFaq(id) {
  const item = await HelpFaqItem.findByPk(id);
  if (!item) throw notFound('FAQ item');
  return item;
}

async function updateFaq(req, id, input) {
  const item = await findFaq(id);
  const before = rawFaq(item);
  await item.update({ ...input, updatedBy: req.user.id });
  await audit.record(req, { action: 'app.faq_updated', objectType: 'help_faq_item', objectId: item.id, objectLabel: text(item.question, 'en'), before, after: rawFaq(item) });
  return rawFaq(item);
}

async function deleteFaq(req, id) {
  const item = await findFaq(id);
  const before = rawFaq(item);
  await item.destroy();
  await audit.record(req, { action: 'app.faq_deleted', objectType: 'help_faq_item', objectId: id, objectLabel: text(before.question, 'en'), before });
}

// ── Support requests ────────────────────────────────────────
const reference = (ticket) => `SUP-${ticket.number}`;

async function createSupportTicket(req, input) {
  const user = req.user || null;
  const email = user ? user.email : input.email;
  if (!email) throw validation([{ field: 'email', code: 'required', message: 'Enter your e-mail so we can reply' }]);

  const ticket = await SupportTicket.create({
    number: await counter.next('support_ticket', { start: 1001 }),
    userId: user ? user.id : null,
    kind: input.kind,
    email,
    name: user ? user.fullName : input.name || null,
    subject: input.subject || null,
    message: input.message,
    language: input.language || (user ? user.preferredLanguage : null),
    context: Object.fromEntries(['appVersion', 'platform', 'device', 'screen'].filter((k) => input[k]).map((k) => [k, input[k]])),
  });

  // The request is stored first: a mail outage must not lose it or fail the call.
  const context = Object.entries(ticket.context).map(([k, v]) => `${k}: ${v}`).join('\n');
  mailer
    .send({
      to: config.app.supportEmail,
      replyTo: ticket.email,
      subject: `[${reference(ticket)}] ${ticket.kind === C.SUPPORT_TICKET_KIND.BUG ? 'App problem' : 'Support request'}${ticket.subject ? ` — ${ticket.subject}` : ''}`,
      text: `From: ${ticket.name ? `${ticket.name} ` : ''}<${ticket.email}>${user ? ` (user ${user.id})` : ' (signed out)'}\n${context ? `${context}\n` : ''}\n${ticket.message}`,
    })
    .catch((err) => logger.error({ err, supportTicketId: ticket.id }, 'failed to e-mail a support request'));

  return { id: ticket.id, reference: reference(ticket), kind: ticket.kind, status: ticket.status, createdAt: ticket.createdAt, responseTimeHours: config.app.supportResponseHours };
}

module.exports = { appConfig, legal, getLegal, putLegal, help, listFaq, createFaq, updateFaq, deleteFaq, createSupportTicket };
