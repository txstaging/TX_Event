'use strict';

/**
 * Tenant / event isolation + RBAC (SRS PL-002, PL-003, UAT-01, UAT-23).
 *
 * Admin routes are written as:
 *
 *   router.get('/admin/events/:eventId/sessions', ...guard(P.CONTENT_READ), handler);
 *
 * `guard(permission)` = authenticate → eventScope → requirePermission(permission).
 *
 * eventScope
 *   - loads the event named by `:eventId`
 *   - resolves the caller's role assignments for that event's organization (org-wide owner roles + event roles)
 *   - answers **404** (not 403) when the caller has no relationship with the event, so a guessed id from
 *     another tenant never confirms that it exists
 *   - sets req.ctx.event, req.ctx.roles, req.ctx.permissions
 *
 * requirePermission
 *   - 403 + an audit entry (`access.denied`) when the caller's role lacks the permission
 */
const { Op } = require('sequelize');
const { models } = require('../../database');
const { authenticate } = require('./auth');
const { notFound, forbidden } = require('../errors');
const { resolvePermissions, P } = require('../permissions');
const audit = require('../services/audit');
const { EVENT_STATUS } = require('../constants');

/** UUID shape check so a malformed id is a 404 rather than a database error. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v) => typeof v === 'string' && UUID.test(v);

/** Permissions a platform administrator has on any event (no attendee PII or finance data — SRS §4). */
const PLATFORM_ADMIN_PERMISSIONS = new Set([P.EVENTS_READ, P.EVENTS_WRITE, P.EVENTS_STATUS, P.EVENTS_PUBLISH, P.AI_BUDGET_SET, P.AI_READ, P.AUDIT_READ, P.REPORTS_READ, P.TEAM_READ]);

/** Load the caller's assignments for an organization (cached per request). */
async function loadAssignments(req, organizationId) {
  const rows = await models.RoleAssignment.findAll({ where: { userId: req.user.id, organizationId } });
  return rows;
}

async function eventScope(req, res, next) {
  try {
    const { eventId } = req.params;
    if (!isUuid(eventId)) return next(notFound('Event'));
    const event = await models.Event.findByPk(eventId);
    if (!event) return next(notFound('Event'));

    let roles = [];
    let permissions;

    if (req.user.isPlatformAdmin) {
      roles = ['platform_admin'];
      permissions = PLATFORM_ADMIN_PERMISSIONS;
    } else {
      const assignments = (await loadAssignments(req, event.organizationId)).filter((a) => a.eventId === null || a.eventId === event.id);
      if (assignments.length === 0) {
        await audit.denied(req, 'access.denied', { eventId: event.id, organizationId: event.organizationId, objectType: 'event', objectId: event.id, reason: 'no role on event' });
        return next(notFound('Event'));
      }
      roles = [...new Set(assignments.map((a) => a.role))];
      permissions = resolvePermissions(assignments);
    }

    req.ctx.event = event;
    req.ctx.roles = roles;
    req.ctx.permissions = permissions;
    return next();
  } catch (err) {
    return next(err);
  }
}

/** Require ALL of the listed permissions. */
const requirePermission = (...needed) => async (req, res, next) => {
  try {
    const have = req.ctx.permissions || new Set();
    const missing = needed.filter((p) => !have.has(p));
    if (missing.length === 0) return next();
    await audit.denied(req, 'access.denied', { objectType: 'route', objectId: `${req.method} ${req.baseUrl}${req.path}`, reason: `missing permission: ${missing.join(', ')}` });
    return next(forbidden(`Your role does not allow this action (${missing.join(', ')})`, 'PERMISSION_DENIED'));
  } catch (err) {
    return next(err);
  }
};

/** Convenience: authenticate + event scope + permission check. Spread into a route. */
const guard = (...permissions) => [authenticate, eventScope, ...(permissions.length ? [requirePermission(...permissions)] : [])];

/** Does the caller hold a permission on the current event? (use inside handlers for field-level rules) */
const can = (req, permission) => Boolean(req.ctx.permissions && req.ctx.permissions.has(permission));

/**
 * Attendee-facing event lookup: only published/open/closed events that are not hidden by the platform.
 * Drafts and archived events are invisible (404) — organizers use the admin routes to preview them.
 */
async function publicEvent(req, res, next) {
  try {
    const { eventId } = req.params;
    if (!isUuid(eventId)) return next(notFound('Event'));
    const event = await models.Event.findOne({
      where: { id: eventId, hiddenByPlatform: false, status: { [Op.in]: [EVENT_STATUS.PUBLISHED, EVENT_STATUS.OPEN, EVENT_STATUS.CLOSED] } },
    });
    if (!event) return next(notFound('Event'));
    req.ctx.event = event;
    return next();
  } catch (err) {
    return next(err);
  }
}

module.exports = { guard, eventScope, requirePermission, publicEvent, can, isUuid, PLATFORM_ADMIN_PERMISSIONS };
