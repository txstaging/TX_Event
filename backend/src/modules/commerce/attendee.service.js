'use strict';

/** Attendees admin (RG-007, OP-006): AT-01 list, AT-02 details, audited corrections. Consents are never editable here. */
const { Op } = require('sequelize');
const { models, sequelize } = require('../../database');
const C = require('../../shared/constants');
const audit = require('../../shared/services/audit');
const { notFound } = require('../../shared/errors');
const { parsePagination, buildMeta } = require('../../shared/http');
const { isUuid } = require('../../shared/middleware/guard');
const consents = require('./consent.service');

const CHIP = { marketing: 'Mkt', networking: 'Net', ai_matchmaking: 'AI', lead_sharing: 'Leads' };
const STATUS_RANK = { checked_in: 5, active: 4, pending: 3, refunded: 2, revoked: 1, expired: 0 };
const EDITABLE_PROFILE_FIELDS = ['fullName', 'phone', 'headline', 'preferredLanguage'];

const esc = (v) => sequelize.escape(v);

/** Everyone with a registration or a ticket in this event. */
const attendeeIds = (eventId) => `(SELECT user_id FROM registrations WHERE event_id = ${esc(eventId)} UNION SELECT holder_user_id FROM tickets WHERE event_id = ${esc(eventId)} AND holder_user_id IS NOT NULL)`;

function filterClauses(eventId, { q, passTypeId, ticketStatus, consent }) {
  const and = [{ id: { [Op.in]: sequelize.literal(attendeeIds(eventId)) } }];
  if (q) {
    const like = esc(`%${q}%`);
    and.push({ [Op.or]: [{ fullName: { [Op.iLike]: `%${q}%` } }, { email: { [Op.iLike]: `%${q}%` } }, { id: { [Op.in]: sequelize.literal(`(SELECT holder_user_id FROM tickets WHERE event_id = ${esc(eventId)} AND (public_code ILIKE ${like} OR id::text = ${esc(q)}) AND holder_user_id IS NOT NULL)`) } }] });
  }
  if (passTypeId || ticketStatus) {
    const conds = [`event_id = ${esc(eventId)}`, ...(passTypeId ? [`pass_type_id = ${esc(passTypeId)}`] : []), ...(ticketStatus ? [`status = ${esc(ticketStatus)}`] : [])];
    and.push({ id: { [Op.in]: sequelize.literal(`(SELECT holder_user_id FROM tickets WHERE ${conds.join(' AND ')} AND holder_user_id IS NOT NULL)`) } });
  }
  if (consent) and.push({ id: { [Op.in]: sequelize.literal(`(SELECT user_id FROM consent_records WHERE event_id = ${esc(eventId)} AND purpose = ${esc(consent)} AND is_current = true AND granted = true)`) } });
  return and;
}

const bestTicket = (list) => [...list].sort((a, b) => (STATUS_RANK[b.status] - STATUS_RANK[a.status]) || (b.createdAt - a.createdAt))[0];

async function list(req, filters) {
  const eventId = req.ctx.event.id;
  const pg = parsePagination(req.query);
  const { rows, count } = await models.User.findAndCountAll({ where: { [Op.and]: filterClauses(eventId, filters) }, order: [['fullName', 'ASC'], ['id', 'ASC']], limit: pg.limit, offset: pg.offset, attributes: ['id', 'fullName', 'email'] });
  const ids = rows.map((u) => u.id);
  const [tickets, regs, consentRows, passes] = await Promise.all([
    models.Ticket.findAll({ where: { eventId, holderUserId: { [Op.in]: ids } } }),
    models.Registration.findAll({ where: { eventId, userId: { [Op.in]: ids } } }),
    models.ConsentRecord.findAll({ where: { eventId, userId: { [Op.in]: ids }, isCurrent: true, granted: true } }),
    models.PassType.findAll({ where: { eventId } }),
  ]);
  const passName = new Map(passes.map((p) => [p.id, p.name]));
  const data = rows.map((u) => {
    // with a pass/status filter the row shows the ticket that matched it
    const mine = tickets.filter((t) => t.holderUserId === u.id && (!filters.passTypeId || t.passTypeId === filters.passTypeId) && (!filters.ticketStatus || t.status === filters.ticketStatus));
    const ticket = mine.length ? bestTicket(mine) : null;
    const granted = consentRows.filter((c) => c.userId === u.id).map((c) => c.purpose);
    const reg = regs.find((r) => r.userId === u.id);
    return {
      userId: u.id, name: u.fullName, email: u.email,
      pass: ticket ? { id: ticket.passTypeId, name: passName.get(ticket.passTypeId) || null } : null,
      ticket: ticket ? { id: ticket.id, publicCode: ticket.publicCode, status: ticket.status } : null,
      checkedIn: mine.some((t) => t.checkedInAt), checkedInAt: mine.map((t) => t.checkedInAt).filter(Boolean).sort((a, b) => b - a)[0] || null,
      consents: Object.fromEntries(Object.keys(CHIP).map((p) => [p, granted.includes(p)])),
      consentChips: Object.keys(CHIP).filter((p) => granted.includes(p)).map((p) => CHIP[p]),
      registeredAt: reg ? (reg.completedAt || reg.startedAt) : (ticket ? ticket.issuedAt : null),
    };
  });
  return { rows: data, meta: buildMeta(pg, count) };
}

async function detail(req, userId) {
  const eventId = req.ctx.event.id;
  if (!isUuid(userId)) throw notFound('Attendee');
  const known = await models.User.findOne({ where: { [Op.and]: [{ id: userId }, { id: { [Op.in]: sequelize.literal(attendeeIds(eventId)) } }] } });
  if (!known) throw notFound('Attendee');
  const canSeePhone = req.ctx.permissions.has('attendees.write');
  const [registration, profile, states, tickets, changes, passes] = await Promise.all([
    models.Registration.findOne({ where: { eventId, userId } }),
    models.ProfessionalProfile.findOne({ where: { eventId, userId } }),
    consents.getStates(userId, eventId),
    models.Ticket.findAll({ where: { eventId, holderUserId: userId }, include: [{ model: models.Order, as: 'order', attributes: ['id', 'orderNumber'] }], order: [['createdAt', 'DESC']] }),
    models.AuditEvent.findAll({ where: { eventId, [Op.or]: [{ objectType: 'attendee', objectId: userId }, { objectType: 'ticket', objectId: { [Op.in]: (await models.Ticket.findAll({ where: { eventId, holderUserId: userId }, attributes: ['id'] })).map((t) => t.id) } }] }, order: [['createdAt', 'DESC']], limit: 10 }),
    models.PassType.findAll({ where: { eventId } }),
  ]);
  const passName = new Map(passes.map((p) => [p.id, p.name]));
  return {
    userId: known.id,
    profile: {
      fullName: known.fullName, email: known.email, emailVerified: Boolean(known.emailVerifiedAt), phone: canSeePhone ? known.phone : (known.phone ? `${known.phone.slice(0, 3)}****` : null),
      headline: known.headline, preferredLanguage: known.preferredLanguage, answers: registration ? registration.answers : {},
      professional: profile ? { displayName: profile.displayName, company: profile.company, jobTitle: profile.jobTitle, interests: profile.interests, sectors: profile.sectors } : null,
    },
    registration: registration ? { id: registration.id, status: registration.status, formVersion: registration.formVersion, registeredAt: registration.completedAt || registration.startedAt } : null,
    consents: states,
    tickets: tickets.map((t) => ({ id: t.id, publicCode: t.publicCode, status: t.status, passName: passName.get(t.passTypeId) || null, orderId: t.orderId, orderNumber: t.order ? t.order.orderNumber : null, checkedInAt: t.checkedInAt, issuedAt: t.issuedAt })),
    recentChanges: changes.map((a) => ({ id: a.id, action: a.action, actor: a.actorLabel, reason: a.reason, before: a.before, after: a.after, at: a.createdAt })),
  };
}

/** RG-007: admin-assisted correction, reason mandatory, before/after audited. Profile fields only — never consents. */
async function correct(req, userId, { reason, answers, ...fields }) {
  const eventId = req.ctx.event.id;
  await detail(req, userId); // 404 unless the user is an attendee of THIS event
  const user = await models.User.findByPk(userId);
  const registration = answers ? await models.Registration.findOne({ where: { eventId, userId } }) : null;
  const patch = Object.fromEntries(EDITABLE_PROFILE_FIELDS.filter((k) => k in fields).map((k) => [k, fields[k]]));
  const before = Object.fromEntries(Object.keys(patch).map((k) => [k, user[k]]));
  const after = { ...patch };
  if (registration) {
    before.answers = Object.fromEntries(Object.keys(answers).map((k) => [k, registration.answers[k] ?? null]));
    after.answers = answers;
  }
  await sequelize.transaction(async (t) => {
    if (Object.keys(patch).length) await user.update(patch, { transaction: t });
    if (registration) await registration.update({ answers: { ...registration.answers, ...answers } }, { transaction: t });
    await audit.record(req, { eventId, action: 'attendee.corrected', objectType: 'attendee', objectId: userId, objectLabel: user.fullName, before, after, reason, transaction: t });
  });
  return detail(req, userId);
}

module.exports = { list, detail, correct, EDITABLE_PROFILE_FIELDS };
