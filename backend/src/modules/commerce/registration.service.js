'use strict';

/**
 * Registrations (RG-001..RG-006): validate answers against the PUBLISHED form snapshot, store consents
 * append-only, complete the registration, and the attendee-owned privacy endpoints (export / deletion / summary).
 */
const { Op } = require('sequelize');
const { models, sequelize } = require('../../database');
const C = require('../../shared/constants');
const bus = require('../../shared/bus');
const audit = require('../../shared/services/audit');
const analytics = require('../../shared/services/analytics');
const { conflict, notFound, validation } = require('../../shared/errors');
const forms = require('./form.service');
const consents = require('./consent.service');

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^\+?[0-9 ()-]{6,20}$/;
const DEFAULT_MAX = { short_text: 200, long_text: 4000, email: 255, phone: 20, url: 500 };

const isBlank = (v) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
const optionValues = (field) => (field.options || []).map((o) => o.value);

/** Returns an error message for one non-blank value, or null. */
function checkValue(field, value) {
  const rules = field.rules || {};
  const isText = ['short_text', 'long_text', 'email', 'phone', 'url', 'country', 'date'].includes(field.type);
  if (isText && typeof value !== 'string') return 'Must be text';
  if (isText) {
    const max = rules.maxLength || DEFAULT_MAX[field.type];
    if (max && value.length > max) return `At most ${max} characters`;
    if (rules.minLength && value.length < rules.minLength) return `At least ${rules.minLength} characters`;
    if (rules.pattern && !new RegExp(rules.pattern).test(value)) return 'Invalid format';
  }
  switch (field.type) {
    case 'email': return EMAIL.test(value) ? null : 'Enter a valid email address';
    case 'phone': return PHONE.test(value) ? null : 'Enter a valid phone number';
    case 'url': return /^https?:\/\/\S+$/i.test(value) ? null : 'Enter a valid URL';
    case 'country': return /^[A-Za-z]{2}$/.test(value) ? null : 'Use a 2-letter country code';
    case 'date': return Number.isNaN(Date.parse(value)) ? 'Enter a valid date' : null;
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) return 'Must be a number';
      if (rules.min !== undefined && value < rules.min) return `Must be at least ${rules.min}`;
      if (rules.max !== undefined && value > rules.max) return `Must be at most ${rules.max}`;
      return null;
    case 'single_choice': return optionValues(field).includes(value) ? null : 'Choose one of the listed options';
    case 'multi_choice':
    case 'interests':
      if (!Array.isArray(value) || value.some((v) => typeof v !== 'string' || v.length > 80)) return 'Must be a list of text values';
      if (rules.max !== undefined && value.length > rules.max) return `Choose at most ${rules.max}`;
      if (field.type === 'multi_choice' && value.some((v) => !optionValues(field).includes(v))) return 'Choose only listed options';
      return null;
    default: return null;
  }
}

/** RG-004: validate answers against the field definitions; unknown keys are dropped. */
function validateAnswers(snapshot, answers = {}) {
  const errors = [];
  const clean = {};
  for (const field of snapshot.fields) {
    const value = answers[field.key];
    if (isBlank(value)) {
      if (field.required) errors.push({ field: `answers.${field.key}`, code: 'required', message: 'This field is required' });
      continue;
    }
    const message = checkValue(field, value);
    if (message) errors.push({ field: `answers.${field.key}`, code: 'invalid', message });
    else clean[field.key] = value;
  }
  if (errors.length) throw validation(errors);
  return clean;
}

/** Only purposes of the form can be recorded; required consents must be granted. */
function resolveDecisions(snapshot, given = {}) {
  const defs = snapshot ? snapshot.consents : Object.values(C.CONSENT_PURPOSE).map((purpose) => ({ purpose, required: false }));
  const errors = defs.filter((d) => d.required && given[d.purpose] !== true).map((d) => ({ field: `consents.${d.purpose}`, code: 'required', message: 'This consent is required' }));
  if (errors.length) throw validation(errors);
  // unticked by default (RG-006): anything not explicitly true is recorded as not granted
  return Object.fromEntries(defs.map((d) => [d.purpose, given[d.purpose] === true]));
}

async function register(req, { passTypeId, formId, answers, consents: given }) {
  const event = req.ctx.event;
  const user = req.user;
  if (event.status !== C.EVENT_STATUS.OPEN) throw conflict('Registration is not open for this event', 'EVENT_NOT_OPEN');
  if (passTypeId && !(await models.PassType.count({ where: { id: passTypeId, eventId: event.id } }))) throw notFound('Pass type');

  const form = formId ? await models.RegistrationForm.findOne({ where: { id: formId, eventId: event.id, status: C.FORM_STATUS.PUBLISHED } }) : await forms.applicableForm(event.id, passTypeId);
  if (formId && !form) throw notFound('Registration form');
  const snapshot = form ? await forms.publishedSnapshot(form) : null;
  const clean = snapshot ? validateAnswers(snapshot, answers) : {};
  const decisions = resolveDecisions(snapshot, given);
  const purposeTexts = snapshot ? Object.fromEntries(snapshot.consents.map((c) => [c.purpose, (c.purposeText && (c.purposeText.en || c.purposeText.ar)) || null])) : {};

  const { registration, isNew } = await sequelize.transaction(async (t) => {
    const existing = await models.Registration.findOne({ where: { eventId: event.id, userId: user.id }, transaction: t, lock: t.LOCK.UPDATE });
    const wasCompleted = Boolean(existing) && existing.status === C.REGISTRATION_STATUS.COMPLETED;
    const fields = {
      formId: form ? form.id : null, formVersion: form ? form.version : null, passTypeId: passTypeId || null, answers: clean,
      consentsGiven: decisions, status: C.REGISTRATION_STATUS.COMPLETED, idempotencyKey: req.get('idempotency-key') || null,
    };
    const row = existing
      ? await existing.update({ ...fields, completedAt: existing.completedAt || new Date() }, { transaction: t })
      : await models.Registration.create({ ...fields, eventId: event.id, userId: user.id, completedAt: new Date() }, { transaction: t });
    const recorded = await consents.recordDecisions({
      userId: user.id, eventId: event.id, decisions, source: 'registration_form', formVersion: row.formVersion, purposeTexts, ip: req.ctx.ip, transaction: t,
    });
    consents.announce(t, { event, userId: user.id, changes: recorded, req });
    return { registration: row, isNew: !wasCompleted };
  });

  if (isNew) {
    analytics.track(C.ANALYTICS.REGISTRATION_STARTED, { req, eventId: event.id, organizationId: event.organizationId, userId: user.id, metadata: { passTypeId: passTypeId || null } });
    analytics.track(C.ANALYTICS.REGISTRATION_COMPLETED, { req, eventId: event.id, organizationId: event.organizationId, userId: user.id, metadata: { passTypeId: passTypeId || null, formVersion: registration.formVersion } });
    bus.emit('registration.completed', { event, registration });
  }
  return { registration: serialize(registration), isNew };
}

const serialize = (r) => ({
  id: r.id, eventId: r.eventId, status: r.status, formId: r.formId, formVersion: r.formVersion, passTypeId: r.passTypeId,
  answers: r.answers, consents: r.consentsGiven, startedAt: r.startedAt, completedAt: r.completedAt,
});

// ── /me/consents ────────────────────────────────────────────
async function setOwnConsents(req, eventId, decisions, source) {
  const event = await models.Event.findOne({ where: { id: eventId, hiddenByPlatform: false } });
  if (!event) throw notFound('Event');
  await sequelize.transaction(async (t) => {
    const changes = await consents.recordDecisions({ userId: req.user.id, eventId, decisions, source, ip: req.ctx.ip, transaction: t });
    consents.announce(t, { event, userId: req.user.id, changes, req });
  });
  return consents.getStates(req.user.id, eventId);
}

// ── /me/export, /me/deletion-request, /me/summary (RG-005) ──
async function exportOwnData(req) {
  const userId = req.user.id;
  const [registrations, consentRows, tickets, orders, profiles] = await Promise.all([
    models.Registration.findAll({ where: { userId } }),
    models.ConsentRecord.findAll({ where: { userId }, order: [['createdAt', 'ASC']] }),
    models.Ticket.findAll({ where: { holderUserId: userId } }),
    models.Order.findAll({ where: { buyerUserId: userId }, include: [{ model: models.OrderItem, as: 'items' }] }),
    models.ProfessionalProfile.findAll({ where: { userId } }),
  ]);
  const u = req.user;
  await audit.record(req, { action: 'privacy.export', objectType: 'user', objectId: userId, objectLabel: u.email });
  return {
    exportedAt: new Date().toISOString(),
    profile: { id: u.id, email: u.email, fullName: u.fullName, phone: u.phone, headline: u.headline, preferredLanguage: u.preferredLanguage, createdAt: u.createdAt },
    registrations: registrations.map(serialize),
    consents: consentRows.map((c) => ({ eventId: c.eventId, purpose: c.purpose, granted: c.granted, current: c.isCurrent, source: c.source, recordedAt: c.createdAt })),
    tickets: tickets.map((t) => ({ id: t.id, eventId: t.eventId, publicCode: t.publicCode, status: t.status, issuedAt: t.issuedAt })),
    orders: orders.map((o) => ({ id: o.id, eventId: o.eventId, orderNumber: o.orderNumber, status: o.status, currency: o.currency, totalMinor: o.totalMinor, createdAt: o.createdAt, items: o.items.map((i) => ({ passTypeId: i.passTypeId, quantity: i.quantity, totalMinor: i.totalMinor })) })),
    professionalProfiles: profiles,
  };
}

async function requestDeletion(req) {
  const user = await models.User.findByPk(req.user.id);
  if (!user.deletionRequestedAt) await user.update({ deletionRequestedAt: new Date() });
  await audit.record(req, { action: 'privacy.deletion_requested', objectType: 'user', objectId: user.id, objectLabel: user.email, after: { deletionRequestedAt: user.deletionRequestedAt } });
  return { requestedAt: user.deletionRequestedAt };
}

/** Counts for the mobile Account screen. */
async function summary(userId, eventId) {
  const scope = eventId ? { eventId } : {};
  const live = [C.TICKET_STATUS.ACTIVE, C.TICKET_STATUS.CHECKED_IN];
  const [savedSessions, attended, upcoming, ordersCount] = await Promise.all([
    models.SavedSession.count({ where: { userId, ...scope } }),
    models.Ticket.findAll({ where: { holderUserId: userId, checkedInAt: { [Op.ne]: null } }, attributes: ['eventId'], group: ['event_id'], raw: true }),
    models.Ticket.count({ where: { holderUserId: userId, status: { [Op.in]: live }, ...scope }, include: [{ model: models.Event, as: 'event', required: true, where: { endsAt: { [Op.gt]: new Date() } } }] }),
    models.Order.count({ where: { buyerUserId: userId, ...scope } }),
  ]);
  return { savedSessions, eventsAttended: attended.length, upcomingTickets: upcoming, orders: ordersCount };
}

module.exports = { register, validateAnswers, setOwnConsents, exportOwnData, requestDeletion, summary };
