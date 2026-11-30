'use strict';

/**
 * Volunteer applications (M-17b form, M-17c status, M-17d pass, M-17e not accepted) and the organizer's decisions.
 *
 * State machine: C.VOLUNTEER_APPLICATION_TRANSITIONS. A role spot is taken only by an ACCEPTED application:
 * accept / cancel-after-acceptance run in a transaction that locks the application row, then the role row
 * (always in that order), so two organizers can never both take the last spot.
 * E-mails and bus events go out after commit.
 */
const { Op } = require('sequelize');
const { sequelize, models } = require('../../database');
const C = require('../../shared/constants');
const bus = require('../../shared/bus');
const logger = require('../../shared/logger');
const audit = require('../../shared/services/audit');
const mailer = require('../../shared/services/mailer');
const { conflict, notFound, unprocessable } = require('../../shared/errors');
const { csv } = require('../../shared/http');
const { pick } = require('../../shared/i18n');
const opportunities = require('./opportunities.service');
const passes = require('./pass.service');

const { VOLUNTEER_APPLICATION_STATUS: A, VOLUNTEER_REJECT_REASON: R } = C;
const T = C.VOLUNTEER_APPLICATION_TRANSITIONS;

// ── Copy (ar/en) ────────────────────────────────────────────
const daysAr = (n) => (n === 1 ? 'يوم واحد' : n === 2 ? 'يومين' : n <= 10 ? `${n} أيام` : `${n} يومًا`);
const TEXT = {
  en: {
    status: { submitted: 'Application sent', under_review: 'Under review', accepted: 'Accepted', rejected: 'Not accepted this time', cancelled: 'Application cancelled' },
    submitted: 'Application sent',
    underReview: (org) => (org ? `Under review by ${org}` : 'Under review'),
    replyWithin: (n) => `The organizer replies within ${n} day${n === 1 ? '' : 's'}`,
    decision: 'Decision',
    decisionHint: 'You will get an e-mail and a notification with the result',
    reason: {
      role_full: (role) => (role ? `All places in the “${role}” role are taken.` : 'All places are taken.'),
      not_a_fit: () => 'The organizer chose other applicants for this opportunity.',
      other: () => 'The organizer could not accept your application.',
    },
    mailAccepted: (title, role) => ({ subject: `You are in: ${title}`, text: `Your volunteer application was accepted${role ? ` for the “${role}” role` : ''}. Open the app to see your volunteer pass.` }),
    mailRejected: (title, why) => ({ subject: `About your volunteer application: ${title}`, text: `Your application was not accepted this time. ${why}` }),
  },
  ar: {
    status: { submitted: 'تم إرسال الطلب', under_review: 'قيد المراجعة', accepted: 'مقبول', rejected: 'لم يُقبل طلبك هذه المرة', cancelled: 'تم إلغاء الطلب' },
    submitted: 'تم إرسال الطلب',
    underReview: (org) => (org ? `قيد المراجعة لدى ${org}` : 'قيد المراجعة'),
    replyWithin: (n) => `تردّ المؤسسة خلال ${daysAr(n)}`,
    decision: 'القرار',
    decisionHint: 'ستصلك رسالة وإشعار بالنتيجة',
    reason: {
      role_full: (role) => (role ? `اكتملت الأماكن في دور «${role}».` : 'اكتملت الأماكن.'),
      not_a_fit: () => 'اختارت المؤسسة المنظِّمة متقدمين آخرين لهذه الفرصة.',
      other: () => 'تعذّر على المؤسسة المنظِّمة قبول طلبك.',
    },
    mailAccepted: (title, role) => ({ subject: `تم قبول طلب تطوعك: ${title}`, text: `تم قبول طلب تطوعك${role ? ` في دور «${role}»` : ''}. افتح التطبيق لعرض بطاقة المتطوع.` }),
    mailRejected: (title, why) => ({ subject: `بخصوص طلب تطوعك: ${title}`, text: `لم يُقبل طلبك هذه المرة. ${why}` }),
  },
};
const textFor = (lang) => TEXT[lang] || TEXT.en;

// ── Loading ─────────────────────────────────────────────────
const detailInclude = () => [
  { model: models.Event, as: 'event', required: true },
  { model: models.VolunteerRole, as: 'role' },
  { model: models.VolunteerOpportunity, as: 'opportunity', required: true, include: [{ model: models.Organization, as: 'organization', attributes: ['id', 'name', 'nameAr', 'logoUrl', 'verified'] }] },
];

const canCancel = (application) => C.canTransition(T, application.status, A.CANCELLED);

// ── Attendee projections ────────────────────────────────────
function context(application, lang) {
  const { event, opportunity, role } = application;
  const language = lang || event.defaultLanguage;
  const fb = event.defaultLanguage;
  return {
    event, opportunity, role, lang: language, fb, copy: textFor(language),
    organizer: opportunities.organizerOf(opportunity.organization, language),
    eventName: pick(event.name, language, fb).text,
    title: pick(opportunity.title, language, fb).text,
    roleName: role ? pick(role.name, language, fb).text : null,
  };
}

/** «فعالياتي» card: «متطوع · ملتقى العطاء 2026 · 20 مارس · الاستقبال والتسجيل» + status. */
function serializeCard(application, lang) {
  const c = context(application, lang);
  return {
    id: application.id,
    kind: 'volunteer',
    status: application.status,
    statusLabel: c.copy.status[application.status],
    opportunityId: application.opportunityId,
    eventId: application.eventId,
    eventName: c.eventName,
    title: c.title,
    roleId: application.roleId,
    roleName: c.roleName,
    startsAt: c.opportunity.shiftStartsAt,
    endsAt: c.opportunity.shiftEndsAt,
    timezone: c.event.timezone,
    ...opportunities.placeOf(c.opportunity, c.event, c.lang),
    hasPass: application.status === A.ACCEPTED,
    canCancel: canCancel(application),
    createdAt: application.createdAt,
  };
}

/** M-17c: three steps — sent, under review, decision. */
function timelineOf(application, c) {
  const s = application.status;
  const pending = C.VOLUNTEER_PENDING_STATUSES.includes(s);
  const closedAt = s === A.CANCELLED ? application.cancelledAt : application.decidedAt;
  return [
    { key: 'submitted', state: 'done', at: application.createdAt, label: c.copy.submitted, hint: null },
    {
      key: 'under_review',
      state: pending ? 'current' : 'done',
      at: application.reviewedAt || (pending ? null : closedAt),
      label: c.copy.underReview(c.organizer && c.organizer.name),
      hint: pending ? c.copy.replyWithin(c.opportunity.respondWithinDays) : null,
    },
    {
      key: 'decision',
      state: pending ? 'upcoming' : 'done',
      at: pending ? null : closedAt,
      label: pending ? c.copy.decision : c.copy.status[s],
      hint: pending ? c.copy.decisionHint : null,
      outcome: pending ? null : s,
    },
  ];
}

function decisionOf(application, c) {
  if (![A.ACCEPTED, A.REJECTED].includes(application.status)) return null;
  if (application.status === A.ACCEPTED) return { status: A.ACCEPTED, reasonCode: null, message: null, text: null, roleName: c.roleName, at: application.decidedAt };
  const reasonCode = application.decisionReasonCode || R.OTHER;
  return {
    status: A.REJECTED,
    reasonCode,
    /** The organizer's own words, if any. */
    message: application.decisionMessage,
    /** Ready-to-show sentence for the reason («اكتملت الأماكن في دور «التصوير».»). */
    text: (c.copy.reason[reasonCode] || c.copy.reason.other)(c.roleName),
    roleName: c.roleName,
    at: application.decidedAt,
  };
}

function serializeDetail(application, user, lang) {
  const c = context(application, lang);
  return {
    ...serializeCard(application, lang),
    organizer: c.organizer,
    respondWithinDays: c.opportunity.respondWithinDays,
    motivation: application.motivation,
    timeline: timelineOf(application, c),
    summary: {
      eventName: c.eventName,
      date: c.opportunity.shiftStartsAt,
      shift: { startsAt: c.opportunity.shiftStartsAt, endsAt: c.opportunity.shiftEndsAt },
      timezone: c.event.timezone,
      roleName: c.roleName,
      email: user.email,
      phone: application.phone,
    },
    decision: decisionOf(application, c),
    /** Only while accepted (M-17d). `qr_payload` never matches a ticket token. */
    pass: passes.buildPass(application, { opportunity: c.opportunity, role: c.role, event: c.event, user, lang: c.lang }),
  };
}

// ── Attendee actions ────────────────────────────────────────
/** M-17b. Errors: 404, APPLICATIONS_CLOSED, ROLE_NOT_FOUND, ROLE_FULL, ALREADY_APPLIED. */
async function apply(user, opportunityId, input, { lang } = {}) {
  let event;
  let created;
  try {
    created = await sequelize.transaction(async (t) => {
      const opportunity = await opportunities.findVisible(opportunityId, { transaction: t });
      event = opportunity.event;
      if (!opportunities.acceptsApplications(opportunity)) throw conflict('Applications for this opportunity are closed', 'APPLICATIONS_CLOSED');
      const role = await models.VolunteerRole.findOne({ where: { id: input.roleId, opportunityId: opportunity.id }, transaction: t });
      if (!role) throw unprocessable('This role is not part of the opportunity', 'ROLE_NOT_FOUND');
      if (opportunities.remainingOf(role) <= 0) throw conflict('This role has no places left', 'ROLE_FULL', { roleId: role.id });
      const existing = await models.VolunteerApplication.findOne({ where: { opportunityId: opportunity.id, userId: user.id, status: { [Op.ne]: A.CANCELLED } }, transaction: t });
      if (existing) throw conflict('You already applied to this opportunity', 'ALREADY_APPLIED', { applicationId: existing.id, status: existing.status });
      return models.VolunteerApplication.create(
        { eventId: opportunity.eventId, opportunityId: opportunity.id, roleId: role.id, userId: user.id, status: A.SUBMITTED, phone: input.phone, motivation: input.motivation || null, consentAt: new Date() },
        { transaction: t },
      );
    });
  } catch (err) {
    // Two submissions at the same moment: the partial unique index keeps one.
    if (err.name === 'SequelizeUniqueConstraintError') throw conflict('You already applied to this opportunity', 'ALREADY_APPLIED');
    throw err;
  }
  bus.emit('volunteer.applied', { event, application: created, userId: user.id });
  return getMine(user, created.id, { lang });
}

async function findMine(user, id, options = {}) {
  const application = await models.VolunteerApplication.findOne({ where: { id, userId: user.id }, include: detailInclude(), ...options });
  if (!application) throw notFound('Volunteer application');
  return application;
}

async function getMine(user, id, { lang } = {}) {
  return serializeDetail(await findMine(user, id), user, lang);
}

async function listMine(user, { status, eventId, lang, limit, offset }) {
  const statuses = csv(status);
  const where = { userId: user.id, ...(eventId ? { eventId } : {}), ...(statuses.length ? { status: { [Op.in]: statuses } } : {}) };
  const { rows, count } = await models.VolunteerApplication.findAndCountAll({ where, include: detailInclude(), order: [['createdAt', 'DESC']], limit, offset, distinct: true });
  return { rows: rows.map((a) => serializeCard(a, lang)), total: count };
}

/**
 * Move one application to `cancelled`, giving the role spot back when it was accepted.
 * Runs inside `t`; the application row must already be locked by the caller.
 */
async function cancelLocked(application, t) {
  const wasAccepted = application.status === A.ACCEPTED;
  if (wasAccepted) {
    const role = await models.VolunteerRole.findOne({ where: { id: application.roleId }, transaction: t, lock: t.LOCK.UPDATE });
    if (role && role.acceptedCount > 0) await role.update({ acceptedCount: role.acceptedCount - 1 }, { transaction: t });
  }
  await application.update({ status: A.CANCELLED, cancelledAt: new Date(), passCode: null }, { transaction: t });
  return wasAccepted;
}

/** DELETE /me/volunteer-applications/:id — before a decision, or after acceptance (frees the spot). */
async function cancelMine(user, id) {
  const { application, wasAccepted } = await sequelize.transaction(async (t) => {
    const row = await models.VolunteerApplication.findOne({ where: { id, userId: user.id }, transaction: t, lock: t.LOCK.UPDATE });
    if (!row) throw notFound('Volunteer application');
    if (!canCancel(row)) throw conflict(`A ${row.status} application cannot be cancelled`, 'INVALID_APPLICATION_TRANSITION', { from: row.status, to: A.CANCELLED });
    return { application: row, wasAccepted: await cancelLocked(row, t) };
  });
  const event = await models.Event.findByPk(application.eventId);
  bus.emit('volunteer.cancelled', { event, application, userId: user.id, wasAccepted });
  return application;
}

// ── Organizer projections ───────────────────────────────────
const adminInclude = (userWhere) => [
  { model: models.User, as: 'user', attributes: ['id', 'fullName', 'email', 'avatarUrl', 'headline', 'company', 'preferredLanguage'], required: true, ...(userWhere ? { where: userWhere } : {}) },
  { model: models.VolunteerRole, as: 'role', attributes: ['id', 'name'] },
  { model: models.VolunteerOpportunity, as: 'opportunity', attributes: ['id', 'title'] },
];

/** The applicant agreed to share name and phone with the organizer (M-17b), so they are shown in full here. */
function serializeAdmin(application) {
  const u = application.user;
  return {
    id: application.id,
    status: application.status,
    eventId: application.eventId,
    opportunityId: application.opportunityId,
    opportunityTitle: application.opportunity ? application.opportunity.title : null,
    role: application.role ? { id: application.role.id, name: application.role.name } : null,
    applicant: u ? { userId: u.id, fullName: u.fullName, email: u.email, phone: application.phone, avatarUrl: u.avatarUrl, jobTitle: u.headline, company: u.company } : null,
    motivation: application.motivation,
    consentAt: application.consentAt,
    createdAt: application.createdAt,
    reviewedAt: application.reviewedAt,
    reviewedBy: application.reviewedBy,
    decidedAt: application.decidedAt,
    decidedBy: application.decidedBy,
    cancelledAt: application.cancelledAt,
    decision: application.status === A.REJECTED ? { reasonCode: application.decisionReasonCode, message: application.decisionMessage } : null,
    passCode: application.passCode,
    allowedActions: {
      review: C.canTransition(T, application.status, A.UNDER_REVIEW),
      accept: C.canTransition(T, application.status, A.ACCEPTED),
      reject: C.canTransition(T, application.status, A.REJECTED),
    },
  };
}

async function adminList(event, { opportunityId, roleId, status, q, limit, offset }) {
  const statuses = csv(status);
  const where = {
    eventId: event.id,
    ...(opportunityId ? { opportunityId } : {}),
    ...(roleId ? { roleId } : {}),
    ...(statuses.length ? { status: { [Op.in]: statuses } } : {}),
  };
  if (q) {
    const like = { [Op.iLike]: `%${q.replace(/[\\%_]/g, '\\$&')}%` };
    where[Op.or] = [{ '$user.full_name$': like }, { '$user.email$': like }, { phone: like }];
  }
  const { rows, count } = await models.VolunteerApplication.findAndCountAll({ where, include: adminInclude(), order: [['createdAt', 'DESC']], limit, offset, subQuery: false });
  return { rows: rows.map(serializeAdmin), total: count };
}

async function adminGet(event, id) {
  const application = await models.VolunteerApplication.findOne({ where: { id, eventId: event.id }, include: adminInclude() });
  if (!application) throw notFound('Volunteer application');
  return serializeAdmin(application);
}

// ── Organizer actions ───────────────────────────────────────
/** Lock one application of the current event and check the transition. */
async function lockForTransition(event, id, to, t) {
  const application = await models.VolunteerApplication.findOne({ where: { id, eventId: event.id }, transaction: t, lock: t.LOCK.UPDATE });
  if (!application) throw notFound('Volunteer application');
  if (!C.canTransition(T, application.status, to)) {
    throw conflict(`A ${application.status} application cannot become ${to}`, 'INVALID_APPLICATION_TRANSITION', { from: application.status, to });
  }
  return application;
}

const auditDecision = (req, application, action, before, extra, t) => audit.record(req, {
  action: `volunteer_application.${action}`, objectType: 'volunteer_application', objectId: application.id, objectLabel: application.passCode || application.id,
  before, after: { status: application.status, roleId: application.roleId, ...extra }, transaction: t,
});

async function review(req, id) {
  const event = req.ctx.event;
  await sequelize.transaction(async (t) => {
    const application = await lockForTransition(event, id, A.UNDER_REVIEW, t);
    const before = { status: application.status };
    await application.update({ status: A.UNDER_REVIEW, reviewedAt: new Date(), reviewedBy: req.user.id }, { transaction: t });
    await auditDecision(req, application, 'under_review', before, {}, t);
  });
  return adminGet(event, id);
}

/** After commit: tell the applicant by e-mail (never inside the transaction) and publish the domain events. */
async function announceDecision(event, application) {
  bus.emit('volunteer.decided', { event, application, userId: application.userId, status: application.status });
  if (application.status === A.ACCEPTED) bus.emit('volunteer.accepted', { event, application, userId: application.userId });
  try {
    const [user, opportunity, role] = await Promise.all([
      models.User.findByPk(application.userId),
      models.VolunteerOpportunity.findByPk(application.opportunityId),
      models.VolunteerRole.findByPk(application.roleId),
    ]);
    if (!user || !user.email || user.deletedAt) return;
    const lang = user.preferredLanguage || event.defaultLanguage;
    const copy = textFor(lang);
    const title = pick(opportunity.title, lang, event.defaultLanguage).text;
    const roleName = role ? pick(role.name, lang, event.defaultLanguage).text : null;
    const why = [(copy.reason[application.decisionReasonCode] || copy.reason.other)(roleName), application.decisionMessage].filter(Boolean).join(' ');
    const message = application.status === A.ACCEPTED ? copy.mailAccepted(title, roleName) : copy.mailRejected(title, why);
    await mailer.send({ to: user.email, ...message });
  } catch (err) {
    logger.error({ err, applicationId: application.id }, 'volunteer decision e-mail failed');
  }
}

/**
 * Accept: takes one spot of the role atomically (`ROLE_FULL` when none is left). `roleId` assigns another role
 * of the same opportunity.
 */
async function accept(req, id, { roleId } = {}) {
  const event = req.ctx.event;
  const application = await sequelize.transaction(async (t) => {
    const row = await lockForTransition(event, id, A.ACCEPTED, t);
    const before = { status: row.status, roleId: row.roleId };
    const role = await models.VolunteerRole.findOne({ where: { id: roleId || row.roleId, opportunityId: row.opportunityId, eventId: event.id }, transaction: t, lock: t.LOCK.UPDATE });
    if (!role) throw unprocessable('This role is not part of the opportunity', 'ROLE_NOT_FOUND');
    if (role.acceptedCount >= role.capacity) throw conflict('This role has no places left', 'ROLE_FULL', { roleId: role.id, capacity: role.capacity });
    await role.update({ acceptedCount: role.acceptedCount + 1 }, { transaction: t });
    await row.update(
      { status: A.ACCEPTED, roleId: role.id, decidedAt: new Date(), decidedBy: req.user.id, decisionReasonCode: null, decisionMessage: null, passCode: passes.newPassCode() },
      { transaction: t },
    );
    await auditDecision(req, row, 'accepted', before, {}, t);
    return row;
  });
  await announceDecision(event, application);
  return adminGet(event, id);
}

async function reject(req, id, { reasonCode, message }) {
  const event = req.ctx.event;
  const application = await sequelize.transaction(async (t) => {
    const row = await lockForTransition(event, id, A.REJECTED, t);
    const before = { status: row.status };
    await row.update({ status: A.REJECTED, decidedAt: new Date(), decidedBy: req.user.id, decisionReasonCode: reasonCode, decisionMessage: message || null }, { transaction: t });
    await auditDecision(req, row, 'rejected', before, { reasonCode }, t);
    return row;
  });
  await announceDecision(event, application);
  return adminGet(event, id);
}

// ── Account deletion ────────────────────────────────────────
/**
 * `user.deleted`: every live application of that person is cancelled (an accepted one gives its spot back)
 * and phone / motivation are erased from all of their applications.
 */
async function scrubForDeletedUser(userId) {
  const cancelled = await sequelize.transaction(async (t) => {
    const rows = await models.VolunteerApplication.findAll({ where: { userId }, order: [['id', 'ASC']], transaction: t, lock: t.LOCK.UPDATE });
    const out = [];
    for (const row of rows) {
      if (canCancel(row)) out.push({ application: row, wasAccepted: await cancelLocked(row, t) });
      await row.update({ phone: null, motivation: null }, { transaction: t });
    }
    return out;
  });
  for (const { application, wasAccepted } of cancelled) {
    const event = await models.Event.findByPk(application.eventId, { paranoid: false });
    bus.emit('volunteer.cancelled', { event, application, userId, wasAccepted, reason: 'account_deleted' });
  }
  return cancelled.length;
}

module.exports = { apply, getMine, listMine, cancelMine, adminList, adminGet, review, accept, reject, scrubForDeletedUser };
