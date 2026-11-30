'use strict';

/**
 * The scan decision engine (CK-001..CK-008). Used by online validation, offline sync and supervisor override.
 *
 * Verdict order (first match wins):
 *   unknown_ticket > wrong_event > revoked/refunded/not_active/expired > wrong_zone (zone, then session)
 *   > duplicate > quota_reached > valid_entry
 * Every attempt is stored as a CheckIn (CK-003); only the first valid entry of a ticket (per scope) is `official`.
 * The ticket row is locked for the duration of the decision so two devices scanning the same pass at the same
 * moment cannot both obtain the official admission (UAT-06).
 */
const { sequelize, models } = require('../../database');
const C = require('../../shared/constants');
const { forbidden, unprocessable, conflict, notFound } = require('../../shared/errors');
const { sha256 } = require('../../shared/crypto');
const { pick } = require('../../shared/i18n');
const { P } = require('../../shared/permissions');
const analytics = require('../../shared/services/analytics');
const audit = require('../../shared/services/audit');
const access = require('../commerce/access.service');
const { markCheckedIn } = require('./ticket-status');

const D = C.SCAN_DECISION;

const MESSAGES = {
  [D.VALID_ENTRY]: { en: 'Entry accepted', ar: 'تم قبول الدخول' },
  [D.DUPLICATE]: { en: 'Ticket already used', ar: 'تم استخدام التذكرة مسبقًا' },
  [D.REVOKED]: { en: 'Ticket revoked', ar: 'التذكرة ملغاة' },
  [D.REFUNDED]: { en: 'Ticket refunded', ar: 'تم استرداد قيمة التذكرة' },
  [D.WRONG_EVENT]: { en: 'Ticket is for another event', ar: 'هذه التذكرة لحدث آخر' },
  [D.WRONG_ZONE]: { en: 'Not allowed in this zone', ar: 'غير مسموح بالدخول إلى هذه المنطقة' },
  [D.QUOTA_REACHED]: { en: 'Capacity reached', ar: 'تم بلوغ السعة القصوى' },
  [D.UNKNOWN_TICKET]: { en: 'Unknown ticket', ar: 'تذكرة غير معروفة' },
  [D.EXPIRED]: { en: 'Ticket expired', ar: 'انتهت صلاحية التذكرة' },
  [D.NOT_ACTIVE]: { en: 'Ticket not active', ar: 'التذكرة غير مفعّلة' },
};

const STATUS_DECISION = {
  [C.TICKET_STATUS.REVOKED]: D.REVOKED,
  [C.TICKET_STATUS.REFUNDED]: D.REFUNDED,
  [C.TICKET_STATUS.EXPIRED]: D.EXPIRED,
  [C.TICKET_STATUS.PENDING]: D.NOT_ACTIVE,
};

/** Idempotency keys are namespaced by device so one tenant can never collide with another's keys. */
const scopedKey = (deviceId, key) => (key ? `${deviceId}:${key}` : null);

/** Gate staff only see "Ahmed S." — no e-mail/phone, never the full surname (privacy, CK-004). */
function minimalName(name) {
  if (!name) return null;
  const [first, ...rest] = String(name).trim().split(/\s+/);
  return rest.length ? `${first} ${rest[rest.length - 1][0]}.` : first;
}

/** DEVICE_NOT_ASSIGNED unless the device is active, and is either unbound to a user or bound to the caller. */
function assertDeviceUsable(req, device) {
  const usable = [C.DEVICE_STATUS.ACTIVE, C.DEVICE_STATUS.OFFLINE].includes(device.status);
  const mine = !device.staffUserId || device.staffUserId === req.user.id || req.ctx.permissions.has(P.CHECKIN_OVERRIDE);
  if (!usable || !mine) throw forbidden('This device is not assigned to you for this event', 'DEVICE_NOT_ASSIGNED');
}

/** When did a ticket become revoked/refunded? Falls back to the ticket's own timestamps. */
async function invalidatedAt(ticket) {
  const row = await models.TicketStatusHistory.findOne({ where: { ticketId: ticket.id, toStatus: ticket.status }, order: [['createdAt', 'DESC']] });
  return (row && row.createdAt) || ticket.revokedAt || ticket.updatedAt;
}

/** Zone first, then (optionally) the session — both through the one entitlement implementation (UAT-03). */
async function entitlementVerdict({ event, ticket, zoneId, session }) {
  if (!(await access.canEnterZone(event.id, ticket.passTypeId, zoneId))) return { reasonCode: 'ZONE_NOT_INCLUDED' };
  if (!session) return null;
  const ctx = { rulesByPass: await access.loadRules(event.id), passTypes: await access.loadPassTypes(event.id) };
  const room = session.roomId ? await models.Room.findByPk(session.roomId) : null;
  const result = access.evaluateSession(ctx, [ticket.passTypeId], session, room);
  if (result.status === C.ACCESS.INCLUDED) return null;
  if (result.status === C.ACCESS.BOOKING_REQUIRED) {
    const booked = ticket.holderUserId && (await models.SessionBooking.count({ where: { sessionId: session.id, userId: ticket.holderUserId, status: 'confirmed' } }));
    return booked ? null : { reasonCode: 'SESSION_NOT_BOOKED' };
  }
  return { reasonCode: result.reasonCode || 'SESSION_NOT_ELIGIBLE' };
}

const advisoryLock = (key, transaction) => sequelize.query('SELECT pg_advisory_xact_lock(hashtext(:key))', { replacements: { key }, transaction });

/** Capacity: session seats (official admissions to that session) and per-zone limits from event settings. */
async function quotaVerdict({ event, zoneId, session, transaction }) {
  if (session && session.capacity !== null && session.capacity !== undefined) {
    await advisoryLock(`quota:${session.id}`, transaction);
    const used = await models.CheckIn.count({ where: { eventId: event.id, sessionId: session.id, official: true }, transaction });
    if (used >= session.capacity) return { reasonCode: 'SESSION_CAPACITY' };
  }
  const cap = zoneId && event.settings && event.settings.zoneCapacities ? Number(event.settings.zoneCapacities[zoneId]) : NaN;
  if (Number.isFinite(cap)) {
    await advisoryLock(`quota:${zoneId}`, transaction);
    const used = await models.CheckIn.count({ where: { eventId: event.id, zoneId, official: true }, transaction });
    if (used >= cap) return { reasonCode: 'ZONE_CAPACITY' };
  }
  return null;
}

/** Open (or extend) a conflict for review. Double admissions of one ticket accumulate in one open conflict. */
async function recordConflict({ event, ticket, type, checkIns, transaction }) {
  const open = type === C.CONFLICT_TYPE.DOUBLE_ADMISSION
    ? await models.ScanConflict.findOne({ where: { eventId: event.id, ticketId: ticket.id, type, status: C.CONFLICT_STATUS.OPEN }, transaction })
    : null;
  if (!open) {
    return models.ScanConflict.create(
      { eventId: event.id, ticketId: ticket.id, type, checkInIds: checkIns.map((c) => c.id), deviceIds: checkIns.map((c) => c.deviceId), originalTimes: checkIns.map((c) => c.scannedAt) },
      { transaction },
    );
  }
  const fresh = checkIns.filter((c) => !open.checkInIds.includes(c.id));
  return open.update(
    {
      checkInIds: [...open.checkInIds, ...fresh.map((c) => c.id)],
      deviceIds: [...open.deviceIds, ...fresh.map((c) => c.deviceId)],
      originalTimes: [...open.originalTimes, ...fresh.map((c) => c.scannedAt)],
    },
    { transaction },
  );
}

/** Ticket invalid by status? Offline scans made before the invalidation are legitimate (CK-008, UAT-22). */
async function statusVerdict({ ticket, offline, scannedAt }) {
  let status = ticket.status;
  let conflictType = null;
  if (status === C.TICKET_STATUS.REVOKED || status === C.TICKET_STATUS.REFUNDED) {
    if (offline && scannedAt < (await invalidatedAt(ticket))) status = C.TICKET_STATUS.ACTIVE;
    else if (offline) conflictType = status === C.TICKET_STATUS.REVOKED ? C.CONFLICT_TYPE.REVOKED_OFFLINE : C.CONFLICT_TYPE.REFUNDED_OFFLINE;
  }
  if (status === C.TICKET_STATUS.ACTIVE || status === C.TICKET_STATUS.CHECKED_IN) return null;
  return { decision: STATUS_DECISION[status], conflictType };
}

/** Decide one scan inside an open transaction with the ticket row locked. Returns the verdict (no writes yet). */
async function decide({ t, event, device, ticket, zoneId, session, scannedAt, offline }) {
  if (!ticket) return { decision: D.UNKNOWN_TICKET };
  if (ticket.eventId !== event.id) return { decision: D.WRONG_EVENT };

  const blocked = await statusVerdict({ ticket, offline, scannedAt });
  if (blocked) return blocked;

  const entitlement = await entitlementVerdict({ event, ticket, zoneId, session });
  if (entitlement) return { decision: D.WRONG_ZONE, reasonCode: entitlement.reasonCode };

  const passType = await models.PassType.findByPk(ticket.passTypeId);
  const prior = await models.CheckIn.findOne({ where: { ticketId: ticket.id, official: true, sessionId: session ? session.id : null }, transaction: t, order: [['scannedAt', 'ASC']] });
  if (prior && !(passType && passType.allowReentry)) {
    // An offline device already let the holder in; the server keeps that scan but flags a second device (UAT-07).
    if (offline && prior.deviceId !== device.id) return { decision: D.VALID_ENTRY, official: false, doubleAdmissionWith: prior };
    return { decision: D.DUPLICATE };
  }
  if (!prior && !offline) {
    const quota = await quotaVerdict({ event, zoneId, session, transaction: t });
    if (quota) return { decision: D.QUOTA_REACHED, reasonCode: quota.reasonCode };
  }
  return { decision: D.VALID_ENTRY, official: !prior };
}

function offlineStateFor(verdict, offline) {
  if (!offline) return null;
  if (verdict.conflictType || verdict.doubleAdmissionWith) return 'conflict';
  return verdict.decision === D.VALID_ENTRY ? 'admitted' : 'denied';
}

async function hydrate({ checkIn, replayed, event }) {
  const [ticket, zone] = await Promise.all([
    checkIn.ticketId ? models.Ticket.findByPk(checkIn.ticketId, { include: [{ model: models.PassType, as: 'passType' }] }) : null,
    checkIn.zoneId ? models.VenueZone.findByPk(checkIn.zoneId) : null,
  ]);
  return { checkIn, ticket, passType: ticket && ticket.passType, zone, replayed, event };
}

async function writeScan({ t, req, event, device, scan, key, source, offline, batchId, session, zoneId, scannedAt }) {
  const ticket = await models.Ticket.findOne({ where: { qrToken: scan.qrToken }, lock: t.LOCK.UPDATE, transaction: t });
  const verdict = await decide({ t, event, device, ticket, zoneId, session, scannedAt, offline });
  const sameEvent = Boolean(ticket && ticket.eventId === event.id);
  const row = await models.CheckIn.create(
    {
      eventId: event.id,
      // A token of another event never links to that event's ticket (reveals nothing, UAT-01).
      ticketId: sameEvent ? ticket.id : null,
      qrFingerprint: sameEvent ? null : sha256(scan.qrToken).slice(0, 12),
      deviceId: device.id,
      actorId: req.user.id,
      zoneId,
      sessionId: session ? session.id : null,
      decision: verdict.decision,
      reasonCode: verdict.reasonCode || verdict.decision,
      source,
      scannedAt,
      receivedAt: new Date(),
      idempotencyKey: key,
      official: Boolean(verdict.official),
      offlineState: offlineStateFor(verdict, offline),
      batchId,
    },
    { transaction: t },
  );
  if (verdict.official) await markCheckedIn(ticket, { actor: req.user, device, transaction: t, event });
  if (verdict.conflictType) await recordConflict({ event, ticket, type: verdict.conflictType, checkIns: [row], transaction: t });
  if (verdict.doubleAdmissionWith) await recordConflict({ event, ticket, type: C.CONFLICT_TYPE.DOUBLE_ADMISSION, checkIns: [verdict.doubleAdmissionWith, row], transaction: t });
  return row;
}

/**
 * Process one scan. `scan` = { qrToken, scannedAt, sessionId, key }. Idempotent by (device, key).
 * Returns { checkIn, ticket, passType, zone, replayed, event }.
 */
async function processScan({ req, event, device, scan, source, batchId = null }) {
  const key = scopedKey(device.id, scan.key);
  const replay = async () => {
    const existing = key ? await models.CheckIn.findOne({ where: { idempotencyKey: key } }) : null;
    return existing ? hydrate({ checkIn: existing, replayed: true, event }) : null;
  };
  const replayed = await replay();
  if (replayed) return replayed;

  const offline = source === C.SCAN_SOURCE.OFFLINE_SYNCED;
  const sessionId = scan.sessionId || device.sessionId || null;
  const session = sessionId ? await models.Session.findOne({ where: { id: sessionId, eventId: event.id } }) : null;
  const args = { req, event, device, scan, key, source, offline, batchId, session, zoneId: device.zoneId || null, scannedAt: scan.scannedAt || new Date() };

  try {
    const checkIn = await sequelize.transaction((t) => writeScan({ ...args, t }));
    const accepted = checkIn.decision === D.VALID_ENTRY;
    analytics.track(accepted ? C.ANALYTICS.SCAN_ACCEPTED : C.ANALYTICS.SCAN_DENIED, { req, eventId: event.id, channel: 'scanner', metadata: { decision: checkIn.decision, source } });
    return hydrate({ checkIn, replayed: false, event });
  } catch (err) {
    if (err.name === 'SequelizeUniqueConstraintError') {
      const again = await replay();
      if (again) return again;
    }
    throw err;
  }
}

/** Scanner response (CK-004): decision, official flag, minimal display identity, bilingual message. */
function serializeVerdict({ checkIn, ticket, passType, zone, event }) {
  const lang = event.defaultLanguage;
  return {
    checkInId: checkIn.id,
    decision: checkIn.decision,
    reasonCode: checkIn.reasonCode,
    official: checkIn.official,
    offlineState: checkIn.offlineState,
    scannedAt: checkIn.scannedAt,
    display: {
      holderName: ticket ? minimalName(ticket.holderName) : null,
      passName: passType ? pick(passType.name, lang, event.fallbackLanguage).text : null,
      publicCode: ticket ? ticket.publicCode : null,
      zoneLabel: zone ? pick(zone.name, lang, event.fallbackLanguage).text || zone.code : null,
    },
    message: MESSAGES[checkIn.decision],
  };
}

/** Supervisor override (CK-007, DEC-CK-01): only wrong_zone / quota_reached / duplicate may be overridden. */
async function overrideScan({ req, event, original, reason }) {
  if (!C.OVERRIDABLE_DECISIONS.includes(original.decision) || !original.ticketId) {
    throw unprocessable(`A "${original.decision}" scan cannot be overridden`, 'NOT_OVERRIDABLE');
  }
  if (await models.CheckIn.findOne({ where: { overrideOfId: original.id } })) throw conflict('This scan was already overridden', 'ALREADY_OVERRIDDEN');

  const row = await sequelize.transaction(async (t) => {
    const ticket = await models.Ticket.findOne({ where: { id: original.ticketId, eventId: event.id }, lock: t.LOCK.UPDATE, transaction: t });
    if (!ticket) throw notFound('Ticket');
    const prior = await models.CheckIn.findOne({ where: { ticketId: ticket.id, official: true, sessionId: original.sessionId || null }, transaction: t });
    const created = await models.CheckIn.create(
      {
        eventId: event.id,
        ticketId: ticket.id,
        deviceId: original.deviceId,
        actorId: req.user.id,
        zoneId: original.zoneId,
        sessionId: original.sessionId,
        decision: D.VALID_ENTRY,
        reasonCode: 'supervisor_override',
        source: original.source,
        scannedAt: new Date(),
        receivedAt: new Date(),
        official: !prior,
        overriddenBy: req.user.id,
        overrideReason: reason,
        overrideOfId: original.id,
      },
      { transaction: t },
    );
    if (!prior) await markCheckedIn(ticket, { actor: req.user, device: null, transaction: t, event });
    await audit.record(req, { action: 'checkin.override', objectType: 'check_in', objectId: created.id, objectLabel: 'Override logged', before: { decision: original.decision }, after: { decision: D.VALID_ENTRY }, reason, transaction: t });
    return created;
  });
  analytics.track(C.ANALYTICS.SCAN_ACCEPTED, { req, eventId: event.id, channel: 'scanner', metadata: { decision: D.VALID_ENTRY, override: true } });
  return row;
}

module.exports = { processScan, serializeVerdict, overrideScan, assertDeviceUsable, scopedKey, minimalName, MESSAGES };
