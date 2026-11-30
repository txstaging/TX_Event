'use strict';

/**
 * Role → permission map. This is the ONLY place that decides what a role may do
 * (it mirrors the "Roles & permissions matrix" admin screen, US-03, and SRS §4).
 *
 * To change what a role can do (a business change), edit this file — routes only reference
 * permission names via `requirePermission('orders.read')`.
 */
const { ROLE, EXTRA_PERMISSION } = require('./constants');

const P = Object.freeze({
  // events & content
  EVENTS_READ: 'events.read',
  EVENTS_WRITE: 'events.write',
  EVENTS_STATUS: 'events.status',
  EVENTS_PUBLISH: 'events.publish',
  CONTENT_READ: 'content.read',
  CONTENT_WRITE: 'content.write',
  CONTENT_PUBLISH: 'content.publish',
  // commerce
  PASSES_READ: 'passes.read',
  PASSES_WRITE: 'passes.write',
  FORMS_READ: 'forms.read',
  FORMS_WRITE: 'forms.write',
  ORDERS_READ: 'orders.read',
  REFUNDS_REQUEST: 'refunds.request',
  REFUNDS_APPROVE: 'refunds.approve',
  TICKETS_MANAGE: 'tickets.manage', // revoke / reissue
  QUOTAS_WRITE: 'quotas.write', // supervisor
  ATTENDEES_READ: 'attendees.read',
  ATTENDEES_WRITE: 'attendees.write',
  // check-in
  CHECKIN_READ: 'checkin.read',
  CHECKIN_SCAN: 'checkin.scan',
  CHECKIN_OVERRIDE: 'checkin.override', // supervisor
  DEVICES_MANAGE: 'devices.manage',
  // engagement
  NEWS_READ: 'news.read',
  NEWS_WRITE: 'news.write',
  NEWS_APPROVE: 'news.approve',
  NEWS_ALERT: 'news.alert', // emergency publishing
  AI_READ: 'ai.read',
  AI_WRITE: 'ai.write',
  AI_BUDGET_REQUEST: 'ai.budget.request',
  AI_BUDGET_SET: 'ai.budget.set', // platform admin
  MATCHING_READ: 'matching.read',
  MATCHING_WRITE: 'matching.write',
  NOTIFICATIONS_READ: 'notifications.read',
  NOTIFICATIONS_SEND: 'notifications.send',
  VOLUNTEERS_READ: 'volunteers.read', // opportunities + applications (name, e-mail, phone — the applicant consented)
  VOLUNTEERS_MANAGE: 'volunteers.manage', // create/open/close opportunities, review / accept / reject
  // insights & admin
  REPORTS_READ: 'reports.read',
  REPORTS_FINANCE: 'reports.finance',
  EXPORTS_CREATE: 'exports.create',
  AUDIT_READ: 'audit.read',
  TEAM_READ: 'team.read',
  TEAM_WRITE: 'team.write',
  SUPERVISOR_GRANT: 'supervisor.grant',
  SETTINGS_WRITE: 'settings.write',
});

const ALL = Object.values(P);

/** Permissions every role of an event can use to see the event itself. */
const BASE = [P.EVENTS_READ];

const ROLE_PERMISSIONS = {
  // Organizer owner / director: everything for their organization except platform-only actions.
  [ROLE.OWNER]: ALL.filter((p) => p !== P.AI_BUDGET_SET),

  // Event manager / editor: content, news, AI sources/FAQ, notifications; finance is delegated separately.
  [ROLE.EVENT_MANAGER]: [
    ...BASE,
    P.EVENTS_WRITE, P.EVENTS_PUBLISH, P.EVENTS_STATUS,
    P.CONTENT_READ, P.CONTENT_WRITE, P.CONTENT_PUBLISH,
    P.PASSES_READ, P.FORMS_READ, P.FORMS_WRITE,
    P.ATTENDEES_READ,
    P.CHECKIN_READ,
    P.NEWS_READ, P.NEWS_WRITE, P.NEWS_APPROVE,
    P.AI_READ, P.AI_WRITE, P.AI_BUDGET_REQUEST,
    P.MATCHING_READ, P.MATCHING_WRITE,
    P.NOTIFICATIONS_READ, P.NOTIFICATIONS_SEND,
    P.VOLUNTEERS_READ, P.VOLUNTEERS_MANAGE,
    P.REPORTS_READ,
    P.TEAM_READ,
  ],

  // Registration / finance: orders, refunds, invoices; no permission escalation.
  [ROLE.FINANCE]: [
    ...BASE,
    P.PASSES_READ, P.FORMS_READ,
    P.ORDERS_READ, P.REFUNDS_REQUEST, P.TICKETS_MANAGE,
    P.ATTENDEES_READ, P.ATTENDEES_WRITE,
    P.CHECKIN_READ,
    P.REPORTS_READ, P.REPORTS_FINANCE, P.EXPORTS_CREATE,
    P.TEAM_READ,
  ],

  // Gate / room staff: scan tickets for the assigned event/zone. No exports, no finance (UAT-23).
  [ROLE.GATE_STAFF]: [...BASE, P.CHECKIN_SCAN],

  // Partner portal users are scoped by the exhibitor module, not by this map.
  [ROLE.EXHIBITOR_ADMIN]: [...BASE],
  [ROLE.SPEAKER]: [...BASE],
};

/** Extra grants (US-03 "extra permissions"). */
const EXTRA_PERMISSIONS = {
  [EXTRA_PERMISSION.SUPERVISOR]: [P.QUOTAS_WRITE, P.CHECKIN_OVERRIDE, P.CHECKIN_READ, P.ORDERS_READ],
  [EXTRA_PERMISSION.EMERGENCY_PUBLISHING]: [P.NEWS_ALERT, P.NEWS_WRITE, P.NEWS_APPROVE, P.NEWS_READ],
  [EXTRA_PERMISSION.FINANCE_ACCESS]: [P.ORDERS_READ, P.REFUNDS_REQUEST, P.REPORTS_FINANCE, P.EXPORTS_CREATE, P.ATTENDEES_READ],
  [EXTRA_PERMISSION.CONTENT_CREATE]: [P.CONTENT_READ, P.CONTENT_WRITE],
};

/** Resolve the set of permissions for a list of role assignments `[{ role, permissions: [] }]`. */
function resolvePermissions(assignments) {
  const set = new Set();
  for (const a of assignments) {
    (ROLE_PERMISSIONS[a.role] || []).forEach((p) => set.add(p));
    for (const extra of a.permissions || []) (EXTRA_PERMISSIONS[extra] || []).forEach((p) => set.add(p));
  }
  return set;
}

/** Data for the read-only Roles & permissions matrix screen (US-03). */
function permissionMatrix() {
  const roles = [ROLE.OWNER, ROLE.EVENT_MANAGER, ROLE.FINANCE, ROLE.GATE_STAFF];
  return {
    roles,
    permissions: ALL.map((permission) => ({ permission, roles: roles.filter((r) => ROLE_PERMISSIONS[r].includes(permission)) })),
    extraPermissions: Object.entries(EXTRA_PERMISSIONS).map(([name, grants]) => ({ name, grants })),
  };
}

module.exports = { P, ALL, ROLE_PERMISSIONS, EXTRA_PERMISSIONS, resolvePermissions, permissionMatrix };
