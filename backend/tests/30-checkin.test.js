'use strict';

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const h = require('./helpers');
const { verifyBundle, ticketHash } = require('../src/modules/checkin/offline.service');

const { models } = h;
let admin; let orgA; let orgB; let event; let eventB;
let gate1; let gate2; let supervisor; let manager;
let zoneMain; let zoneVip; let passStd; let passMulti; let passVip;
let devA; let devB; let devVip; let devUnassigned;
let seq = 0;

const token = () => crypto.randomBytes(24).toString('hex');

async function mkTicket(ev, pass, { status = 'active', name = 'Ahmed Samir Hassan', holder = null } = {}) {
  seq += 1;
  const buyer = holder || (await models.User.create({ email: `buyer${seq}-${crypto.randomBytes(3).toString('hex')}@mail.test`, fullName: name, status: 'active' }));
  const order = await models.Order.create({ eventId: ev.id, orderNumber: 10000 + seq + Math.floor(Math.random() * 100000), buyerUserId: buyer.id, status: 'paid' });
  return models.Ticket.create({
    eventId: ev.id, orderId: order.id, passTypeId: pass.id, holderUserId: buyer.id, holderName: name, holderEmail: buyer.email,
    publicCode: `TKT-${crypto.randomBytes(4).toString('hex').toUpperCase()}${seq}`, qrToken: token(), status, issuedAt: new Date(),
  });
}

const scan = (who, body) => h.api().post('/v1/checkins/validate').set(who.auth).send(body);

before(async () => {
  await h.resetDb();
  await h.createPlatformAdmin();
  admin = await h.staffLogin('root@tx.test');
  orgA = await h.createOrgWithOwner(admin.auth, { name: 'Org A', ownerEmail: 'owner.a@test.dev' });
  orgB = await h.createOrgWithOwner(admin.auth, { name: 'Org B', ownerEmail: 'owner.b@test.dev' });
  event = await h.createEvent(orgA.owner.auth);
  eventB = await h.createEvent(orgB.owner.auth);
  gate1 = await h.addTeamMember(orgA.owner.auth, event.id, { fullName: 'Gate One', email: 'gate1@test.dev', role: 'gate_staff' });
  gate2 = await h.addTeamMember(orgA.owner.auth, event.id, { fullName: 'Gate Two', email: 'gate2@test.dev', role: 'gate_staff' });
  supervisor = await h.addTeamMember(orgA.owner.auth, event.id, { fullName: 'Super Visor', email: 'sup@test.dev', role: 'gate_staff', permissions: ['supervisor'] });
  manager = await h.addTeamMember(orgA.owner.auth, event.id, { fullName: 'Event Manager', email: 'mgr@test.dev', role: 'event_manager' });

  const venue = await models.Venue.create({ eventId: event.id, name: { en: 'CICC' } });
  zoneMain = await models.VenueZone.create({ eventId: event.id, venueId: venue.id, code: 'Z1', name: { en: 'Main Hall', ar: 'القاعة الرئيسية' } });
  zoneVip = await models.VenueZone.create({ eventId: event.id, venueId: venue.id, code: 'Z2', name: { en: 'VIP Lounge' } });
  passStd = await models.PassType.create({ eventId: event.id, key: 'standard', name: { en: 'Standard', ar: 'قياسي' } });
  passMulti = await models.PassType.create({ eventId: event.id, key: 'multi', name: { en: 'Multi-day' }, allowReentry: true });
  passVip = await models.PassType.create({ eventId: event.id, key: 'vip', name: { en: 'VIP' } });
  for (const p of [passStd, passMulti, passVip]) await models.EntitlementRule.create({ eventId: event.id, passTypeId: p.id, subjectType: 'zone', subjectId: zoneMain.id, access: 'included' });
  await models.EntitlementRule.create({ eventId: event.id, passTypeId: passVip.id, subjectType: 'zone', subjectId: zoneVip.id, access: 'included' });
});

test('devices: CRUD, gate_staff-only assignment, revoke, tenant isolation, permissions', async () => {
  const make = (label, extra = {}) => h.api().post(`/v1/admin/events/${event.id}/devices`).set(orgA.owner.auth).send({ label, ...extra });

  const bad = await make('A-00', { staffUserId: manager.user.id, zoneId: zoneMain.id });
  assert.equal(bad.status, 422);
  assert.equal(bad.body.error.code, 'INVALID_ASSIGNMENT');

  const a = await make('A-01', { zoneId: zoneMain.id, staffUserId: gate1.user.id, platform: 'android' });
  assert.equal(a.status, 201);
  assert.equal(a.body.data.status, 'active');
  assert.equal(a.body.data.zone.code, 'Z1');
  assert.equal(a.body.data.staff.fullName, 'Gate One');
  devA = a.body.data;
  devB = (await make('A-02', { zoneId: zoneMain.id, staffUserId: gate2.user.id })).body.data;
  devVip = (await make('V-01', { zoneId: zoneVip.id })).body.data;
  const un = await make('U-01');
  assert.equal(un.body.data.status, 'unassigned');
  devUnassigned = un.body.data;
  assert.equal((await make('A-01')).status, 409);

  const list = await h.api().get(`/v1/admin/events/${event.id}/devices`).set(orgA.owner.auth);
  assert.equal(list.status, 200);
  assert.equal(list.body.data.devices.length, 4);
  assert.equal(list.body.data.counts.total, 4);
  assert.equal(list.body.data.counts.unassigned, 1);

  // gate staff cannot manage devices; other tenants cannot even see the event
  assert.equal((await h.api().post(`/v1/admin/events/${event.id}/devices`).set(gate1.auth).send({ label: 'X' })).status, 403);
  assert.equal((await h.api().get(`/v1/admin/events/${event.id}/devices`).set(orgB.owner.auth)).status, 404);
  assert.equal((await h.api().patch(`/v1/admin/events/${eventB.id}/devices/${devA.id}`).set(orgB.owner.auth).send({ label: 'hack' })).status, 404);

  const patched = await h.api().patch(`/v1/admin/events/${event.id}/devices/${devUnassigned.id}`).set(orgA.owner.auth).send({ zoneId: zoneMain.id });
  assert.equal(patched.body.data.status, 'active');
  const revoked = await h.api().post(`/v1/admin/events/${event.id}/devices/${devUnassigned.id}/revoke`).set(orgA.owner.auth);
  assert.equal(revoked.body.data.status, 'revoked');
  assert.equal((await h.api().patch(`/v1/admin/events/${event.id}/devices/${devUnassigned.id}`).set(orgA.owner.auth).send({ label: 'again' })).status, 409);
});

test('CK-001: unassigned/revoked/foreign devices and wrong roles cannot scan', async () => {
  const t = await mkTicket(event, passStd);
  const rev = await scan(gate1, { qrToken: t.qrToken, deviceId: devUnassigned.id });
  assert.equal(rev.status, 403);
  assert.equal(rev.body.error.code, 'DEVICE_NOT_ASSIGNED');

  const un = (await h.api().post(`/v1/admin/events/${event.id}/devices`).set(orgA.owner.auth).send({ label: 'U-02' })).body.data;
  const res = await scan(gate1, { qrToken: t.qrToken, deviceId: un.id });
  assert.equal(res.status, 403);
  assert.equal(res.body.error.code, 'DEVICE_NOT_ASSIGNED');

  // a device bound to gate1 cannot be used by gate2
  assert.equal((await scan(gate2, { qrToken: t.qrToken, deviceId: devA.id })).body.error.code, 'DEVICE_NOT_ASSIGNED');
  // staff of another tenant: the device does not exist for them
  assert.equal((await scan(orgB.owner, { qrToken: t.qrToken, deviceId: devA.id })).status, 404);
  // event manager has no scan permission
  assert.equal((await scan(manager, { qrToken: t.qrToken, deviceId: devVip.id })).status, 403);
  assert.equal((await h.api().post('/v1/checkins/validate').send({ qrToken: 'x', deviceId: devA.id })).status, 401);
  assert.equal((await scan(gate1, { qrToken: t.qrToken, deviceId: 'not-a-uuid' })).status, 422);
});

test('UAT-06: a single-entry pass scanned twice across devices admits once', async () => {
  const t = await mkTicket(event, passStd);
  const first = await scan(gate1, { qrToken: t.qrToken, deviceId: devA.id });
  assert.equal(first.status, 200);
  assert.equal(first.body.data.decision, 'valid_entry');
  assert.equal(first.body.data.official, true);
  assert.equal(first.body.data.display.holderName, 'Ahmed H.');
  assert.equal(first.body.data.display.passName, 'Standard');
  assert.equal(first.body.data.display.publicCode, t.publicCode);
  assert.equal(first.body.data.display.zoneLabel, 'Main Hall');
  assert.ok(first.body.data.message.en && first.body.data.message.ar);
  assert.equal(JSON.stringify(first.body).includes(t.holderEmail), false);

  const second = await scan(gate2, { qrToken: t.qrToken, deviceId: devB.id });
  assert.equal(second.body.data.decision, 'duplicate');
  assert.equal(second.body.data.official, false);

  await t.reload();
  assert.equal(t.status, 'checked_in');
  assert.equal(await models.CheckIn.count({ where: { ticketId: t.id, official: true } }), 1);
  assert.equal(await models.CheckIn.count({ where: { ticketId: t.id } }), 2);
  const hist = await models.TicketStatusHistory.findOne({ where: { ticketId: t.id, toStatus: 'checked_in' } });
  assert.equal(hist.reasonCode, 'checked_in');
  assert.equal(hist.deviceId, devA.id);

  // truly concurrent scans: exactly one official
  const c = await mkTicket(event, passStd);
  const [r1, r2] = await Promise.all([scan(gate1, { qrToken: c.qrToken, deviceId: devA.id }), scan(gate2, { qrToken: c.qrToken, deviceId: devB.id })]);
  assert.deepEqual([r1, r2].map((r) => r.body.data.decision).sort(), ['duplicate', 'valid_entry']);
  assert.equal(await models.CheckIn.count({ where: { ticketId: c.id, official: true } }), 1);
});

test('CK-002/CK-003: decision codes and stored attempts', async () => {
  const body = (t) => ({ qrToken: t.qrToken, deviceId: devA.id });
  const decision = async (t) => (await scan(gate1, body(t))).body.data.decision;

  assert.equal((await scan(gate1, { qrToken: 'totally-unknown-token', deviceId: devA.id })).body.data.decision, 'unknown_ticket');
  const unknownRow = await models.CheckIn.findOne({ where: { eventId: event.id, decision: 'unknown_ticket' } });
  assert.equal(unknownRow.ticketId, null);
  assert.notEqual(unknownRow.qrFingerprint, 'totally-unknown-token');

  const foreignPass = await models.PassType.create({ eventId: eventB.id, key: 'standard', name: { en: 'B' } });
  const foreign = await mkTicket(eventB, foreignPass);
  const wrong = await scan(gate1, body(foreign));
  assert.equal(wrong.body.data.decision, 'wrong_event');
  assert.equal(wrong.body.data.display.holderName, null);
  assert.equal(wrong.body.data.display.publicCode, null);
  assert.equal(await models.CheckIn.count({ where: { ticketId: foreign.id } }), 0);

  assert.equal(await decision(await mkTicket(event, passStd, { status: 'revoked' })), 'revoked');
  assert.equal(await decision(await mkTicket(event, passStd, { status: 'refunded' })), 'refunded');
  assert.equal(await decision(await mkTicket(event, passStd, { status: 'pending' })), 'not_active');
  assert.equal(await decision(await mkTicket(event, passStd, { status: 'expired' })), 'expired');

  // standard pass has no VIP-lounge rule
  const std = await mkTicket(event, passStd);
  const wz = await scan(gate1, { ...body(std), deviceId: devVip.id }).catch(() => null);
  // devVip is unbound, so any gate staff may use it
  assert.equal(wz.body.data.decision, 'wrong_zone');
  const vip = await mkTicket(event, passVip);
  assert.equal((await scan(gate1, { qrToken: vip.qrToken, deviceId: devVip.id })).body.data.decision, 'valid_entry');

  const attempts = await models.CheckIn.findAll({ where: { ticketId: std.id } });
  assert.equal(attempts.length, 1);
  assert.equal(attempts[0].deviceId, devVip.id);
  assert.equal(attempts[0].actorId, gate1.user.id);
  assert.equal(attempts[0].zoneId, zoneVip.id);
  assert.ok(attempts[0].scannedAt && attempts[0].receivedAt);
});

test('idempotent online scan, re-entry passes and zone capacity', async () => {
  const t = await mkTicket(event, passStd);
  const a = await scan(gate1, { qrToken: t.qrToken, deviceId: devA.id, idempotencyKey: 'k-1' });
  const b = await scan(gate1, { qrToken: t.qrToken, deviceId: devA.id, idempotencyKey: 'k-1' });
  assert.equal(a.body.data.checkInId, b.body.data.checkInId);
  assert.equal(b.body.data.decision, 'valid_entry');
  assert.equal(await models.CheckIn.count({ where: { ticketId: t.id } }), 1);

  const m = await mkTicket(event, passMulti);
  const m1 = await scan(gate1, { qrToken: m.qrToken, deviceId: devA.id });
  const m2 = await scan(gate1, { qrToken: m.qrToken, deviceId: devA.id });
  assert.equal(m1.body.data.official, true);
  assert.equal(m2.body.data.decision, 'valid_entry');
  assert.equal(m2.body.data.official, false);

  // quota: a dedicated zone with capacity 1
  const venue = await models.Venue.findOne({ where: { eventId: event.id } });
  const small = await models.VenueZone.create({ eventId: event.id, venueId: venue.id, code: 'Z9', name: { en: 'Small' } });
  await models.EntitlementRule.create({ eventId: event.id, passTypeId: passStd.id, subjectType: 'zone', subjectId: small.id, access: 'included' });
  await models.Event.update({ settings: { zoneCapacities: { [small.id]: 1 } } }, { where: { id: event.id } });
  const dev = (await h.api().post(`/v1/admin/events/${event.id}/devices`).set(orgA.owner.auth).send({ label: 'S-01', zoneId: small.id })).body.data;
  const q1 = await mkTicket(event, passStd);
  const q2 = await mkTicket(event, passStd);
  assert.equal((await scan(gate1, { qrToken: q1.qrToken, deviceId: dev.id })).body.data.decision, 'valid_entry');
  const full = await scan(gate1, { qrToken: q2.qrToken, deviceId: dev.id });
  assert.equal(full.body.data.decision, 'quota_reached');
  assert.equal(full.body.data.official, false);
  await models.Event.update({ settings: {} }, { where: { id: event.id } });
});

test('session scans: eligibility and per-session capacity', async () => {
  const session = await models.Session.create({ eventId: event.id, title: { en: 'Workshop' }, startsAt: new Date(), endsAt: new Date(Date.now() + 3600e3), capacity: 1, accessGroup: 'workshops', status: 'published' });
  await models.EntitlementRule.create({ eventId: event.id, passTypeId: passVip.id, subjectType: 'session_group', subjectKey: 'workshops', access: 'included' });
  const dev = (await h.api().post(`/v1/admin/events/${event.id}/devices`).set(orgA.owner.auth).send({ label: 'W-01', zoneId: zoneMain.id, sessionId: session.id })).body.data;
  const ok1 = await mkTicket(event, passVip);
  const ok2 = await mkTicket(event, passVip);
  const std = await mkTicket(event, passStd);
  assert.equal((await scan(gate1, { qrToken: std.qrToken, deviceId: dev.id })).body.data.decision, 'wrong_zone');
  assert.equal((await scan(gate1, { qrToken: ok1.qrToken, deviceId: dev.id })).body.data.decision, 'valid_entry');
  assert.equal((await scan(gate1, { qrToken: ok2.qrToken, deviceId: dev.id })).body.data.decision, 'quota_reached');
  assert.equal((await scan(gate1, { qrToken: ok1.qrToken, deviceId: dev.id })).body.data.decision, 'duplicate');
});

test('CK-005: bundle is signed, device-bound, short-lived and carries only active tickets', async () => {
  const live = await mkTicket(event, passStd);
  const dead = await mkTicket(event, passStd, { status: 'revoked' });
  const res = await h.api().get(`/v1/checkins/bundle?deviceId=${devA.id}`).set(gate1.auth);
  assert.equal(res.status, 200);
  const bundle = res.body.data;
  assert.equal(bundle.deviceId, devA.id);
  assert.equal(bundle.eventId, event.id);
  assert.equal(bundle.zoneId, zoneMain.id);
  assert.ok(bundle.version >= 1);
  assert.ok(new Date(bundle.expiresAt) > new Date(bundle.issuedAt));
  const hashes = bundle.tickets.map((x) => x.h);
  assert.ok(hashes.includes(ticketHash(live.qrToken)));
  assert.ok(!hashes.includes(ticketHash(dead.qrToken)));
  assert.ok(bundle.tickets.every((x) => x.h.length === 24 && ['active', 'checked_in'].includes(x.status)));
  assert.equal(JSON.stringify(bundle).includes(live.qrToken), false);

  assert.equal(verifyBundle(bundle), true);
  const tampered = { ...bundle, tickets: [...bundle.tickets, { h: 'f'.repeat(24), passTypeId: passStd.id, status: 'active', allowReentry: false }] };
  assert.equal(verifyBundle(tampered), false);
  assert.equal(verifyBundle({ ...bundle, deviceId: devB.id }), false);
  assert.equal(verifyBundle(bundle, { now: new Date(Date.now() + 24 * 3600e3) }), false);

  const stored = await models.ScanDevice.findByPk(devA.id);
  assert.equal(stored.bundleVersion, bundle.version);
  assert.ok(stored.bundleExpiresAt);
  assert.equal((await h.api().get(`/v1/checkins/bundle?deviceId=${devUnassigned.id}`).set(gate1.auth)).status, 403);
});

test('UAT-07: two offline devices admit the same ticket; duplicate sync is idempotent', async () => {
  const t = await mkTicket(event, passStd);
  const t2 = await mkTicket(event, passStd);
  const t0 = new Date(Date.now() - 60 * 60e3);
  const batch1 = {
    deviceId: devA.id, idempotencyKey: 'batch-A-1',
    scans: [
      { idempotencyKey: 'a-2', qrToken: t2.qrToken, scannedAt: new Date(t0.getTime() + 5000).toISOString() },
      { idempotencyKey: 'a-1', qrToken: t.qrToken, scannedAt: t0.toISOString() },
    ],
  };
  const r1 = await h.api().post('/v1/checkins/sync').set(gate1.auth).send(batch1);
  assert.equal(r1.status, 200);
  assert.deepEqual(r1.body.data.result, { admitted: 2, conflicts: 0, denied: 0 });
  assert.match(r1.body.data.batchNumber, /^SB-\d+$/);
  assert.equal(r1.body.data.scans[0].idempotencyKey, 'a-1'); // processed in scannedAt order

  const stored = await models.CheckIn.findOne({ where: { ticketId: t.id } });
  assert.equal(stored.source, 'offline_synced');
  assert.equal(stored.offlineState, 'admitted');
  assert.equal(stored.official, true);
  assert.equal(new Date(stored.scannedAt).toISOString(), t0.toISOString()); // original scan time preserved

  // same batch re-sent: stored result, nothing created
  const before = await models.CheckIn.count({ where: { eventId: event.id } });
  const again = await h.api().post('/v1/checkins/sync').set(gate1.auth).send(batch1);
  assert.equal(again.body.data.replayed, true);
  assert.equal(again.body.data.batchId, r1.body.data.batchId);
  assert.equal(await models.CheckIn.count({ where: { eventId: event.id } }), before);
  assert.equal(await models.DeviceSyncBatch.count({ where: { eventId: event.id } }), 1);

  // new batch key, same scan keys: per-scan idempotency
  const resent = await h.api().post('/v1/checkins/sync').set(gate1.auth).send({ ...batch1, idempotencyKey: 'batch-A-2' });
  assert.equal(resent.body.data.result.admitted, 2);
  assert.equal(await models.CheckIn.count({ where: { eventId: event.id } }), before);

  // second device admitted the same ticket
  const r2 = await h.api().post('/v1/checkins/sync').set(gate2.auth).send({
    deviceId: devB.id, idempotencyKey: 'batch-B-1',
    scans: [{ idempotencyKey: 'b-1', qrToken: t.qrToken, scannedAt: new Date(t0.getTime() + 2000).toISOString() }],
  });
  assert.deepEqual(r2.body.data.result, { admitted: 0, conflicts: 1, denied: 0 });
  assert.equal(await models.CheckIn.count({ where: { ticketId: t.id, official: true } }), 1);
  assert.equal(await models.CheckIn.count({ where: { ticketId: t.id } }), 2); // later scan kept, not official
  const conflict = await models.ScanConflict.findOne({ where: { ticketId: t.id } });
  assert.equal(conflict.type, 'double_admission');
  assert.equal(conflict.status, 'open');
  assert.equal(conflict.checkInIds.length, 2);
  assert.deepEqual([...conflict.deviceIds].sort(), [devA.id, devB.id].sort());
  assert.equal(conflict.originalTimes.length, 2);

  // queued count reset, batches listed
  await models.ScanDevice.update({ queuedCount: 7 }, { where: { id: devB.id } });
  await h.api().post('/v1/checkins/sync').set(gate2.auth).send({ deviceId: devB.id, idempotencyKey: 'batch-B-2', scans: [] });
  assert.equal((await models.ScanDevice.findByPk(devB.id)).queuedCount, 0);
  const batches = await h.api().get(`/v1/admin/events/${event.id}/checkin/sync-batches`).set(orgA.owner.auth);
  assert.equal(batches.body.data.length, 4);
  assert.ok(batches.body.data.every((b) => b.device.label && b.batchNumber.startsWith('SB-')));
});

test('UAT-22: refunded/revoked tickets are rejected online; offline admissions after invalidation are flagged', async () => {
  const refunded = await mkTicket(event, passStd);
  assert.equal((await scan(gate1, { qrToken: refunded.qrToken, deviceId: devA.id })).body.data.decision, 'valid_entry');
  await refunded.update({ status: 'refunded' });
  const online = await scan(gate1, { qrToken: refunded.qrToken, deviceId: devA.id });
  assert.equal(online.body.data.decision, 'refunded');
  assert.equal(online.body.data.official, false);

  // offline: ticket revoked 10 minutes ago; scan made 5 minutes ago -> flagged. Another scan made BEFORE revocation -> fine.
  const flagged = await mkTicket(event, passStd, { status: 'revoked' });
  await models.TicketStatusHistory.create({ ticketId: flagged.id, eventId: event.id, fromStatus: 'active', toStatus: 'revoked', reasonCode: 'admin_revoke' });
  const early = await mkTicket(event, passStd, { status: 'revoked' });
  await models.TicketStatusHistory.create({ ticketId: early.id, eventId: event.id, fromStatus: 'active', toStatus: 'revoked', reasonCode: 'admin_revoke' });
  const refundedOff = await mkTicket(event, passStd, { status: 'refunded' });
  await models.TicketStatusHistory.create({ ticketId: refundedOff.id, eventId: event.id, fromStatus: 'active', toStatus: 'refunded', reasonCode: 'refund_approved' });

  const res = await h.api().post('/v1/checkins/sync').set(gate1.auth).send({
    deviceId: devA.id, idempotencyKey: 'batch-uat22',
    scans: [
      { idempotencyKey: 'u22-1', qrToken: flagged.qrToken, scannedAt: new Date(Date.now() + 60e3).toISOString() },
      { idempotencyKey: 'u22-2', qrToken: early.qrToken, scannedAt: new Date(Date.now() - 3600e3).toISOString() },
      { idempotencyKey: 'u22-3', qrToken: refundedOff.qrToken, scannedAt: new Date(Date.now() + 60e3).toISOString() },
    ],
  });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.data.result, { admitted: 1, conflicts: 2, denied: 0 });
  const types = (await models.ScanConflict.findAll({ where: { eventId: event.id, type: ['revoked_offline', 'refunded_offline'] } })).map((c) => c.type).sort();
  assert.deepEqual(types, ['refunded_offline', 'revoked_offline']);
  assert.equal((await models.CheckIn.findOne({ where: { ticketId: early.id } })).offlineState, 'admitted');
  await early.reload();
  assert.equal(early.status, 'revoked'); // a revoked ticket is never resurrected

  const conflicts = await h.api().get(`/v1/admin/events/${event.id}/checkin/conflicts?status=open`).set(orgA.owner.auth);
  assert.ok(conflicts.body.data.length >= 2);
  const c = conflicts.body.data.find((x) => x.type === 'revoked_offline');
  assert.ok(c.ticketCode && c.devices[0].label);

  // resolve needs supervisor-level permission
  const forbid = await h.api().post(`/v1/admin/events/${event.id}/checkin/conflicts/${c.id}/resolve`).set(gate1.auth).send({ resolution: 'rejected' });
  assert.equal(forbid.status, 403);
  const ok = await h.api().post(`/v1/admin/events/${event.id}/checkin/conflicts/${c.id}/resolve`).set(orgA.owner.auth).send({ resolution: 'rejected', note: 'Entry reviewed with gate lead' });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.data.status, 'resolved');
  assert.equal((await h.api().post(`/v1/admin/events/${event.id}/checkin/conflicts/${c.id}/resolve`).set(orgA.owner.auth).send({ resolution: 'rejected' })).status, 409);
  assert.equal((await h.api().post(`/v1/admin/events/${eventB.id}/checkin/conflicts/${c.id}/resolve`).set(orgB.owner.auth).send({ resolution: 'rejected' })).status, 404);
});

test('CK-007: only supervisors override, only overridable decisions, always with a reason', async () => {
  const dup = await mkTicket(event, passStd);
  await scan(gate1, { qrToken: dup.qrToken, deviceId: devA.id });
  const denied = (await scan(gate2, { qrToken: dup.qrToken, deviceId: devB.id })).body.data;
  assert.equal(denied.decision, 'duplicate');

  const url = `/v1/admin/events/${event.id}/scans/${denied.checkInId}/override`;
  assert.equal((await h.api().post(url).set(gate1.auth).send({ reason: 'VIP waiting' })).status, 403);
  assert.equal((await h.api().post('/v1/checkins/override').set(gate1.auth).send({ checkInId: denied.checkInId, reason: 'VIP waiting' })).status, 403);
  assert.equal((await h.api().post(url).set(supervisor.auth).send({})).status, 422);

  const res = await h.api().post('/v1/checkins/override').set(supervisor.auth).send({ checkInId: denied.checkInId, reason: 'Holder re-entered after medical visit' });
  assert.equal(res.status, 201);
  assert.equal(res.body.data.decision, 'valid_entry');
  assert.equal(res.body.data.official, false); // ticket already has its official admission
  const row = await models.CheckIn.findByPk(res.body.data.checkInId);
  assert.equal(row.overrideOfId, denied.checkInId);
  assert.equal(row.overriddenBy, supervisor.user.id);
  assert.equal(row.overrideReason, 'Holder re-entered after medical visit');
  assert.ok(await models.AuditEvent.findOne({ where: { eventId: event.id, action: 'checkin.override', objectId: row.id } }));
  assert.equal((await h.api().post(url).set(supervisor.auth).send({ reason: 'again please' })).status, 409);

  // wrong zone override is an official admission for a fresh ticket
  const std = await mkTicket(event, passStd);
  const wz = (await scan(gate1, { qrToken: std.qrToken, deviceId: devVip.id })).body.data;
  const ov = await h.api().post(url.replace(denied.checkInId, wz.checkInId)).set(supervisor.auth).send({ reason: 'Escorted by organiser' });
  assert.equal(ov.status, 201);
  assert.equal(ov.body.data.official, true);
  await std.reload();
  assert.equal(std.status, 'checked_in');

  // revoked / refunded / wrong_event / unknown can never be overridden
  for (const status of ['revoked', 'refunded']) {
    const t = await mkTicket(event, passStd, { status });
    const d = (await scan(gate1, { qrToken: t.qrToken, deviceId: devA.id })).body.data;
    const r = await h.api().post('/v1/checkins/override').set(supervisor.auth).send({ checkInId: d.checkInId, reason: 'Please let them in' });
    assert.equal(r.status, 422);
    assert.equal(r.body.error.code, 'NOT_OVERRIDABLE');
  }
  const foreignPass = await models.PassType.findOne({ where: { eventId: eventB.id } });
  const foreign = await mkTicket(eventB, foreignPass);
  const we = (await scan(gate1, { qrToken: foreign.qrToken, deviceId: devA.id })).body.data;
  assert.equal((await h.api().post(url.replace(denied.checkInId, we.checkInId)).set(supervisor.auth).send({ reason: 'Please let them in' })).body.error.code, 'NOT_OVERRIDABLE');

  // another tenant cannot touch the scan
  assert.equal((await h.api().post('/v1/checkins/override').set(orgB.owner.auth).send({ checkInId: denied.checkInId, reason: 'sneaky override' })).status, 404);
});

test('CI-01/CI-02: overview, scan log filters and search, occupancy, heartbeat', async () => {
  const hb = await h.api().post(`/v1/checkins/devices/${devA.id}/heartbeat`).set(gate1.auth).send({ queuedCount: 4, appVersion: '1.2.3' });
  assert.equal(hb.status, 200);
  assert.equal(hb.body.data.queuedCount, 4);
  assert.equal(hb.body.data.appVersion, '1.2.3');
  assert.equal(hb.body.data.displayStatus, 'active');

  // a device that went quiet with queued scans needs attention
  await models.ScanDevice.update({ lastSeenAt: new Date(Date.now() - 30 * 60e3), queuedCount: 12, bundleExpiresAt: new Date(Date.now() + 5 * 60e3) }, { where: { id: devB.id } });

  const ov = await h.api().get(`/v1/admin/events/${event.id}/checkin/overview`).set(orgA.owner.auth);
  assert.equal(ov.status, 200);
  const d = ov.body.data;
  assert.ok(d.admissions.admitted > 0 && d.admissions.activeTickets >= d.admissions.admitted);
  assert.ok(d.admissions.percent > 0);
  assert.ok(d.totalScans > 0 && d.denied > 0);
  assert.ok(d.openConflicts >= 1);
  assert.ok(d.byDecision.find((r) => r.decision === 'valid_entry' && r.count > 0 && r.lastAt));
  const zone = d.byZone.find((z) => z.code === 'Z1');
  assert.ok(zone.admitted > 0 && zone.devices >= 2);
  const attention = d.devicesNeedingAttention.find((x) => x.id === devB.id);
  assert.equal(attention.queuedCount, 12);
  assert.ok(attention.offlineMinutes >= 29);
  assert.equal(attention.bundleExpiring, true);

  const log = await h.api().get(`/v1/admin/events/${event.id}/checkin/scans?decision=duplicate`).set(orgA.owner.auth);
  assert.ok(log.body.data.length > 0 && log.body.data.every((r) => r.decision === 'duplicate'));
  assert.ok(log.body.data[0].ticketCode && log.body.data[0].device.label && log.body.data[0].actor);
  assert.ok(log.body.meta.total >= 1);
  const bySource = await h.api().get(`/v1/admin/events/${event.id}/checkin/scans?source=offline_synced`).set(orgA.owner.auth);
  assert.ok(bySource.body.data.length > 0 && bySource.body.data.every((r) => r.source === 'offline_synced'));

  const some = log.body.data[0];
  const bySearch = await h.api().get(`/v1/admin/events/${event.id}/checkin/scans?q=${some.ticketCode}`).set(orgA.owner.auth);
  assert.ok(bySearch.body.data.length >= 1 && bySearch.body.data.every((r) => r.ticketCode === some.ticketCode));
  const byName = await h.api().get(`/v1/admin/events/${event.id}/checkin/scans?q=ahmed&pageSize=5`).set(orgA.owner.auth);
  assert.equal(byName.body.data.length, 5);
  assert.equal((await h.api().get(`/v1/admin/events/${event.id}/checkin/scans?decision=revoked&zoneId=${zoneVip.id}`).set(orgA.owner.auth)).body.data.length, 0);

  const occ = await h.api().get(`/v1/admin/events/${event.id}/checkin/occupancy`).set(orgA.owner.auth);
  assert.ok(occ.body.data.find((z) => z.code === 'Z1').admitted > 0);

  // reads are not available to plain gate staff or other tenants
  assert.equal((await h.api().get(`/v1/admin/events/${event.id}/checkin/overview`).set(gate1.auth)).status, 403);
  assert.equal((await h.api().get(`/v1/admin/events/${event.id}/checkin/scans`).set(orgB.owner.auth)).status, 404);
  assert.equal((await h.api().get(`/v1/admin/events/${event.id}/checkin/overview`).set(manager.auth)).status, 200);
});
