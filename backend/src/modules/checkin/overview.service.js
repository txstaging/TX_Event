'use strict';

/** Admin read models for check-in: overview CI-01, scan log CI-02, conflicts/sync CI-04, occupancy CK-009. */
const { Op, fn, col: sqlCol } = require('sequelize');
const { models } = require('../../database');
const C = require('../../shared/constants');
const { paginate } = require('../../shared/http');
const { notFound, conflict } = require('../../shared/errors');
const audit = require('../../shared/services/audit');
const access = require('../commerce/access.service');
const devices = require('./devices.service');
const { serializeBatch } = require('./offline.service');

const pct = (n, d) => (d ? Math.round((n / d) * 1000) / 10 : 0);

async function overview(event) {
  const where = { eventId: event.id };
  const [activeTickets, admitted, totalScans, openConflicts, byDecisionRows, officialRows, deviceList] = await Promise.all([
    models.Ticket.count({ where: { eventId: event.id, status: { [Op.in]: access.ACTIVE_TICKET_STATUSES } } }),
    models.CheckIn.count({ where: { ...where, official: true, sessionId: null }, distinct: true, col: 'ticket_id' }),
    models.CheckIn.count({ where }),
    models.ScanConflict.count({ where: { ...where, status: C.CONFLICT_STATUS.OPEN } }),
    models.CheckIn.findAll({ where, attributes: ['decision', [fn('COUNT', sqlCol('id')), 'count'], [fn('MAX', sqlCol('scanned_at')), 'lastAt']], group: ['decision'], raw: true }),
    models.CheckIn.findAll({ where: { ...where, official: true }, attributes: ['zoneId', 'sessionId', [fn('COUNT', sqlCol('id')), 'admitted']], group: ['zone_id', 'session_id'], raw: true }),
    devices.list(event),
  ]);
  const byDecision = byDecisionRows.map((r) => ({ decision: r.decision, count: Number(r.count), lastAt: r.lastAt }));
  const denied = byDecision.filter((r) => r.decision !== C.SCAN_DECISION.VALID_ENTRY).reduce((s, r) => s + r.count, 0);

  const [zones, sessions] = await Promise.all([
    models.VenueZone.findAll({ where: { eventId: event.id }, attributes: ['id', 'code', 'name'] }),
    models.Session.findAll({ where: { eventId: event.id, id: { [Op.in]: officialRows.map((r) => r.sessionId).filter(Boolean) } }, attributes: ['id', 'title'] }),
  ]);
  const devicesBy = (key, id) => deviceList.rows.filter((d) => d[key] && d[key].id === id);
  const statusOf = (list) => (list.some((d) => d.displayStatus === 'needs_attention') ? 'needs_attention' : list.some((d) => d.displayStatus === 'active') ? 'active' : list.length ? 'offline' : 'no_devices');
  const admittedFor = (pred) => officialRows.filter(pred).reduce((s, r) => s + Number(r.admitted), 0);

  return {
    admissions: { admitted, activeTickets, percent: pct(admitted, activeTickets) },
    totalScans,
    denied,
    openConflicts,
    byDecision,
    byZone: zones.map((z) => ({ zoneId: z.id, code: z.code, name: z.name, admitted: admittedFor((r) => r.zoneId === z.id), devices: devicesBy('zone', z.id).length, status: statusOf(devicesBy('zone', z.id)) })),
    bySession: sessions.map((s) => ({ sessionId: s.id, title: s.title, admitted: admittedFor((r) => r.sessionId === s.id), devices: devicesBy('session', s.id).length, status: statusOf(devicesBy('session', s.id)) })),
    devices: deviceList.counts,
    devicesNeedingAttention: deviceList.rows
      .filter((d) => d.displayStatus === 'needs_attention')
      .map((d) => ({ id: d.id, label: d.label, offlineMinutes: d.offlineMinutes, queuedCount: d.queuedCount, bundleExpiring: d.bundle.expiring, bundleExpiresAt: d.bundle.expiresAt })),
  };
}

async function scanLog(event, query) {
  const where = { eventId: event.id };
  for (const f of ['decision', 'zoneId', 'sessionId', 'source', 'deviceId']) if (query[f]) where[f] = query[f];
  const include = [
    { model: models.Ticket, as: 'ticket', attributes: ['id', 'publicCode', 'holderName'], required: false },
    { model: models.ScanDevice, as: 'device', attributes: ['id', 'label'], required: false },
    { model: models.User, as: 'actor', attributes: ['id', 'fullName'], required: false },
  ];
  if (query.q) {
    const like = { [Op.iLike]: `%${query.q.replace(/[%_]/g, '\\$&')}%` };
    where[Op.or] = [{ '$ticket.public_code$': like }, { '$ticket.holder_name$': like }];
  }
  const { rows, meta } = await paginate(models.CheckIn, query, { where, include, order: [['scannedAt', 'DESC']] }, { defaultSize: 25 });
  const zones = new Map((await models.VenueZone.findAll({ where: { eventId: event.id }, attributes: ['id', 'code', 'name'] })).map((z) => [z.id, z]));
  return {
    meta,
    rows: rows.map((c) => ({
      id: c.id,
      scannedAt: c.scannedAt,
      receivedAt: c.receivedAt,
      ticketCode: c.ticket ? c.ticket.publicCode : null,
      attendee: c.ticket ? c.ticket.holderName : null,
      zone: c.zoneId && zones.get(c.zoneId) ? { id: c.zoneId, code: zones.get(c.zoneId).code, name: zones.get(c.zoneId).name } : null,
      sessionId: c.sessionId,
      device: c.device ? { id: c.device.id, label: c.device.label } : null,
      actor: c.actor ? c.actor.fullName : null,
      decision: c.decision,
      reasonCode: c.reasonCode,
      source: c.source,
      official: c.official,
      offlineState: c.offlineState,
      overrideOfId: c.overrideOfId,
      overrideReason: c.overrideReason,
    })),
  };
}

async function conflicts(event, query) {
  const where = { eventId: event.id };
  if (query.status) where.status = query.status;
  const { rows, meta } = await paginate(models.ScanConflict, query, { where, include: [{ model: models.Ticket, as: 'ticket', attributes: ['publicCode', 'holderName'] }], order: [['createdAt', 'DESC']] });
  const devs = new Map((await models.ScanDevice.findAll({ where: { eventId: event.id }, attributes: ['id', 'label'] })).map((d) => [d.id, d.label]));
  return {
    meta,
    rows: rows.map((c) => ({
      id: c.id,
      type: c.type,
      status: c.status,
      ticketId: c.ticketId,
      ticketCode: c.ticket && c.ticket.publicCode,
      attendee: c.ticket && c.ticket.holderName,
      checkInIds: c.checkInIds,
      devices: c.deviceIds.map((id) => ({ id, label: devs.get(id) || null })),
      originalTimes: c.originalTimes,
      resolution: c.resolution,
      note: c.note,
      resolvedAt: c.resolvedAt,
      createdAt: c.createdAt,
    })),
  };
}

async function resolveConflict(req, event, id, { resolution, note }) {
  const row = await models.ScanConflict.findOne({ where: { id, eventId: event.id } });
  if (!row) throw notFound('Conflict');
  if (row.status !== C.CONFLICT_STATUS.OPEN) throw conflict('This conflict is already resolved', 'CONFLICT_ALREADY_RESOLVED');
  const status = resolution === 'dismissed' ? C.CONFLICT_STATUS.DISMISSED : C.CONFLICT_STATUS.RESOLVED;
  await row.update({ status, resolution, note: note || null, resolvedBy: req.user.id, resolvedAt: new Date() });
  await audit.record(req, { action: 'checkin.conflict_resolved', objectType: 'scan_conflict', objectId: id, objectLabel: row.type, before: { status: C.CONFLICT_STATUS.OPEN }, after: { status, resolution }, reason: note });
  return { id: row.id, type: row.type, status: row.status, resolution: row.resolution, note: row.note, resolvedAt: row.resolvedAt };
}

async function syncBatches(event, query) {
  const { rows, meta } = await paginate(models.DeviceSyncBatch, query, { where: { eventId: event.id }, include: [{ model: models.ScanDevice, as: 'device', attributes: ['id', 'label'] }], order: [['receivedAt', 'DESC']] });
  return { meta, rows: rows.map((b) => ({ ...serializeBatch(b), scans: undefined, device: b.device ? { id: b.device.id, label: b.device.label } : null })) };
}

/** CK-009 (cheap version): official admissions per zone against the optional configured capacity. */
async function occupancy(event) {
  const caps = (event.settings && event.settings.zoneCapacities) || {};
  const [zones, rows] = await Promise.all([
    models.VenueZone.findAll({ where: { eventId: event.id }, attributes: ['id', 'code', 'name'], order: [['sortOrder', 'ASC']] }),
    models.CheckIn.findAll({ where: { eventId: event.id, official: true }, attributes: ['zoneId', [fn('COUNT', sqlCol('id')), 'admitted']], group: ['zone_id'], raw: true }),
  ]);
  const admitted = new Map(rows.map((r) => [r.zoneId, Number(r.admitted)]));
  return zones.map((z) => {
    const capacity = caps[z.id] === undefined ? null : Number(caps[z.id]);
    return { zoneId: z.id, code: z.code, name: z.name, admitted: admitted.get(z.id) || 0, capacity, percent: capacity ? pct(admitted.get(z.id) || 0, capacity) : null };
  });
}

module.exports = { overview, scanLog, conflicts, resolveConflict, syncBatches, occupancy };
