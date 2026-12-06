'use strict';

/**
 * Volunteer opportunities (mobile M-05 «فرص تطوع», M-08e organizer profile, M-17a details) and their organizer CRUD.
 *
 * Contract used by other modules (Home, organizer profile):
 *   listOpen({ user, lang, limit, organizerId?, eventId? })  → the same cards as GET /v1/volunteer-opportunities
 *   countOpenForOrganization(organizationId)                 → number of open opportunities of an organizer
 *
 * A role's free spots are `capacity - acceptedCount`; `acceptedCount` only changes in applications.service
 * inside a transaction holding the role row lock.
 */
const { Op, fn, col: sqlCol } = require('sequelize');
const { sequelize, models } = require('../../database');
const C = require('../../shared/constants');
const { conflict, notFound, unprocessable } = require('../../shared/errors');
const { pick } = require('../../shared/i18n');
const audit = require('../../shared/services/audit');

const { VOLUNTEER_OPPORTUNITY_STATUS: S, VOLUNTEER_APPLICATION_STATUS: A } = C;

/** Same visibility rule as `publicEvent`: drafts, archived and platform-hidden events do not exist for attendees. */
const visibleEventWhere = () => ({ hiddenByPlatform: false, status: { [Op.in]: [C.EVENT_STATUS.PUBLISHED, C.EVENT_STATUS.OPEN, C.EVENT_STATUS.CLOSED] } });

const eventInclude = () => ({ model: models.Event, as: 'event', required: true, where: visibleEventWhere() });
const organizationInclude = () => ({ model: models.Organization, as: 'organization', attributes: ['id', 'name', 'nameAr', 'logoUrl', 'verified'] });

const remainingOf = (role) => Math.max(role.capacity - role.acceptedCount, 0);
const sortRoles = (roles) => [...roles].sort((a, b) => a.sortOrder - b.sortOrder || new Date(a.createdAt) - new Date(b.createdAt));

async function rolesByOpportunity(opportunityIds, transaction) {
  const map = new Map(opportunityIds.map((id) => [id, []]));
  if (!opportunityIds.length) return map;
  const roles = await models.VolunteerRole.findAll({ where: { opportunityId: { [Op.in]: opportunityIds } }, transaction });
  for (const r of roles) map.get(r.opportunityId).push(r);
  for (const [id, list] of map) map.set(id, sortRoles(list));
  return map;
}

/** The caller's live (not cancelled) application per opportunity. */
async function myApplications(user, opportunityIds) {
  const map = new Map();
  if (!user || !opportunityIds.length) return map;
  const rows = await models.VolunteerApplication.findAll({
    where: { userId: user.id, opportunityId: { [Op.in]: opportunityIds }, status: { [Op.ne]: A.CANCELLED } },
    attributes: ['id', 'opportunityId', 'status'],
  });
  for (const r of rows) map.set(r.opportunityId, { id: r.id, status: r.status });
  return map;
}

const organizerOf = (organization, lang) => (organization
  ? { id: organization.id, name: lang === 'ar' && organization.nameAr ? organization.nameAr : organization.name, logoUrl: organization.logoUrl, verified: organization.verified }
  : null);

/** Where the shift takes place: the opportunity's own value, else the event's. */
function placeOf(opportunity, event, lang) {
  const own = pick(opportunity.venueName, lang, event.defaultLanguage).text;
  return { venueName: own || event.venueSummary || null, city: opportunity.city || event.city || null };
}

const acceptsApplications = (opportunity, now = new Date()) => opportunity.status === S.OPEN && new Date(opportunity.applicationDeadline) > now;

/** Attendee card / details (M-05, M-08e, M-17a). `opportunity` must carry `event` and `organization`. */
function serializeCard(opportunity, { roles, lang, myApplication = null }) {
  const event = opportunity.event;
  const fb = event.defaultLanguage;
  const roleCards = roles.map((r) => ({ id: r.id, name: pick(r.name, lang, fb).text, capacity: r.capacity, remaining: remainingOf(r) }));
  const spotsRemaining = roleCards.reduce((n, r) => n + r.remaining, 0);
  return {
    id: opportunity.id,
    eventId: event.id,
    eventName: pick(event.name, lang, fb).text,
    coverImageUrl: event.coverImageUrl || null,
    title: pick(opportunity.title, lang, fb).text,
    description: pick(opportunity.description, lang, fb).text,
    status: opportunity.status,
    organizer: organizerOf(opportunity.organization, lang),
    startsAt: opportunity.shiftStartsAt,
    endsAt: opportunity.shiftEndsAt,
    timezone: event.timezone,
    ...placeOf(opportunity, event, lang),
    spotsTotal: roleCards.reduce((n, r) => n + r.capacity, 0),
    spotsRemaining,
    applicationDeadline: opportunity.applicationDeadline,
    roles: roleCards,
    perks: (opportunity.perks || []).map((p) => pick(p, lang, fb).text).filter(Boolean),
    respondWithinDays: opportunity.respondWithinDays,
    canApply: acceptsApplications(opportunity) && spotsRemaining > 0 && !myApplication,
    /** `{ id, status }` of the caller's live application; always null for guests. */
    myApplication,
  };
}

async function toCards(opportunities, { user, lang }) {
  const ids = opportunities.map((o) => o.id);
  const [roles, mine] = await Promise.all([rolesByOpportunity(ids), myApplications(user, ids)]);
  return opportunities.map((o) => serializeCard(o, { roles: roles.get(o.id), lang: lang || o.event.defaultLanguage, myApplication: mine.get(o.id) || null }));
}

/** Open opportunities with a future deadline on visible events, soonest deadline first. Returns `{ rows, total }`. */
async function searchOpen({ user = null, lang, city, organizerId, eventId, limit = 20, offset = 0 } = {}) {
  const and = [{ status: S.OPEN, applicationDeadline: { [Op.gt]: new Date() } }];
  if (organizerId) and.push({ organizationId: organizerId });
  if (eventId) and.push({ eventId });
  if (city) and.push({ [Op.or]: [{ city: { [Op.iLike]: city } }, { city: null, '$event.city$': { [Op.iLike]: city } }] });
  const { rows, count } = await models.VolunteerOpportunity.findAndCountAll({
    where: { [Op.and]: and },
    include: [eventInclude(), organizationInclude()],
    order: [['applicationDeadline', 'ASC'], ['createdAt', 'ASC']],
    limit,
    offset,
    subQuery: false,
  });
  return { rows: await toCards(rows, { user, lang }), total: count };
}

/** Cards for Home «فرص تطوع» and the organizer profile — identical to GET /volunteer-opportunities. */
async function listOpen({ user = null, lang, limit = 10, organizerId, eventId } = {}) {
  return (await searchOpen({ user, lang, limit, organizerId, eventId })).rows;
}

async function countOpenForOrganization(organizationId) {
  return models.VolunteerOpportunity.count({
    where: { organizationId, status: S.OPEN, applicationDeadline: { [Op.gt]: new Date() } },
    include: [{ ...eventInclude(), attributes: [] }],
  });
}

/** An opportunity an attendee may see: open or closed (never draft) on a visible event. */
async function findVisible(id, { transaction } = {}) {
  const opportunity = await models.VolunteerOpportunity.findOne({
    where: { id, status: { [Op.in]: [S.OPEN, S.CLOSED] } },
    include: [eventInclude(), organizationInclude()],
    transaction,
  });
  if (!opportunity) throw notFound('Volunteer opportunity');
  return opportunity;
}

async function getPublic(id, { user = null, lang } = {}) {
  const opportunity = await findVisible(id);
  return (await toCards([opportunity], { user, lang }))[0];
}

// ── Organizer side ──────────────────────────────────────────
const labelOf = (opportunity) => opportunity.title.en || opportunity.title.ar || opportunity.id;

async function applicationCounts(opportunityIds) {
  const byOpportunity = new Map();
  const byRole = new Map();
  if (!opportunityIds.length) return { byOpportunity, byRole };
  const rows = await models.VolunteerApplication.findAll({
    where: { opportunityId: { [Op.in]: opportunityIds } },
    attributes: ['opportunityId', 'roleId', 'status', [fn('COUNT', sqlCol('id')), 'n']],
    group: ['opportunityId', 'roleId', 'status'],
    raw: true,
  });
  for (const r of rows) {
    const n = Number(r.n);
    const o = byOpportunity.get(r.opportunityId) || {};
    o[r.status] = (o[r.status] || 0) + n;
    byOpportunity.set(r.opportunityId, o);
    if (C.VOLUNTEER_PENDING_STATUSES.includes(r.status)) byRole.set(r.roleId, (byRole.get(r.roleId) || 0) + n);
  }
  return { byOpportunity, byRole };
}

/** Admin projection: raw bilingual objects + counters. */
function serializeAdmin(opportunity, roles, counts) {
  const perStatus = counts.byOpportunity.get(opportunity.id) || {};
  const roleRows = roles.map((r) => ({
    id: r.id, name: r.name, capacity: r.capacity, acceptedCount: r.acceptedCount, remaining: remainingOf(r), pendingCount: counts.byRole.get(r.id) || 0, sortOrder: r.sortOrder,
  }));
  return {
    id: opportunity.id,
    eventId: opportunity.eventId,
    organizationId: opportunity.organizationId,
    title: opportunity.title,
    description: opportunity.description,
    status: opportunity.status,
    shiftStartsAt: opportunity.shiftStartsAt,
    shiftEndsAt: opportunity.shiftEndsAt,
    applicationDeadline: opportunity.applicationDeadline,
    venueName: opportunity.venueName,
    city: opportunity.city,
    perks: opportunity.perks,
    respondWithinDays: opportunity.respondWithinDays,
    gate: opportunity.gate,
    reportAt: opportunity.reportAt,
    openedAt: opportunity.openedAt,
    closedAt: opportunity.closedAt,
    roles: roleRows,
    spotsTotal: roleRows.reduce((n, r) => n + r.capacity, 0),
    spotsRemaining: roleRows.reduce((n, r) => n + r.remaining, 0),
    applications: Object.fromEntries(C.values(A).map((s) => [s, perStatus[s] || 0])),
    createdAt: opportunity.createdAt,
    updatedAt: opportunity.updatedAt,
  };
}

async function adminView(opportunities) {
  const ids = opportunities.map((o) => o.id);
  const [roles, counts] = await Promise.all([rolesByOpportunity(ids), applicationCounts(ids)]);
  return opportunities.map((o) => serializeAdmin(o, roles.get(o.id), counts));
}

async function findForEvent(eventId, id, { transaction, lock } = {}) {
  const opportunity = await models.VolunteerOpportunity.findOne({ where: { id, eventId }, transaction, ...(lock ? { lock: transaction.LOCK.UPDATE } : {}) });
  if (!opportunity) throw notFound('Volunteer opportunity');
  return opportunity;
}

async function adminList(event, { status, limit, offset }) {
  const where = { eventId: event.id, ...(status ? { status } : {}) };
  const { rows, count } = await models.VolunteerOpportunity.findAndCountAll({ where, order: [['shiftStartsAt', 'ASC'], ['createdAt', 'ASC']], limit, offset });
  return { rows: await adminView(rows), total: count };
}

async function adminGet(event, id) {
  return (await adminView([await findForEvent(event.id, id)]))[0];
}

function assertSchedule({ shiftStartsAt, shiftEndsAt, applicationDeadline }) {
  if (!(new Date(shiftEndsAt) > new Date(shiftStartsAt))) throw unprocessable('The shift must end after it starts', 'INVALID_SCHEDULE');
  if (new Date(applicationDeadline) > new Date(shiftStartsAt)) throw unprocessable('The application deadline must not be after the shift starts', 'INVALID_SCHEDULE');
}

async function create(req, input) {
  const event = req.ctx.event;
  const { roles, ...data } = input;
  assertSchedule(data);
  const opportunity = await sequelize.transaction(async (t) => {
    const row = await models.VolunteerOpportunity.create(
      { ...data, eventId: event.id, organizationId: event.organizationId, status: S.DRAFT, createdBy: req.user.id, updatedBy: req.user.id },
      { transaction: t },
    );
    await models.VolunteerRole.bulkCreate(
      roles.map((r, i) => ({ eventId: event.id, opportunityId: row.id, name: r.name, capacity: r.capacity, sortOrder: r.sortOrder ?? i })),
      { transaction: t },
    );
    await audit.record(req, { action: 'volunteer_opportunity.created', objectType: 'volunteer_opportunity', objectId: row.id, objectLabel: labelOf(row), after: { ...row.toJSON(), roles }, transaction: t });
    return row;
  });
  return adminGet(event, opportunity.id);
}

/**
 * Replace the role list. Rows are locked so a concurrent acceptance cannot slip under a lowered capacity.
 *   CAPACITY_BELOW_ACCEPTED  capacity lower than the volunteers already accepted in that role
 *   ROLE_HAS_APPLICATIONS    removing a role somebody applied to
 */
async function syncRoles(opportunity, roles, t) {
  const existing = await models.VolunteerRole.findAll({ where: { opportunityId: opportunity.id }, transaction: t, lock: t.LOCK.UPDATE });
  const byId = new Map(existing.map((r) => [r.id, r]));
  const kept = new Set();
  for (const [i, input] of roles.entries()) {
    const sortOrder = input.sortOrder ?? i;
    if (!input.id) {
      await models.VolunteerRole.create({ eventId: opportunity.eventId, opportunityId: opportunity.id, name: input.name, capacity: input.capacity, sortOrder }, { transaction: t });
      continue;
    }
    const row = byId.get(input.id);
    if (!row) throw unprocessable('A role in the list does not belong to this opportunity', 'ROLE_NOT_FOUND', { roleId: input.id });
    if (input.capacity < row.acceptedCount) {
      throw conflict(`${row.acceptedCount} volunteers are already accepted in this role`, 'CAPACITY_BELOW_ACCEPTED', { roleId: row.id, accepted: row.acceptedCount, capacity: input.capacity });
    }
    kept.add(row.id);
    await row.update({ name: input.name, capacity: input.capacity, sortOrder }, { transaction: t });
  }
  for (const row of existing) {
    if (kept.has(row.id)) continue;
    const used = await models.VolunteerApplication.count({ where: { roleId: row.id }, transaction: t });
    if (used) throw conflict('This role has applications and cannot be deleted', 'ROLE_HAS_APPLICATIONS', { roleId: row.id, applications: used });
    await row.destroy({ transaction: t });
  }
}

async function update(req, id, input) {
  const event = req.ctx.event;
  const { roles, ...data } = input;
  await sequelize.transaction(async (t) => {
    const opportunity = await findForEvent(event.id, id, { transaction: t, lock: true });
    const before = opportunity.toJSON();
    assertSchedule({ ...before, ...data });
    await opportunity.update({ ...data, updatedBy: req.user.id }, { transaction: t });
    if (roles) await syncRoles(opportunity, roles, t);
    await audit.record(req, {
      action: 'volunteer_opportunity.updated', objectType: 'volunteer_opportunity', objectId: opportunity.id, objectLabel: labelOf(opportunity),
      before, after: { ...opportunity.toJSON(), ...(roles ? { roles } : {}) }, transaction: t,
    });
  });
  return adminGet(event, id);
}

async function remove(req, id) {
  const event = req.ctx.event;
  await sequelize.transaction(async (t) => {
    const opportunity = await findForEvent(event.id, id, { transaction: t, lock: true });
    const used = await models.VolunteerApplication.count({ where: { opportunityId: opportunity.id }, transaction: t });
    if (used) throw conflict('This opportunity has applications; close it instead of deleting it', 'OPPORTUNITY_HAS_APPLICATIONS', { applications: used });
    const before = opportunity.toJSON();
    await models.VolunteerRole.destroy({ where: { opportunityId: opportunity.id }, transaction: t });
    await opportunity.destroy({ transaction: t });
    await audit.record(req, { action: 'volunteer_opportunity.deleted', objectType: 'volunteer_opportunity', objectId: id, objectLabel: labelOf(opportunity), before, transaction: t });
  });
}

/** draft → open → closed → open (C.VOLUNTEER_OPPORTUNITY_TRANSITIONS). */
async function changeStatus(req, id, to) {
  const event = req.ctx.event;
  await sequelize.transaction(async (t) => {
    const opportunity = await findForEvent(event.id, id, { transaction: t, lock: true });
    const from = opportunity.status;
    if (!C.canTransition(C.VOLUNTEER_OPPORTUNITY_TRANSITIONS, from, to)) {
      throw conflict(`A ${from} opportunity cannot become ${to}`, 'INVALID_OPPORTUNITY_TRANSITION', { from, to });
    }
    if (to === S.OPEN) {
      if (new Date(opportunity.applicationDeadline) <= new Date()) throw unprocessable('Move the application deadline to a future date before opening', 'DEADLINE_PASSED');
      if (!(await models.VolunteerRole.count({ where: { opportunityId: opportunity.id }, transaction: t }))) throw unprocessable('Add at least one role before opening', 'NO_ROLES');
    }
    await opportunity.update({ status: to, updatedBy: req.user.id, ...(to === S.OPEN ? { openedAt: new Date(), closedAt: null } : { closedAt: new Date() }) }, { transaction: t });
    await audit.record(req, {
      action: `volunteer_opportunity.${to === S.OPEN ? 'opened' : 'closed'}`, objectType: 'volunteer_opportunity', objectId: opportunity.id, objectLabel: labelOf(opportunity),
      before: { status: from }, after: { status: to }, transaction: t,
    });
  });
  return adminGet(event, id);
}

module.exports = {
  // contract for other modules
  listOpen,
  countOpenForOrganization,
  // attendee
  searchOpen,
  getPublic,
  findVisible,
  acceptsApplications,
  placeOf,
  organizerOf,
  remainingOf,
  // organizer
  adminList,
  adminGet,
  create,
  update,
  remove,
  open: (req, id) => changeStatus(req, id, S.OPEN),
  close: (req, id) => changeStatus(req, id, S.CLOSED),
};
