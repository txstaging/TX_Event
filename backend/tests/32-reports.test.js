'use strict';

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const h = require('./helpers');
const exportsService = require('../src/modules/reports/exports.service');
const { humanise } = require('../src/modules/reports/dashboard.service');
const { resolvePermissions } = require('../src/shared/permissions');

const { models } = h;
let admin; let orgA; let orgB; let event; let eventB; let finance; let manager; let gate; let pass; let ownerUser;
const DAY = 86_400_000;
const ago = (days) => new Date(Date.now() - days * DAY);
const base = () => `/v1/admin/events/${event.id}`;
let seq = 0;

async function mkAttendee(name, { phone = '+201001234567' } = {}) {
  seq += 1;
  return models.User.create({ email: `att${seq}@mail.test`, fullName: name, phone, status: 'active' });
}

async function mkOrder(user, { paidDaysAgo = 1, total = 50000, status = 'paid', refunded = 0, providerRef = 'PAY-SECRET-123' } = {}) {
  seq += 1;
  const order = await models.Order.create({ eventId: event.id, orderNumber: 90000 + seq, buyerUserId: user.id, buyerName: user.fullName, buyerEmail: user.email, status, totalMinor: total, refundedMinor: refunded, paidAt: ago(paidDaysAgo), provider: 'mock', providerRef, currency: 'EGP' });
  const item = await models.OrderItem.create({ orderId: order.id, eventId: event.id, passTypeId: pass.id, quantity: 1, unitPriceMinor: total, totalMinor: total });
  const ticket = await models.Ticket.create({ eventId: event.id, orderId: order.id, orderItemId: item.id, passTypeId: pass.id, holderUserId: user.id, holderName: user.fullName, holderEmail: user.email, publicCode: `R-${crypto.randomBytes(5).toString('hex')}`, qrToken: crypto.randomBytes(20).toString('hex'), status: 'active' });
  return { order, ticket };
}

async function waitReady(auth, id) {
  for (let i = 0; i < 50; i += 1) {
    const res = await h.api().get(`${base()}/exports/${id}`).set(auth);
    if (res.body.data.status !== 'queued') return res.body.data;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('export did not finish');
}

before(async () => {
  await h.resetDb();
  await h.createPlatformAdmin();
  admin = await h.staffLogin('root@tx.test');
  orgA = await h.createOrgWithOwner(admin.auth, { name: 'Org A', ownerEmail: 'owner.a@test.dev' });
  orgB = await h.createOrgWithOwner(admin.auth, { name: 'Org B', ownerEmail: 'owner.b@test.dev' });
  event = await h.createEvent(orgA.owner.auth);
  eventB = await h.createEvent(orgB.owner.auth);
  ownerUser = orgA.owner.user;
  finance = await h.addTeamMember(orgA.owner.auth, event.id, { fullName: 'Fiona Finance', email: 'fin@test.dev', role: 'finance' });
  manager = await h.addTeamMember(orgA.owner.auth, event.id, { fullName: 'Mona Manager', email: 'mgr@test.dev', role: 'event_manager' });
  gate = await h.addTeamMember(orgA.owner.auth, event.id, { fullName: 'Gus Gate', email: 'gate@test.dev', role: 'gate_staff' });
  pass = await models.PassType.create({ eventId: event.id, key: 'standard', name: { en: 'Standard', ar: 'قياسي' }, status: 'on_sale' });

  // registrations: 3 completed (2 this week, 1 last week), 1 only started
  const people = [];
  for (const [name, days] of [['Ahmed Samir', 1], ['Laila Hassan', 3], ['Omar =cmd()', 9]]) {
    const u = await mkAttendee(name);
    people.push(u);
    await models.Registration.create({ eventId: event.id, userId: u.id, passTypeId: pass.id, status: 'completed', startedAt: ago(days), completedAt: ago(days) });
  }
  const dropped = await mkAttendee('Dropped Dan');
  await models.Registration.create({ eventId: event.id, userId: dropped.id, passTypeId: pass.id, status: 'started', startedAt: ago(2) });
  // orders: two paid this week, one paid last week and refunded
  await mkOrder(people[0], { paidDaysAgo: 1, total: 50000 });
  await mkOrder(people[1], { paidDaysAgo: 2, total: 30000 });
  const refunded = await mkOrder(people[2], { paidDaysAgo: 9, total: 20000, status: 'refunded', refunded: 20000 });
  await mkOrder(dropped, { paidDaysAgo: 1, total: 99900, status: 'pending' });

  // scans
  const zone = await models.VenueZone.create({ eventId: event.id, venueId: (await models.Venue.create({ eventId: event.id, name: { en: 'V' } })).id, code: 'Z1', name: { en: 'Main' } });
  const device = await models.ScanDevice.create({ eventId: event.id, label: 'R-01', zoneId: zone.id, status: 'active' });
  const t0 = await models.Ticket.findOne({ where: { eventId: event.id } });
  await models.CheckIn.create({ eventId: event.id, ticketId: t0.id, deviceId: device.id, zoneId: zone.id, decision: 'valid_entry', official: true, scannedAt: ago(1) });
  await models.CheckIn.create({ eventId: event.id, ticketId: t0.id, deviceId: device.id, zoneId: zone.id, decision: 'duplicate', official: false, scannedAt: ago(1) });
  await models.CheckIn.create({ eventId: event.id, ticketId: refunded.ticket.id, deviceId: device.id, zoneId: zone.id, decision: 'refunded', official: false, scannedAt: ago(0.5), source: 'offline_synced' });
  await t0.update({ status: 'checked_in' });

  // meetings, analytics, sessions, AI
  await models.Meeting.create({ eventId: event.id, requesterId: people[0].id, recipientId: people[1].id, status: 'accepted', startsAt: ago(-1), endsAt: ago(-1.1), createdAt: ago(1) });
  await models.Meeting.create({ eventId: event.id, requesterId: people[1].id, recipientId: people[0].id, status: 'declined', startsAt: ago(-1), endsAt: ago(-1.1), createdAt: ago(1) });
  for (const name of ['news_view', 'news_view', 'news_click', 'session_saved']) await models.AnalyticsEvent.create({ name, eventId: event.id, actorPseudonym: name === 'news_view' ? 'p1' : 'p2', occurredAt: ago(1) });
  await models.Session.create({ eventId: event.id, title: { en: 'Opening keynote' }, startsAt: new Date(Date.now() + 3600e3), endsAt: new Date(Date.now() + 7200e3), capacity: 200, bookedCount: 150, status: 'published' });
  await models.Session.create({ eventId: event.id, title: { en: 'Tomorrow' }, startsAt: new Date(Date.now() + 24 * 3600e3), endsAt: new Date(Date.now() + 25 * 3600e3), status: 'published' });
  await models.CopilotQuery.create({ queryId: `q_${crypto.randomBytes(6).toString('hex')}`, eventId: event.id, userId: people[0].id, confidence: 'grounded', latencyMs: 400, costMinor: 12 });
  await models.CopilotQuery.create({ queryId: `q_${crypto.randomBytes(6).toString('hex')}`, eventId: event.id, userId: people[1].id, confidence: 'unsupported', fallbackReason: 'no_source', latencyMs: 200 });
  await models.AuditEvent.create({ eventId: event.id, organizationId: event.organizationId, actorLabel: 'Sara M.', action: 'refund.approved', objectType: 'refund', objectId: 'rf1', objectLabel: 'RF-0091', before: { status: 'awaiting_approval' }, after: { status: 'refunded' }, correlationId: 'corr-1' });
});

test('DB-01: dashboard KPIs, deltas, series, next sessions, recent activity', async () => {
  const res = await h.api().get(`${base()}/dashboard`).set(finance.auth);
  assert.equal(res.status, 200);
  const d = res.body.data;
  assert.equal(d.kpis.registrations.total, 3);
  assert.equal(d.kpis.registrations.current, 2);
  assert.equal(d.kpis.registrations.previous, 1);
  assert.equal(d.kpis.registrations.deltaPct, 100);
  assert.equal(d.kpis.purchases.current, 2);
  assert.equal(d.kpis.purchases.revenue.current, 80000);
  assert.equal(d.kpis.admissions.admitted, 1);
  assert.equal(d.kpis.admissions.activeTickets, 4); // every seeded order has one active ticket
  assert.equal(d.kpis.scans.current, 3);
  assert.equal(d.kpis.scans.denied.current, 2);
  assert.equal(d.kpis.meetingConversion.requested.current, 2);
  assert.equal(d.kpis.meetingConversion.percent, 50);
  assert.equal(d.kpis.contentActivity.current, 4);
  assert.equal(d.series.registrations.length, 30);
  assert.equal(d.series.registrations.reduce((n, p) => n + p.count, 0), 3);
  assert.equal(d.series.sales.reduce((n, p) => n + p.revenue, 0), 100000);
  assert.equal(d.series.meetings.length, 30);
  assert.ok(d.scansByDecision.find((x) => x.decision === 'valid_entry' && x.count === 1));
  assert.equal(d.nextSessions.length, 1);
  assert.equal(d.nextSessions[0].fillPercent, 75);
  assert.equal(d.recentActivity[0].text.includes('Sara M. · Refund approved RF-0091'), true);
  assert.equal(humanise('refund.approved'), 'Refund approved');

  // finance numbers are hidden from roles without reports.finance
  const m = await h.api().get(`${base()}/dashboard`).set(manager.auth);
  assert.equal(m.status, 200);
  assert.equal(m.body.data.kpis.purchases.revenue, null);
  assert.equal(m.body.data.kpis.purchases.revenueRestricted, true);
  assert.equal('revenue' in m.body.data.series.sales[0], false);
  assert.equal(m.body.data.kpis.purchases.current, 2);

  assert.equal((await h.api().get(`${base()}/dashboard`).set(gate.auth)).status, 403);
  assert.equal((await h.api().get(`${base()}/dashboard`).set(orgB.owner.auth)).status, 404);
  assert.equal((await h.api().get(`${base()}/dashboard`)).status, 401);
});

test('RP-01/RP-02: hub, registrations report with definitions and de-duplication rules', async () => {
  const hub = await h.api().get(`${base()}/reports`).set(manager.auth);
  assert.equal(hub.status, 200);
  assert.equal(hub.body.data.reports.length, 6);
  assert.equal(hub.body.data.reports.find((r) => r.kind === 'purchases').available, false);
  assert.equal((await h.api().get(`${base()}/reports`).set(finance.auth)).body.data.reports.find((r) => r.kind === 'purchases').available, true);

  const res = await h.api().get(`${base()}/reports/registrations`).set(manager.auth);
  assert.equal(res.status, 200);
  const r = res.body.data;
  assert.equal(r.totals.started, 4);
  assert.equal(r.totals.completed, 3);
  assert.equal(r.totals.paid, 3); // people with paid/refunded orders
  assert.equal(r.totals.refunded, 1);
  assert.equal(r.daily.length, 30);
  assert.equal(r.daily.reduce((n, d) => n + d.completed, 0), 3);
  const std = r.byPass.find((p) => p.key === 'standard');
  assert.equal(std.started, 4);
  assert.equal(std.completed, 3);
  assert.equal(std.conversion, 75);
  assert.ok(r.definitions.length >= 4 && r.definitions.every((x) => x.metric && x.definition));
  assert.ok(r.deduplication.length >= 1);

  const ranged = await h.api().get(`${base()}/reports/registrations?from=${ago(2).toISOString().slice(0, 10)}&to=${new Date().toISOString().slice(0, 10)}`).set(manager.auth);
  assert.equal(ranged.body.data.totals.completed, 1);
  assert.equal(ranged.body.data.daily.length, 3);
  assert.equal((await h.api().get(`${base()}/reports/registrations?from=2030-01-01&to=2020-01-01`).set(manager.auth)).status, 422);
  assert.equal((await h.api().get(`${base()}/reports/nonsense`).set(manager.auth)).status, 404);
});

test('other reports: admissions-scans, meetings, news-content, ai-usage', async () => {
  const a = (await h.api().get(`${base()}/reports/admissions-scans`).set(manager.auth)).body.data;
  assert.equal(a.totals.admitted, 1);
  assert.equal(a.totals.scans, 3);
  assert.equal(a.totals.denied, 2);
  assert.ok(a.bySource.find((s) => s.source === 'offline_synced' && s.count === 1));
  assert.ok(a.definitions.length && a.deduplication.length);

  const m = (await h.api().get(`${base()}/reports/meetings`).set(manager.auth)).body.data;
  assert.equal(m.totals.requested, 2);
  assert.equal(m.totals.accepted, 1);
  assert.equal(m.totals.acceptanceRate, 50);

  const n = (await h.api().get(`${base()}/reports/news-content`).set(manager.auth)).body.data;
  assert.equal(n.totals.views, 2);
  assert.equal(n.totals.uniqueViewers, 1);
  assert.equal(n.totals.clicks, 1);
  assert.equal(n.totals.clickThroughRate, 50);

  const ai = (await h.api().get(`${base()}/reports/ai-usage`).set(manager.auth)).body.data;
  assert.equal(ai.totals.queries, 2);
  assert.equal(ai.totals.groundedRate, 50);
  assert.equal(ai.totals.fallbackRate, 50);
  assert.equal(ai.totals.costMinor, null); // finance only
  assert.equal((await h.api().get(`${base()}/reports/ai-usage`).set(finance.auth)).body.data.totals.costMinor, 12);
});

test('UAT-23: finance report is denied to non-finance roles with an audit entry', async () => {
  const ok = await h.api().get(`${base()}/reports/purchases`).set(finance.auth);
  assert.equal(ok.status, 200);
  assert.equal(ok.body.data.totals.orders, 3);
  assert.equal(ok.body.data.totals.grossMinor, 100000);
  assert.equal(ok.body.data.totals.refundedMinor, 20000);
  assert.equal(ok.body.data.totals.netMinor, 80000);
  assert.equal(ok.body.data.currency, 'EGP');
  assert.ok(ok.body.data.definitions.length && ok.body.data.deduplication.length);
  assert.equal((await h.api().get(`${base()}/reports/purchases`).set(orgA.owner.auth)).status, 200);

  const denied = await h.api().get(`${base()}/reports/purchases`).set(manager.auth);
  assert.equal(denied.status, 403);
  assert.equal(denied.body.error.code, 'FINANCE_REQUIRED');
  assert.ok(await models.AuditEvent.findOne({ where: { eventId: event.id, action: 'report.denied', result: 'denied', actorId: manager.user.id } }));

  const gateDenied = await h.api().get(`${base()}/reports/purchases`).set(gate.auth);
  assert.equal(gateDenied.status, 403);
  assert.ok(await models.AuditEvent.findOne({ where: { eventId: event.id, action: 'access.denied', result: 'denied', actorId: gate.user.id } }));
  assert.equal((await h.api().get(`${base()}/reports/purchases`).set(orgB.owner.auth)).status, 404);
});

test('OP-006: exports are queued, masked per role, audited, expiring and event-scoped', async () => {
  // owner sees whole phone numbers; finance gets them masked and the masking is recorded
  const asOwner = await h.api().post(`${base()}/exports`).set(orgA.owner.auth).send({ kind: 'attendees' });
  assert.equal(asOwner.status, 201);
  assert.equal(asOwner.body.data.status, 'queued');
  assert.deepEqual(asOwner.body.data.maskedFields, []);
  const ownerExport = await waitReady(orgA.owner.auth, asOwner.body.data.id);
  assert.equal(ownerExport.status, 'ready');
  assert.equal(ownerExport.rowCount, 4);
  assert.ok(new Date(ownerExport.expiresAt) - Date.now() > 23 * 3600e3 && new Date(ownerExport.expiresAt) - Date.now() <= 24 * 3600e3);

  const dl = await h.api().get(`${base()}/exports/${ownerExport.id}/download`).set(orgA.owner.auth);
  assert.equal(dl.status, 200);
  assert.match(dl.headers['content-type'], /text\/csv/);
  assert.match(dl.headers['content-disposition'], /attachment/);
  assert.ok(dl.text.startsWith('ticketCode,fullName,email,phone,status,passType,issuedAt'));
  assert.ok(dl.text.includes('+201001234567'));
  assert.ok(dl.text.includes("'=cmd()") || !dl.text.includes(',=cmd()')); // formula injection neutralised

  const asFinance = await h.api().post(`${base()}/exports`).set(finance.auth).send({ kind: 'attendees' });
  assert.deepEqual(asFinance.body.data.maskedFields, ['phone']);
  const finExport = await waitReady(finance.auth, asFinance.body.data.id);
  const finCsv = (await h.api().get(`${base()}/exports/${finExport.id}/download`).set(finance.auth)).text;
  assert.equal(finCsv.includes('+201001234567'), false);
  assert.ok(finCsv.includes('*********67'));
  assert.ok(finCsv.includes('att1@mail.test')); // e-mail stays for finance

  // payment references only with reports.finance (policy check on a permission set without it)
  assert.deepEqual(exportsService.maskedFieldsFor(resolvePermissions([{ role: 'event_manager', permissions: [] }])), ['phone', 'paymentRef']);
  assert.deepEqual(exportsService.maskedFieldsFor(resolvePermissions([{ role: 'finance', permissions: [] }])), ['phone']);
  const orders = await h.api().post(`${base()}/exports`).set(orgA.owner.auth).send({ kind: 'orders' });
  await waitReady(orgA.owner.auth, orders.body.data.id);
  const ordersCsv = (await h.api().get(`${base()}/exports/${orders.body.data.id}/download`).set(orgA.owner.auth)).text;
  assert.ok(ordersCsv.includes('PAY-SECRET-123'));

  // audited on create and on download
  const trail = await models.AuditEvent.findAll({ where: { eventId: event.id, objectId: finExport.id } });
  assert.deepEqual(trail.map((a) => a.action).sort(), ['export.created', 'export.downloaded']);

  // permissions & scope
  assert.equal((await h.api().post(`${base()}/exports`).set(manager.auth).send({ kind: 'attendees' })).status, 403);
  assert.equal((await h.api().post(`${base()}/exports`).set(gate.auth).send({ kind: 'attendees' })).status, 403);
  assert.equal((await h.api().post(`${base()}/exports`).set(orgA.owner.auth).send({ kind: 'secrets' })).status, 422);
  assert.equal((await h.api().get(`${base()}/exports/${finExport.id}/download`).set(orgB.owner.auth)).status, 404);
  assert.equal((await h.api().get(`/v1/admin/events/${eventB.id}/exports/${finExport.id}/download`).set(orgB.owner.auth)).status, 404);
  assert.equal((await h.api().get(`${base()}/exports/${finExport.id}/download`).set(manager.auth)).status, 403);

  const list = await h.api().get(`${base()}/exports`).set(manager.auth);
  assert.equal(list.status, 200);
  assert.ok(list.body.data.length >= 3 && list.body.data[0].requestedBy);
  assert.ok((await h.api().get(`${base()}/reports`).set(manager.auth)).body.data.recentExports.length >= 3);

  const scans = await h.api().post(`${base()}/exports`).set(finance.auth).send({ kind: 'scans', params: { from: ago(5).toISOString().slice(0, 10) } });
  assert.equal((await waitReady(finance.auth, scans.body.data.id)).rowCount, 3);
});

test('OP-006: expired exports cannot be downloaded and their files are removed', async () => {
  const created = await h.api().post(`${base()}/exports`).set(orgA.owner.auth).send({ kind: 'meetings', params: { from: ago(3).toISOString().slice(0, 10), to: new Date(Date.now() + 3 * DAY).toISOString().slice(0, 10) } });
  const ready = await waitReady(orgA.owner.auth, created.body.data.id);
  assert.equal(ready.rowCount, 2);
  const file = path.join(exportsService.EXPORT_DIR, `${ready.id}.csv`);
  assert.ok(fs.existsSync(file));

  await models.DataExport.update({ expiresAt: new Date(Date.now() - 1000) }, { where: { id: ready.id } });
  const res = await h.api().get(`${base()}/exports/${ready.id}/download`).set(orgA.owner.auth);
  assert.equal(res.status, 410);
  assert.equal(res.body.error.code, 'EXPORT_EXPIRED');
  assert.equal(fs.existsSync(file), false);
  assert.equal((await models.DataExport.findByPk(ready.id)).status, 'expired');

  // the job expires files nobody asked for again
  const other = await h.api().post(`${base()}/exports`).set(orgA.owner.auth).send({ kind: 'news' });
  await waitReady(orgA.owner.auth, other.body.data.id);
  await models.DataExport.update({ expiresAt: new Date(Date.now() - 1000) }, { where: { id: other.body.data.id } });
  assert.equal(await exportsService.expireOld(), 1);
  assert.equal(fs.existsSync(path.join(exportsService.EXPORT_DIR, `${other.body.data.id}.csv`)), false);
});

test('AU-01: audit log list, filters, detail and immutability', async () => {
  const url = `${base()}/audit`;
  const list = await h.api().get(url).set(orgA.owner.auth);
  assert.equal(list.status, 200);
  assert.equal(list.body.notice, "Entries can't be edited");
  assert.ok(list.body.meta.total >= 5);

  const byAction = await h.api().get(`${url}?action=refund.approved`).set(orgA.owner.auth);
  assert.equal(byAction.body.data.length, 1);
  assert.equal(byAction.body.data[0].objectLabel, 'RF-0091');
  const denied = await h.api().get(`${url}?result=denied`).set(orgA.owner.auth);
  assert.ok(denied.body.data.length >= 2 && denied.body.data.every((r) => r.result === 'denied'));
  assert.equal((await h.api().get(`${url}?actor=Sara`).set(orgA.owner.auth)).body.data.length, 1);
  assert.equal((await h.api().get(`${url}?actor=${manager.user.id}`).set(orgA.owner.auth)).body.data.every((r) => r.actorId === manager.user.id), true);
  assert.equal((await h.api().get(`${url}?q=RF-0091`).set(orgA.owner.auth)).body.data.length, 1);
  assert.equal((await h.api().get(`${url}?from=${new Date(Date.now() + DAY).toISOString()}`).set(orgA.owner.auth)).body.data.length, 0);
  assert.equal((await h.api().get(`${url}?pageSize=2&page=2`).set(orgA.owner.auth)).body.data.length, 2);

  const detail = await h.api().get(`${url}/${byAction.body.data[0].id}`).set(orgA.owner.auth);
  assert.equal(detail.status, 200);
  assert.deepEqual(detail.body.data.before, { status: 'awaiting_approval' });
  assert.deepEqual(detail.body.data.after, { status: 'refunded' });
  assert.equal(detail.body.data.correlationId, 'corr-1');

  assert.equal((await h.api().get(url).set(manager.auth)).status, 403);
  assert.equal((await h.api().get(url).set(orgB.owner.auth)).status, 404);
  assert.equal((await h.api().get(`/v1/admin/events/${eventB.id}/audit/${byAction.body.data[0].id}`).set(orgB.owner.auth)).status, 404);
  assert.equal((await h.api().delete(`${url}/${byAction.body.data[0].id}`).set(orgA.owner.auth)).status, 404);
  const entry = await models.AuditEvent.findByPk(byAction.body.data[0].id);
  await assert.rejects(() => entry.update({ action: 'tampered' }), /immutable/);
});
