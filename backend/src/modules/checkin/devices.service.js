'use strict';

/** Scanner devices (CK-001, screen CI-03): CRUD, zone/session/staff assignment, revoke, health status. */
const { models } = require('../../database');
const C = require('../../shared/constants');
const { notFound, conflict, unprocessable } = require('../../shared/errors');
const audit = require('../../shared/services/audit');

/** A device silent for this long is "offline"; offline with unsynced scans (or an expiring bundle) needs attention. */
const OFFLINE_AFTER_MIN = 5;
const ATTENTION_OFFLINE_MIN = 15;
const BUNDLE_EXPIRING_MIN = 15;

const minutesSince = (date, now) => (date ? Math.max(Math.floor((now - new Date(date)) / 60000), 0) : null);

/** active | offline | needs_attention | unassigned | revoked — what chips on CI-03 / CI-01 show. */
function healthOf(device, now = new Date()) {
  if (device.status === C.DEVICE_STATUS.REVOKED) return { displayStatus: 'revoked', offlineMinutes: null, bundleExpiring: false };
  if (device.status === C.DEVICE_STATUS.UNASSIGNED) return { displayStatus: 'unassigned', offlineMinutes: null, bundleExpiring: false };
  const idle = minutesSince(device.lastSeenAt, now);
  const offlineMinutes = idle === null || idle >= OFFLINE_AFTER_MIN ? idle : 0;
  const isOffline = idle === null || idle >= OFFLINE_AFTER_MIN;
  const bundleLeft = device.bundleExpiresAt ? (new Date(device.bundleExpiresAt) - now) / 60000 : null;
  const bundleExpiring = bundleLeft !== null && bundleLeft < BUNDLE_EXPIRING_MIN && (device.queuedCount > 0 || isOffline);
  const attention = (isOffline && (device.queuedCount > 0 || (idle !== null && idle >= ATTENTION_OFFLINE_MIN))) || bundleExpiring;
  return { displayStatus: attention ? 'needs_attention' : isOffline ? 'offline' : 'active', offlineMinutes, bundleExpiring };
}

function serialize(device, now = new Date()) {
  const health = healthOf(device, now);
  const bundleLeft = device.bundleExpiresAt ? Math.floor((new Date(device.bundleExpiresAt) - now) / 60000) : null;
  return {
    id: device.id,
    label: device.label,
    status: device.status,
    displayStatus: health.displayStatus,
    platform: device.platform,
    appVersion: device.appVersion,
    zone: device.zone ? { id: device.zone.id, code: device.zone.code, name: device.zone.name } : null,
    session: device.session ? { id: device.session.id, title: device.session.title } : null,
    staff: device.staff ? { id: device.staff.id, fullName: device.staff.fullName } : null,
    lastSeenAt: device.lastSeenAt,
    offlineMinutes: health.offlineMinutes,
    queuedCount: device.queuedCount,
    bundle: { version: device.bundleVersion, issuedAt: device.bundleIssuedAt, expiresAt: device.bundleExpiresAt, minutesLeft: bundleLeft, expiring: health.bundleExpiring },
    revokedAt: device.revokedAt,
    createdAt: device.createdAt,
  };
}

const INCLUDE = () => [
  { model: models.VenueZone, as: 'zone', attributes: ['id', 'code', 'name'] },
  { model: models.Session, as: 'session', attributes: ['id', 'title'] },
  { model: models.User, as: 'staff', attributes: ['id', 'fullName'] },
];

async function loadDevice(event, id) {
  const device = await models.ScanDevice.findOne({ where: { id, eventId: event.id }, include: INCLUDE() });
  if (!device) throw notFound('Device');
  return device;
}

async function list(event) {
  const now = new Date();
  const rows = (await models.ScanDevice.findAll({ where: { eventId: event.id }, include: INCLUDE(), order: [['label', 'ASC']] })).map((d) => serialize(d, now));
  const counts = { total: rows.length, active: 0, offline: 0, needsAttention: 0, unassigned: 0, revoked: 0 };
  for (const r of rows) counts[{ needs_attention: 'needsAttention' }[r.displayStatus] || r.displayStatus] += 1;
  return { rows, counts };
}

/** Zone/session/staff must belong to THIS event; staff must hold the gate_staff role on it (CK-001). */
async function validateAssignment(event, { zoneId, sessionId, staffUserId }) {
  const problems = [];
  if (zoneId && !(await models.VenueZone.count({ where: { id: zoneId, eventId: event.id } }))) problems.push({ field: 'zoneId', message: 'Zone not found in this event' });
  if (sessionId && !(await models.Session.count({ where: { id: sessionId, eventId: event.id } }))) problems.push({ field: 'sessionId', message: 'Session not found in this event' });
  if (staffUserId) {
    const roles = await models.RoleAssignment.findAll({ where: { userId: staffUserId, organizationId: event.organizationId, role: C.ROLE.GATE_STAFF } });
    if (!roles.some((r) => r.eventId === null || r.eventId === event.id)) problems.push({ field: 'staffUserId', message: 'User must have the gate_staff role on this event' });
  }
  if (problems.length) throw unprocessable('Invalid device assignment', 'INVALID_ASSIGNMENT', problems);
}

const statusFor = (d) => (d.zoneId || d.sessionId ? C.DEVICE_STATUS.ACTIVE : C.DEVICE_STATUS.UNASSIGNED);

async function create(req, event, body) {
  await validateAssignment(event, body);
  if (await models.ScanDevice.count({ where: { eventId: event.id, label: body.label } })) throw conflict('A device with this label already exists', 'DEVICE_LABEL_TAKEN');
  const device = await models.ScanDevice.create({ ...body, eventId: event.id, status: statusFor(body), createdBy: req.user.id });
  await audit.record(req, { action: 'device.created', objectType: 'scan_device', objectId: device.id, objectLabel: device.label, after: serialize(device) });
  return serialize(await loadDevice(event, device.id));
}

async function update(req, event, id, patch) {
  const device = await loadDevice(event, id);
  if (device.status === C.DEVICE_STATUS.REVOKED) throw conflict('A revoked device cannot be changed', 'DEVICE_REVOKED');
  await validateAssignment(event, patch);
  if (patch.label && patch.label !== device.label && (await models.ScanDevice.count({ where: { eventId: event.id, label: patch.label } }))) {
    throw conflict('A device with this label already exists', 'DEVICE_LABEL_TAKEN');
  }
  const before = serialize(device);
  await device.update({ ...patch });
  await device.update({ status: statusFor(device) });
  const fresh = await loadDevice(event, id);
  await audit.record(req, { action: 'device.updated', objectType: 'scan_device', objectId: id, objectLabel: device.label, before, after: serialize(fresh) });
  return serialize(fresh);
}

async function revoke(req, event, id) {
  const device = await loadDevice(event, id);
  if (device.status === C.DEVICE_STATUS.REVOKED) throw conflict('Device is already revoked', 'DEVICE_REVOKED');
  await device.update({ status: C.DEVICE_STATUS.REVOKED, revokedAt: new Date(), bundleExpiresAt: new Date() });
  await audit.record(req, { action: 'device.revoked', objectType: 'scan_device', objectId: id, objectLabel: device.label });
  return serialize(await loadDevice(event, id));
}

async function remove(req, event, id) {
  const device = await loadDevice(event, id);
  if (await models.CheckIn.count({ where: { deviceId: id } })) throw conflict('A device with scan history cannot be deleted; revoke it instead', 'DEVICE_HAS_HISTORY');
  await device.destroy();
  await audit.record(req, { action: 'device.deleted', objectType: 'scan_device', objectId: id, objectLabel: device.label });
}

module.exports = { list, create, update, revoke, remove, loadDevice, serialize, healthOf };
