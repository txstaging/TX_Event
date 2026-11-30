'use strict';

/**
 * Organizations (tenants), team accounts and roles.
 *  - Platform admin creates organizations and their Owner account (PA-01).
 *  - Owners create team accounts and grant event-scoped roles (US-01/US-02).
 *  - One staff e-mail belongs to exactly one organization; the same person may hold different roles on different events (PL-003).
 */
const { Op, fn, col: sqlCol } = require('sequelize');
const { sequelize, models } = require('../../database');
const { conflict, notFound, forbidden, badRequest } = require('../../shared/errors');
const { ROLE, USER_STATUS, EXTRA_PERMISSION, ORG_STATUS, values } = require('../../shared/constants');
const { invalidateUser } = require('../../shared/middleware/auth');
const audit = require('../../shared/services/audit');
const authService = require('../auth/auth.service');

const { Organization, User, RoleAssignment, Event, RefreshToken } = models;

const slugify = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_-]+/g, '-').replace(/^-+|-+$/g, '') || 'org';

async function uniqueSlug(base, transaction) {
  const root = slugify(base);
  let slug = root;
  for (let i = 2; await Organization.count({ where: { slug }, transaction }); i += 1) slug = `${root}-${i}`;
  return slug;
}

// ── Organizations (platform admin) ──────────────────────────
async function createOrganization(req, { name, nameAr, ownerName, ownerEmail, defaults }) {
  const email = ownerEmail.trim().toLowerCase();
  if (await User.count({ where: { email } })) throw conflict('An account with this e-mail already exists', 'EMAIL_IN_USE');

  return sequelize.transaction(async (transaction) => {
    const org = await Organization.create({ name, nameAr, slug: await uniqueSlug(name, transaction), defaults: defaults || {}, createdBy: req.user.id }, { transaction });
    const owner = await User.create({ email, fullName: ownerName, organizationId: org.id, status: USER_STATUS.INVITED, createdBy: req.user.id }, { transaction });
    await RoleAssignment.create({ userId: owner.id, organizationId: org.id, eventId: null, role: ROLE.OWNER, createdBy: req.user.id }, { transaction });
    const devToken = await authService.sendInvite(owner, { inviterName: req.user.fullName, roleLabel: 'Organizer owner', transaction });
    await audit.record(req, { action: 'organization.created', organizationId: org.id, objectType: 'organization', objectId: org.id, objectLabel: org.name, after: { name, ownerEmail: email }, transaction });
    return { organization: org, owner: authService.publicUser(owner), ...(devToken ? { devInviteToken: devToken } : {}) };
  });
}

async function listOrganizations({ q, status, limit, offset }) {
  const where = {};
  if (status) where.status = status;
  if (q) where.name = { [Op.iLike]: `%${q}%` };
  const { rows, count } = await Organization.findAndCountAll({ where, order: [['createdAt', 'DESC']], limit, offset });
  const ids = rows.map((o) => o.id);

  const [events, team, owners] = await Promise.all([
    Event.findAll({ attributes: ['organizationId', [fn('COUNT', sqlCol('id')), 'n']], where: { organizationId: ids }, group: ['organizationId'], raw: true }),
    User.findAll({ attributes: ['organizationId', [fn('COUNT', sqlCol('id')), 'n']], where: { organizationId: ids }, group: ['organizationId'], raw: true }),
    RoleAssignment.findAll({ where: { organizationId: ids, role: ROLE.OWNER, eventId: null }, include: [{ model: User, as: 'user', attributes: ['id', 'fullName', 'email', 'status'] }] }),
  ]);
  const countBy = (list) => Object.fromEntries(list.map((r) => [r.organizationId, Number(r.n)]));
  const ev = countBy(events);
  const tm = countBy(team);
  const ownerBy = {};
  owners.forEach((o) => { ownerBy[o.organizationId] = o.user; });

  return {
    count,
    rows: rows.map((o) => ({ ...o.toJSON(), eventCount: ev[o.id] || 0, teamCount: tm[o.id] || 0, owner: ownerBy[o.id] ? { id: ownerBy[o.id].id, fullName: ownerBy[o.id].fullName, email: ownerBy[o.id].email, status: ownerBy[o.id].status } : null })),
  };
}

async function updateOrganization(req, org, patch) {
  const before = org.toJSON();
  if (patch.defaults) patch.defaults = { ...org.defaults, ...patch.defaults };
  await org.update(patch);
  await audit.record(req, { action: 'organization.updated', organizationId: org.id, objectType: 'organization', objectId: org.id, objectLabel: org.name, before, after: org.toJSON() });
  return org;
}

async function setOrganizationStatus(req, org, status) {
  await org.update({ status });
  if (status === ORG_STATUS.DISABLED) {
    const users = await User.findAll({ where: { organizationId: org.id }, attributes: ['id'] });
    await Promise.all(users.map((u) => authService.revokeAllSessions(u.id)));
  }
  await audit.record(req, { action: `organization.${status === ORG_STATUS.ACTIVE ? 'enabled' : 'disabled'}`, organizationId: org.id, objectType: 'organization', objectId: org.id, objectLabel: org.name });
  return org;
}

// ── All events (platform admin) ─────────────────────────────
async function listAllEvents({ q, organizationId, status, visibility, limit, offset }) {
  const where = {};
  if (organizationId) where.organizationId = organizationId;
  if (status) where.status = status;
  if (visibility === 'hidden') where.hiddenByPlatform = true;
  if (visibility === 'visible') where.hiddenByPlatform = false;
  if (q) where[Op.or] = [sequelize.where(sequelize.cast(sequelize.col('Event.name'), 'text'), { [Op.iLike]: `%${q}%` })];
  return Event.findAndCountAll({ where, include: [{ model: Organization, as: 'organization', attributes: ['id', 'name'] }], order: [['startsAt', 'DESC']], limit, offset });
}

async function setEventVisibility(req, event, hidden) {
  await event.update({ hiddenByPlatform: hidden });
  await audit.record(req, { action: hidden ? 'event.hidden_by_platform' : 'event.shown_by_platform', eventId: event.id, organizationId: event.organizationId, objectType: 'event', objectId: event.id, objectLabel: event.slug });
  return event;
}

async function deleteEvent(req, event) {
  await event.destroy(); // soft delete (paranoid)
  await audit.record(req, { action: 'event.deleted_by_platform', eventId: event.id, organizationId: event.organizationId, objectType: 'event', objectId: event.id, objectLabel: event.slug });
}

// ── Team (event-scoped roles) ───────────────────────────────
const ASSIGNABLE_ROLES = [ROLE.EVENT_MANAGER, ROLE.FINANCE, ROLE.GATE_STAFF];

function serializeMember(user, assignments, lastActive, otherEvents) {
  return {
    userId: user.id,
    fullName: user.fullName,
    email: user.email,
    status: user.status,
    roles: assignments.map((a) => ({ assignmentId: a.id, role: a.role, orgWide: a.eventId === null, permissions: a.permissions })),
    role: assignments.map((a) => a.role)[0],
    permissions: [...new Set(assignments.flatMap((a) => a.permissions))],
    otherEvents,
    lastActiveAt: lastActive || user.lastLoginAt,
  };
}

async function listTeam(event, { q, role }) {
  const assignments = await RoleAssignment.findAll({
    where: { organizationId: event.organizationId, [Op.or]: [{ eventId: event.id }, { eventId: null }], ...(role ? { role } : {}) },
    include: [{ model: User, as: 'user', where: q ? { [Op.or]: [{ fullName: { [Op.iLike]: `%${q}%` } }, { email: { [Op.iLike]: `%${q}%` } }] } : undefined }],
  });
  const byUser = new Map();
  assignments.forEach((a) => byUser.set(a.userId, [...(byUser.get(a.userId) || []), a]));
  const userIds = [...byUser.keys()];

  const [activity, others] = await Promise.all([
    RefreshToken.findAll({ attributes: ['userId', [fn('MAX', sqlCol('last_used_at')), 'last']], where: { userId: userIds }, group: ['userId'], raw: true }),
    RoleAssignment.findAll({ attributes: ['userId', [fn('COUNT', sqlCol('id')), 'n']], where: { userId: userIds, eventId: { [Op.and]: [{ [Op.ne]: null }, { [Op.ne]: event.id }] } }, group: ['userId'], raw: true }),
  ]);
  const last = Object.fromEntries(activity.map((r) => [r.userId, r.last]));
  const other = Object.fromEntries(others.map((r) => [r.userId, Number(r.n)]));
  return [...byUser.entries()].map(([id, list]) => serializeMember(list[0].user, list, last[id], other[id] || 0));
}

function assertAssignable(role, permissions) {
  if (!ASSIGNABLE_ROLES.includes(role)) throw badRequest(`Role must be one of: ${ASSIGNABLE_ROLES.join(', ')}`, undefined, 'ROLE_NOT_ASSIGNABLE');
  const bad = (permissions || []).filter((p) => !values(EXTRA_PERMISSION).includes(p));
  if (bad.length) throw badRequest(`Unknown permission(s): ${bad.join(', ')}`);
}

/** US-02 "Create team account": new user (invited) or an existing member of this organization on another event. */
async function addTeamMember(req, event, { fullName, email, role, permissions = [] }) {
  assertAssignable(role, permissions);
  const normalized = email.trim().toLowerCase();

  return sequelize.transaction(async (transaction) => {
    let user = await User.findOne({ where: { email: normalized }, transaction });
    let invited = false;
    if (user) {
      if (user.organizationId !== event.organizationId) throw conflict('This e-mail already belongs to another account', 'EMAIL_IN_USE');
    } else {
      user = await User.create({ email: normalized, fullName, organizationId: event.organizationId, status: USER_STATUS.INVITED, createdBy: req.user.id }, { transaction });
      invited = true;
    }
    const existing = await RoleAssignment.findOne({ where: { userId: user.id, organizationId: event.organizationId, eventId: event.id, role }, transaction });
    if (existing) throw conflict('This person already has that role on this event', 'ROLE_EXISTS');

    const assignment = await RoleAssignment.create({ userId: user.id, organizationId: event.organizationId, eventId: event.id, role, permissions: [...new Set(permissions)], createdBy: req.user.id }, { transaction });
    const devToken = invited ? await authService.sendInvite(user, { inviterName: req.user.fullName, roleLabel: role.replace('_', ' '), eventName: event.name.en || event.name.ar, transaction }) : undefined;
    await audit.record(req, { action: 'team.member_added', objectType: 'user', objectId: user.id, objectLabel: `${user.fullName} · ${role}`, after: { role, permissions, event: event.id }, transaction });
    return { member: serializeMember(user, [assignment], null, 0), ...(devToken ? { devInviteToken: devToken } : {}) };
  });
}

async function loadAssignment(event, userId, assignmentId) {
  const where = { userId, organizationId: event.organizationId, eventId: event.id };
  if (assignmentId) where.id = assignmentId;
  const a = await RoleAssignment.findOne({ where, include: [{ model: User, as: 'user' }] });
  if (!a) throw notFound('Team member');
  return a;
}

/** Change a member's role and/or extra permissions. Granting `supervisor` / `emergency_publishing` is audited. */
async function updateTeamMember(req, event, userId, { role, permissions, assignmentId }) {
  const a = await loadAssignment(event, userId, assignmentId);
  if (userId === req.user.id) throw forbidden('You cannot change your own access', 'SELF_CHANGE');
  const before = { role: a.role, permissions: a.permissions };
  if (role) assertAssignable(role, []);
  if (permissions) assertAssignable(role || a.role, permissions);
  await a.update({ ...(role ? { role } : {}), ...(permissions ? { permissions: [...new Set(permissions)] } : {}) });
  const granted = (a.permissions || []).filter((p) => !before.permissions.includes(p));
  const revoked = before.permissions.filter((p) => !(a.permissions || []).includes(p));
  await audit.record(req, {
    action: granted.length ? `team.granted_${granted.join('+')}` : revoked.length ? `team.revoked_${revoked.join('+')}` : 'team.role_changed',
    objectType: 'user', objectId: userId, objectLabel: `${a.user.fullName}`, before, after: { role: a.role, permissions: a.permissions },
  });
  invalidateUser(userId);
  return serializeMember(a.user, [a], null, 0);
}

async function removeTeamMember(req, event, userId) {
  if (userId === req.user.id) throw forbidden('You cannot remove yourself', 'SELF_CHANGE');
  const rows = await RoleAssignment.findAll({ where: { userId, organizationId: event.organizationId, eventId: event.id }, include: [{ model: User, as: 'user' }] });
  if (!rows.length) throw notFound('Team member');
  await RoleAssignment.destroy({ where: { userId, organizationId: event.organizationId, eventId: event.id } });
  await audit.record(req, { action: 'team.member_removed', objectType: 'user', objectId: userId, objectLabel: rows[0].user.fullName, before: rows.map((r) => ({ role: r.role })) });
}

/** AU-L6: the owner turns an account off/on for the whole organization. */
async function setUserStatus(req, org, userId, status) {
  const user = await User.findOne({ where: { id: userId, organizationId: org.id } });
  if (!user) throw notFound('User');
  if (user.id === req.user.id) throw forbidden('You cannot turn off your own account', 'SELF_CHANGE');
  const isOwner = await RoleAssignment.count({ where: { userId: user.id, role: ROLE.OWNER } });
  if (isOwner && !req.user.isPlatformAdmin) throw forbidden('Only the platform team can change an owner account', 'OWNER_PROTECTED');

  const disabling = status === USER_STATUS.DISABLED;
  await user.update(disabling ? { status, disabledAt: new Date(), disabledBy: req.user.id } : { status: USER_STATUS.ACTIVE, disabledAt: null, disabledBy: null });
  invalidateUser(user.id);
  if (disabling) await authService.revokeAllSessions(user.id);
  await audit.record(req, { action: disabling ? 'user.disabled' : 'user.enabled', organizationId: org.id, objectType: 'user', objectId: user.id, objectLabel: user.fullName });
  return authService.publicUser(user);
}

module.exports = {
  ASSIGNABLE_ROLES,
  createOrganization,
  listOrganizations,
  updateOrganization,
  setOrganizationStatus,
  listAllEvents,
  setEventVisibility,
  deleteEvent,
  listTeam,
  addTeamMember,
  updateTeamMember,
  removeTeamMember,
  setUserStatus,
};
