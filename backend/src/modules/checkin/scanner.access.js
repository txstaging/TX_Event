'use strict';

/**
 * Scanner endpoints are addressed by device id, not by event id, so the event (and therefore the tenant) is
 * resolved from the DEVICE — never from client input (CK-001). The caller's permissions are then computed for
 * that event exactly like `guard` does for admin routes.
 */
const { models } = require('../../database');
const { notFound, forbidden } = require('../../shared/errors');
const { isUuid } = require('../../shared/middleware/guard');
const { resolvePermissions } = require('../../shared/permissions');
const audit = require('../../shared/services/audit');

/** Sets req.ctx.event/roles/permissions for `event` or throws 404 when the caller has no role on it. */
async function scopeToEvent(req, event, notFoundWhat) {
  const rows = await models.RoleAssignment.findAll({ where: { userId: req.user.id, organizationId: event.organizationId } });
  const assignments = rows.filter((a) => a.eventId === null || a.eventId === event.id);
  if (assignments.length === 0) throw notFound(notFoundWhat);
  req.ctx.event = event;
  req.ctx.roles = [...new Set(assignments.map((a) => a.role))];
  req.ctx.permissions = resolvePermissions(assignments);
}

async function requirePermission(req, permission) {
  if (req.ctx.permissions.has(permission)) return;
  await audit.denied(req, 'access.denied', { objectType: 'route', objectId: `${req.method} ${req.originalUrl.split('?')[0]}`, reason: `missing permission: ${permission}` });
  throw forbidden(`Your role does not allow this action (${permission})`, 'PERMISSION_DENIED');
}

/** Load a device by id, scope the request to its event and require `permission`. */
async function loadDevice(req, deviceId, permission) {
  if (!isUuid(deviceId)) throw notFound('Device');
  const device = await models.ScanDevice.findByPk(deviceId);
  if (!device) throw notFound('Device');
  const event = await models.Event.findByPk(device.eventId);
  if (!event) throw notFound('Device');
  await scopeToEvent(req, event, 'Device');
  await requirePermission(req, permission);
  return { device, event };
}

module.exports = { scopeToEvent, requirePermission, loadDevice };
