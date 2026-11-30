'use strict';

/**
 * Offline operation: signed authorization bundles (CK-005, SRS §10.1) and idempotent batch sync (CK-006, UAT-07).
 */
const { Op } = require('sequelize');
const { sequelize, models } = require('../../database');
const config = require('../../config');
const C = require('../../shared/constants');
const { sha256, hmac, safeEqual } = require('../../shared/crypto');
const counter = require('../../shared/services/counter');
const access = require('../commerce/access.service');
const { processScan, scopedKey } = require('./scan.service');

/** Truncated hash only: the bundle never carries raw QR tokens, so a stolen device cannot mint tickets. */
const ticketHash = (qrToken) => sha256(qrToken).slice(0, 24);

/** Deterministic serialisation: the signature must verify on the device regardless of key order. */
function canonical(payload) {
  const { tickets, ...rest } = payload;
  const head = Object.keys(rest).sort().map((k) => [k, rest[k]]);
  return JSON.stringify([head, tickets.map((t) => [t.h, t.passTypeId, t.status, t.allowReentry])]);
}

const sign = (payload) => hmac(config.scan.bundleSecret, canonical(payload));

/** Verify a bundle's signature and expiry as a device (or a test) would. */
function verifyBundle(bundle, { now = new Date() } = {}) {
  const { signature, ...payload } = bundle;
  return Boolean(signature) && safeEqual(sign(payload), signature) && new Date(payload.expiresAt) > now;
}

async function buildBundle({ event, device }) {
  const [tickets, passTypes] = await Promise.all([
    models.Ticket.findAll({ where: { eventId: event.id, status: { [Op.in]: access.ACTIVE_TICKET_STATUSES } }, attributes: ['qrToken', 'passTypeId', 'status'] }),
    models.PassType.findAll({ where: { eventId: event.id }, attributes: ['id', 'allowReentry'] }),
  ]);
  const reentry = new Map(passTypes.map((p) => [p.id, p.allowReentry]));
  const now = new Date();
  const payload = {
    deviceId: device.id,
    eventId: event.id,
    zoneId: device.zoneId || null,
    sessionId: device.sessionId || null,
    issuedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + config.scan.bundleTtlMinutes * 60_000).toISOString(),
    version: (device.bundleVersion || 0) + 1,
    tickets: tickets
      .map((t) => ({ h: ticketHash(t.qrToken), passTypeId: t.passTypeId, status: t.status, allowReentry: Boolean(reentry.get(t.passTypeId)) }))
      .sort((a, b) => (a.h < b.h ? -1 : 1)),
  };
  await device.update({ bundleVersion: payload.version, bundleIssuedAt: payload.issuedAt, bundleExpiresAt: payload.expiresAt });
  return { ...payload, signature: sign(payload) };
}

const serializeBatch = (batch) => ({
  batchId: batch.id,
  batchNumber: `SB-${batch.batchNumber}`,
  deviceId: batch.deviceId,
  scanCount: batch.scanCount,
  receivedAt: batch.receivedAt,
  result: { admitted: batch.result.admitted || 0, conflicts: batch.result.conflicts || 0, denied: batch.result.denied || 0 },
  scans: batch.result.scans || [],
});

/** Create the batch row once (atomic number allocation); a concurrent twin falls back to the existing row. */
async function openBatch({ event, device, key, scanCount }) {
  const existing = await models.DeviceSyncBatch.findOne({ where: { idempotencyKey: key } });
  if (existing) return existing;
  try {
    return await sequelize.transaction(async (t) => {
      const batchNumber = await counter.next(`syncbatch:${event.id}`, { start: 1, transaction: t });
      return models.DeviceSyncBatch.create({ eventId: event.id, deviceId: device.id, batchNumber, idempotencyKey: key, scanCount, result: {} }, { transaction: t });
    });
  } catch (err) {
    if (err.name !== 'SequelizeUniqueConstraintError') throw err;
    return models.DeviceSyncBatch.findOne({ where: { idempotencyKey: key } });
  }
}

const bucket = (checkIn) => ({ admitted: 'admitted', conflict: 'conflicts', denied: 'denied' }[checkIn.offlineState] || (checkIn.decision === C.SCAN_DECISION.VALID_ENTRY ? 'admitted' : 'denied'));

/**
 * Upload queued scans. Whole batch idempotent by `body.idempotencyKey`; each scan idempotent by its own key.
 * Scans are applied in original scan-time order so "first official admission" follows real-world order.
 */
async function syncBatch({ req, event, device, body }) {
  const batch = await openBatch({ event, device, key: scopedKey(device.id, body.idempotencyKey), scanCount: body.scans.length });
  if (batch.result.done) return { ...serializeBatch(batch), replayed: true };

  const ordered = [...body.scans].sort((a, b) => a.scannedAt - b.scannedAt);
  const totals = { admitted: 0, conflicts: 0, denied: 0 };
  const outcomes = [];
  for (const s of ordered) {
    const r = await processScan({
      req, event, device, source: C.SCAN_SOURCE.OFFLINE_SYNCED, batchId: batch.id,
      scan: { qrToken: s.qrToken, scannedAt: s.scannedAt, sessionId: s.sessionId, key: s.idempotencyKey },
    });
    totals[bucket(r.checkIn)] += 1;
    outcomes.push({ idempotencyKey: s.idempotencyKey, checkInId: r.checkIn.id, decision: r.checkIn.decision, official: r.checkIn.official, offlineState: r.checkIn.offlineState, scannedAt: r.checkIn.scannedAt });
  }
  await batch.update({ result: { ...totals, scans: outcomes, done: true } });
  await device.update({ queuedCount: 0, lastSeenAt: new Date(), status: C.DEVICE_STATUS.ACTIVE });
  return { ...serializeBatch(batch), replayed: false };
}

module.exports = { buildBundle, verifyBundle, ticketHash, syncBatch, serializeBatch };
