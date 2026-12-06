'use strict';

/**
 * Commerce: passes & entitlements, forms, registration & consents, orders & payments, tickets, refunds,
 * attendees. Covers SRS UAT-01 (tenant isolation), UAT-02 (payment callbacks), UAT-22 (refunded ticket),
 * UAT-23 (staff denied finance), oversell race, idempotency, amount mismatch, replay window.
 */
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const h = require('./helpers');
const { api, models } = h;
const mock = require('../src/modules/commerce/payments/providers/mock');
const orderService = require('../src/modules/commerce/order.service');

let admin; let orgA; let orgB; let eventA; let eventB;
let finance; let manager; let supervisor; let gate;
let passFree; let passStd; let passBiz; let passB;
let buyer1; let buyer2; let buyer3;
const uid = () => crypto.randomUUID();
const adm = (path, e = eventA) => `/v1/admin/events/${e.id}${path}`;
const userOf = (email) => models.User.findOne({ where: { email } });

async function createPass(extra = {}) {
  const res = await api().post(adm('/passes')).set(orgA.owner.auth).send({
    key: 'p' + uid().slice(0, 6).replace(/-/g, ''), name: { en: 'Pass', ar: 'تذكرة' }, priceMinor: 10000, status: 'on_sale', quota: 100, days: [1, 2],
    benefits: [{ en: 'Expo access', ar: 'دخول المعرض' }], ...extra,
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data;
}

const buy = (auth, passTypeId, quantity = 1, key = uid(), extra = {}) =>
  api().post('/v1/orders').set(auth).set('Idempotency-Key', key).send({ items: [{ passTypeId, quantity }], ...extra });

/** Gateway-style signed callback built exactly like a real provider would. */
function webhook(body, { timestamp = String(Math.floor(Date.now() / 1000)), secret, signature } = {}) {
  const raw = JSON.stringify(body);
  const sig = signature ?? mock.sign(raw, timestamp, secret);
  return api().post('/v1/webhooks/payments/mock').set('Content-Type', 'application/json').set('x-timestamp', timestamp).set('x-signature', sig).send(raw);
}

async function startPay(auth, orderId) {
  const res = await api().post(`/v1/orders/${orderId}/pay`).set(auth);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.data;
}
const simulate = (auth, orderId, body = { outcome: 'succeeded' }) => api().post(`/v1/dev/payments/${orderId}/simulate`).set(auth).send(body);
const ticketsOf = (orderId) => models.Ticket.findAll({ where: { orderId } });

async function paidOrder(auth, passTypeId, quantity = 1) {
  const o = await buy(auth, passTypeId, quantity);
  assert.equal(o.status, 201, JSON.stringify(o.body));
  await startPay(auth, o.body.data.id);
  assert.equal((await simulate(auth, o.body.data.id)).status, 200);
  return o.body.data;
}

before(async () => {
  await h.resetDb();
  await h.createPlatformAdmin();
  admin = await h.staffLogin('root@tx.test');
  orgA = await h.createOrgWithOwner(admin.auth, { name: 'Org A', ownerEmail: 'owner.a@test.dev', ownerName: 'Owner A' });
  orgB = await h.createOrgWithOwner(admin.auth, { name: 'Org B', ownerEmail: 'owner.b@test.dev', ownerName: 'Owner B' });
  eventA = await h.createEvent(orgA.owner.auth);
  eventB = await h.createEvent(orgB.owner.auth);
  await models.Event.update({ status: 'open', settings: { feesPercent: 10, taxPercent: 14 } }, { where: { id: eventA.id } });
  await models.Event.update({ status: 'open' }, { where: { id: eventB.id } });
  finance = await h.addTeamMember(orgA.owner.auth, eventA.id, { fullName: 'Fiona Finance', email: 'fin@test.dev', role: 'finance' });
  manager = await h.addTeamMember(orgA.owner.auth, eventA.id, { fullName: 'Mo Manager', email: 'mgr@test.dev', role: 'event_manager' });
  supervisor = await h.addTeamMember(orgA.owner.auth, eventA.id, { fullName: 'Sam Supervisor', email: 'sup@test.dev', role: 'event_manager', permissions: ['supervisor'] });
  gate = await h.addTeamMember(orgA.owner.auth, eventA.id, { fullName: 'Gus Gate', email: 'gate@test.dev', role: 'gate_staff' });
  buyer1 = await h.attendeeLogin('buyer1@test.dev');
  buyer2 = await h.attendeeLogin('buyer2@test.dev');
  buyer3 = await h.attendeeLogin('buyer3@test.dev');
  // Event A's own pass types used across tests
  passFree = await createPass({ key: 'visitor', name: { en: 'Visitor', ar: 'زائر' }, priceMinor: 0, quota: 1000, popular: false });
  passStd = await createPass({ key: 'standard', name: { en: 'Standard', ar: 'قياسي' }, priceMinor: 45000, quota: 800, popular: true });
  passBiz = await createPass({ key: 'business', name: { en: 'Business', ar: 'أعمال' }, priceMinor: 240000, quota: 200, meetingEligible: true });
  const resB = await api().post(adm('/passes', eventB)).set(orgB.owner.auth).send({ key: 'standard', name: { en: 'Standard' }, priceMinor: 100, status: 'on_sale', quota: 10 });
  passB = resB.body.data;
});

// ── Pass types ──────────────────────────────────────────────
test('TK-001: pass list shows sold/quota, price, days, benefits, status', async () => {
  const res = await api().get(adm('/passes')).set(orgA.owner.auth);
  assert.equal(res.status, 200);
  const std = res.body.data.find((p) => p.key === 'standard');
  assert.equal(std.priceMinor, 45000);
  assert.equal(std.soldCount, 0);
  assert.equal(std.quota, 800);
  assert.deepEqual(std.days, [1, 2]);
  assert.equal(std.status, 'on_sale');
  assert.ok(Array.isArray(std.benefits));
});

test('TK-009: price/rights change bumps version, writes a revision with note and an audit entry', async () => {
  const pass = await createPass({ key: 'lounge' });
  const res = await api().patch(adm(`/passes/${pass.id}`)).set(orgA.owner.auth).send({ days: [1, 2, 3], note: 'added Lounge zone' });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.version, 2);
  const noChange = await api().patch(adm(`/passes/${pass.id}`)).set(orgA.owner.auth).send({ popular: true });
  assert.equal(noChange.body.data.version, 2, 'non-rights edits do not bump the version');
  const hist = await api().get(adm(`/passes/${pass.id}/history`)).set(orgA.owner.auth);
  assert.equal(hist.body.data[0].note, 'added Lounge zone');
  assert.equal(hist.body.data[0].version, 2);
  assert.equal(hist.body.data[0].editedBy.name, 'Owner A');
  assert.ok(await models.AuditEvent.findOne({ where: { eventId: eventA.id, action: 'pass_type.updated', objectId: pass.id } }));
  assert.equal((await api().post(adm('/passes')).set(orgA.owner.auth).send({ key: 'lounge', name: { en: 'x' } })).status, 409);
});

test('TK-008: quota change needs supervisor permission, cannot go below sold+reserved, is audited', async () => {
  const pass = await createPass({ key: 'quota1', quota: 50 });
  await models.PassType.update({ soldCount: 10, reservedCount: 2 }, { where: { id: pass.id } });
  const denied = await api().patch(adm(`/passes/${pass.id}/quota`)).set(manager.auth).send({ quota: 100 });
  assert.equal(denied.status, 403);
  const low = await api().patch(adm(`/passes/${pass.id}/quota`)).set(supervisor.auth).send({ quota: 11 });
  assert.equal(low.status, 422);
  assert.equal(low.body.error.code, 'QUOTA_BELOW_SOLD');
  const okRes = await api().patch(adm(`/passes/${pass.id}/quota`)).set(supervisor.auth).send({ quota: 12 });
  assert.equal(okRes.status, 200);
  assert.equal(okRes.body.data.quota, 12);
  const a = await models.AuditEvent.findOne({ where: { action: 'pass_type.quota_changed', objectId: pass.id } });
  assert.equal(a.before.quota, 50);
  assert.equal(a.after.quota, 12);
});

test('TK-001: a pass with orders cannot be deleted (archive instead); an unused one can', async () => {
  const withOrder = await createPass({ key: 'hasorder', quota: 5 });
  assert.equal((await buy(buyer1.auth, withOrder.id)).status, 201);
  const del = await api().delete(adm(`/passes/${withOrder.id}`)).set(orgA.owner.auth);
  assert.equal(del.status, 409);
  assert.equal(del.body.error.code, 'PASS_HAS_ORDERS');
  const archived = await api().patch(adm(`/passes/${withOrder.id}`)).set(orgA.owner.auth).send({ status: 'archived' });
  assert.equal(archived.body.data.status, 'archived');
  const unused = await createPass({ key: 'unused' });
  assert.equal((await api().delete(adm(`/passes/${unused.id}`)).set(orgA.owner.auth)).status, 204);
});

test('UAT-01: pass ids of another event are 404 and the pass list is event-scoped', async () => {
  assert.equal((await api().get(adm(`/passes/${passB.id}`)).set(orgA.owner.auth)).status, 404);
  assert.equal((await api().patch(adm(`/passes/${passB.id}`)).set(orgA.owner.auth).send({ priceMinor: 1 })).status, 404);
  assert.equal((await api().get(adm('/passes', eventB)).set(orgA.owner.auth)).status, 404, 'cross-tenant event is a 404');
  const list = await api().get(adm('/passes')).set(orgA.owner.auth);
  assert.ok(!list.body.data.some((p) => p.id === passB.id));
});

// ── Entitlement matrix ──────────────────────────────────────
test('TK-001/002: matrix + bulk entitlement replace (validates subjects belong to the event)', async () => {
  const venue = await models.Venue.create({ eventId: eventA.id, name: { en: 'CICC' } });
  const zone = await models.VenueZone.create({ eventId: eventA.id, venueId: venue.id, code: 'Z1', name: { en: 'Investor Lounge' } });
  const venueB = await models.Venue.create({ eventId: eventB.id, name: { en: 'B' } });
  const zoneB = await models.VenueZone.create({ eventId: eventB.id, venueId: venueB.id, code: 'Z1', name: { en: 'Other' } });
  await models.Session.create({ eventId: eventA.id, title: { en: 'Workshop' }, startsAt: new Date(), endsAt: new Date(Date.now() + 3600000), accessGroup: 'workshops', status: 'published' });

  const bad = await api().put(adm(`/passes/${passBiz.id}/entitlements`)).set(orgA.owner.auth).send({ rules: [{ subjectType: 'zone', subjectId: zoneB.id, access: 'included' }] });
  assert.equal(bad.status, 422, 'zone of another event is rejected');
  assert.equal(await models.EntitlementRule.count({ where: { passTypeId: passBiz.id } }), 0, 'nothing persisted on failure');

  const put = await api().put(adm(`/passes/${passBiz.id}/entitlements`)).set(orgA.owner.auth).send({
    note: 'added Lounge zone',
    rules: [
      { subjectType: 'zone', subjectId: zone.id, access: 'included' },
      { subjectType: 'session_group', subjectKey: 'workshops', access: 'booking_required' },
      { subjectType: 'benefit', subjectKey: 'meetings', access: 'included' },
    ],
  });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  assert.equal(put.body.data.entitlements.length, 3);
  assert.equal(put.body.data.version, 2);

  const matrix = await api().get(adm('/entitlements/matrix')).set(orgA.owner.auth);
  assert.equal(matrix.status, 200);
  const zoneRow = matrix.body.data.rows.find((r) => r.subjectType === 'zone' && r.subjectId === zone.id);
  assert.equal(zoneRow.cells[passBiz.id].access, 'included');
  assert.equal(zoneRow.cells[passStd.id].access, 'prohibited');
  assert.equal(matrix.body.data.rows.find((r) => r.subjectKey === 'workshops').cells[passBiz.id].access, 'booking_required');
  assert.ok(matrix.body.data.rows.some((r) => r.subjectKey === 'workshop_booking'));
  assert.ok(matrix.body.data.columns.some((c) => c.passTypeId === passBiz.id));

  const hist = await api().get(adm(`/passes/${passBiz.id}/history`)).set(orgA.owner.auth);
  assert.equal(hist.body.data[0].note, 'added Lounge zone');
});

// ── Registration forms ──────────────────────────────────────
let formId;
const formBody = () => ({
  name: 'Main registration',
  passTypeIds: [passStd.id],
  fields: [
    { key: 'full_name', type: 'short_text', label: { en: 'Full name', ar: 'الاسم' }, required: true },
    { key: 'role', type: 'single_choice', label: { en: 'Role' }, required: true, options: [{ value: 'founder', label: { en: 'Founder', ar: 'مؤسس' } }, { value: 'investor', label: { en: 'Investor' } }] },
    { key: 'interests', type: 'interests', label: { en: 'Interests' }, dataPurpose: 'matching' },
    { key: 'age', type: 'number', label: { en: 'Age' }, rules: { min: 18, max: 99 } },
  ],
  consents: [
    { purpose: 'marketing', text: { en: 'Send me offers', ar: 'عروض' } },
    { purpose: 'networking', text: { en: 'Show me to attendees' }, required: false },
  ],
});

test('RG-004: build a form, edits to a published form only reach attendees on publish (new version)', async () => {
  const create = await api().post(adm('/forms')).set(manager.auth).send(formBody());
  assert.equal(create.status, 201, JSON.stringify(create.body));
  formId = create.body.data.id;
  assert.equal(create.body.data.status, 'draft');
  assert.equal((await api().get(`/v1/events/${eventA.id}/registration-form?passTypeId=${passStd.id}`)).status, 404, 'draft forms are not public');

  const dup = await api().post(adm('/forms')).set(manager.auth).send({ ...formBody(), fields: [formBody().fields[0], formBody().fields[0]] });
  assert.equal(dup.status, 422);

  const pub = await api().post(adm(`/forms/${formId}/publish`)).set(manager.auth);
  assert.equal(pub.status, 200);
  assert.equal(pub.body.data.version, 1);
  assert.ok(await models.ContentRevision.findOne({ where: { entityType: 'registration_form', entityId: formId, version: 1 } }));

  const pubForm = await api().get(`/v1/events/${eventA.id}/registration-form?passTypeId=${passStd.id}&lang=ar`);
  assert.equal(pubForm.status, 200);
  assert.equal(pubForm.body.data.fields[0].label, 'الاسم');
  assert.equal(pubForm.body.data.consents.length, 2);
  assert.ok(pubForm.body.data.consents.every((c) => c.defaultChecked === false));

  const edit = await api().patch(adm(`/forms/${formId}`)).set(manager.auth).send({ fields: [...formBody().fields, { key: 'company', type: 'short_text', label: { en: 'Company' } }] });
  assert.equal(edit.status, 200);
  assert.equal(edit.body.data.hasUnpublishedChanges, true);
  const stillOld = await api().get(`/v1/events/${eventA.id}/registration-form?passTypeId=${passStd.id}`);
  assert.equal(stillOld.body.data.fields.length, 4, 'attendees still see the published version');
  const pub2 = await api().post(adm(`/forms/${formId}/publish`)).set(manager.auth);
  assert.equal(pub2.body.data.version, 2);
  assert.equal((await api().get(`/v1/events/${eventA.id}/registration-form?passTypeId=${passStd.id}`)).body.data.fields.length, 5);
});

test('RG-01: form list shows used-by passes, field/consent counts, submissions, last editor', async () => {
  const res = await api().get(adm('/forms')).set(orgA.owner.auth);
  const row = res.body.data.find((f) => f.id === formId);
  assert.equal(row.fieldCount, 5);
  assert.equal(row.consentCount, 2);
  assert.equal(row.submissions, 0);
  assert.equal(row.lastEditor.name, 'Mo Manager');
  assert.equal(row.usedByPasses[0].id, passStd.id);
  assert.equal((await api().get(adm('/forms')).set(gate.auth)).status, 403);
  assert.equal((await api().get(adm(`/forms/${uid()}`)).set(orgA.owner.auth)).status, 404);
});

// ── Registration & consents ─────────────────────────────────
test('RG-001/004: registration validates answers against the form definition', async () => {
  const bad = await api().post(`/v1/events/${eventA.id}/registrations`).set(buyer1.auth).send({ passTypeId: passStd.id, answers: { role: 'wizard', age: 12 } });
  assert.equal(bad.status, 422);
  const fields = bad.body.error.details.map((d) => d.field);
  assert.deepEqual(fields.sort(), ['answers.age', 'answers.full_name', 'answers.role']);
  assert.equal((await api().post(`/v1/events/${eventA.id}/registrations`).send({ answers: {} })).status, 401);
});

test('RG-006: consents are stored append-only, unticked by default, one current row per purpose', async () => {
  const res = await api().post(`/v1/events/${eventA.id}/registrations`).set(buyer1.auth).set('Idempotency-Key', uid())
    .send({ passTypeId: passStd.id, answers: { full_name: 'Buyer One', role: 'founder', interests: ['fintech'], age: 30, ignored: 'x' }, consents: { marketing: true } });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.equal(res.body.data.status, 'completed');
  assert.equal(res.body.data.formVersion, 2);
  assert.equal(res.body.data.answers.ignored, undefined);
  assert.deepEqual(res.body.data.consents, { marketing: true, networking: false });
  const u = await userOf('buyer1@test.dev');
  const recs = await models.ConsentRecord.findAll({ where: { userId: u.id, eventId: eventA.id } });
  assert.equal(recs.length, 2);
  assert.equal(recs.find((r) => r.purpose === 'networking').granted, false);

  const put = await api().put(`/v1/me/consents?eventId=${eventA.id}`).set(buyer1.auth).send({ consents: { networking: true, marketing: false } });
  assert.equal(put.status, 200);
  const states = Object.fromEntries(put.body.data.consents.map((c) => [c.purpose, c.granted]));
  assert.deepEqual(states, { marketing: false, networking: true, ai_matchmaking: false, lead_sharing: false, attendee_list: false });
  const all = await models.ConsentRecord.findAll({ where: { userId: u.id, eventId: eventA.id, purpose: 'marketing' }, order: [['createdAt', 'ASC']] });
  assert.equal(all.length, 2, 'history is kept');
  assert.equal(all.filter((r) => r.isCurrent).length, 1);
  assert.equal(all.find((r) => r.isCurrent).granted, false);
  assert.ok(await models.AnalyticsEvent.findOne({ where: { name: 'consent_changed', eventId: eventA.id } }));
  assert.ok(await models.AnalyticsEvent.findOne({ where: { name: 'registration_completed', eventId: eventA.id } }));
  const get = await api().get(`/v1/me/consents?eventId=${eventA.id}`).set(buyer1.auth);
  assert.equal(get.body.data.consents.length, 5);
  assert.equal((await api().put(`/v1/me/consents?eventId=${eventA.id}`).set(buyer1.auth).send({ consents: {} })).status, 422);
});

test('RG-002: registering again updates the answers without a second registration', async () => {
  const res = await api().post(`/v1/events/${eventA.id}/registrations`).set(buyer1.auth)
    .send({ passTypeId: passStd.id, answers: { full_name: 'Buyer 1 Updated', role: 'investor' }, consents: { marketing: false } });
  assert.equal(res.status, 200);
  const u = await userOf('buyer1@test.dev');
  assert.equal(await models.Registration.count({ where: { userId: u.id, eventId: eventA.id } }), 1);
});

test('RG-005: export and deletion request', async () => {
  const exp = await api().get('/v1/me/export').set(buyer1.auth);
  assert.equal(exp.status, 200);
  assert.equal(exp.body.data.profile.email, 'buyer1@test.dev');
  assert.equal(exp.body.data.registrations.length, 1);
  assert.ok(exp.body.data.consents.length >= 2);
  assert.equal(exp.body.data.profile.passwordHash, undefined);
  const del = await api().post('/v1/me/deletion-request').set(buyer1.auth);
  assert.equal(del.status, 202);
  assert.ok((await userOf('buyer1@test.dev')).deletionRequestedAt);
  assert.ok(await models.AuditEvent.findOne({ where: { action: 'privacy.deletion_requested' } }));
});

test('registration requires an open event', async () => {
  await models.Event.update({ status: 'published' }, { where: { id: eventA.id } });
  const res = await api().post(`/v1/events/${eventA.id}/registrations`).set(buyer2.auth).send({ answers: {} });
  await models.Event.update({ status: 'open' }, { where: { id: eventA.id } });
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, 'EVENT_NOT_OPEN');
});

// ── Ticket picker ───────────────────────────────────────────
test('MA-08: public pass list is localized with availability and purchasable flags', async () => {
  const alloc = await createPass({ key: 'exhibitor', allocated: true, quota: 5 });
  const res = await api().get(`/v1/events/${eventA.id}/passes?lang=ar`);
  assert.equal(res.status, 200);
  const std = res.body.data.find((p) => p.key === 'standard');
  assert.equal(std.name, 'قياسي');
  assert.equal(std.purchasable, true);
  assert.equal(std.seatsLeft, 800);
  assert.equal(std.popular, true);
  const ex = res.body.data.find((p) => p.id === alloc.id);
  assert.equal(ex.purchasable, false);
  assert.equal(ex.notPurchasableReason, 'allocated');
  assert.ok(!res.body.data.some((p) => p.id === passB.id));
});

// ── Orders & payments ───────────────────────────────────────
test('TK-004: Idempotency-Key is required and replays return the same order', async () => {
  const noKey = await api().post('/v1/orders').set(buyer2.auth).send({ items: [{ passTypeId: passBiz.id, quantity: 1 }] });
  assert.equal(noKey.status, 400);
  assert.equal(noKey.body.error.code, 'IDEMPOTENCY_KEY_REQUIRED');
  const key = uid();
  const a = await buy(buyer2.auth, passBiz.id, 1, key);
  const b = await buy(buyer2.auth, passBiz.id, 1, key);
  assert.equal(a.status, 201);
  assert.equal(b.status, 201);
  assert.equal(b.headers['idempotent-replayed'], 'true');
  assert.equal(b.body.data.id, a.body.data.id);
  assert.equal(await models.Order.count({ where: { buyerUserId: (await userOf('buyer2@test.dev')).id, eventId: eventA.id, idempotencyKey: key } }), 1);
  assert.equal((await buy(buyer2.auth, passBiz.id, 2, key)).status, 422, 'same key, different body');
});

test('TK-004: totals use fees/tax from event settings in minor units, number from counter, 15 min expiry', async () => {
  const res = await buy(buyer2.auth, passBiz.id, 2);
  assert.equal(res.status, 201);
  const o = res.body.data;
  assert.equal(o.subtotalMinor, 480000);
  assert.equal(o.feesMinor, 48000);
  assert.equal(o.taxMinor, 73920); // 14% of subtotal+fees
  assert.equal(o.totalMinor, 601920);
  assert.equal(o.status, 'pending');
  assert.ok(o.orderNumber >= 10001);
  const mins = (new Date(o.expiresAt) - Date.now()) / 60000;
  assert.ok(mins > 14 && mins <= 15.1);
  assert.equal(o.items[0].passName, 'Business');
  const biz = await models.PassType.findByPk(passBiz.id);
  assert.ok(biz.reservedCount >= 2);
});

test('TK-004 validation: quantity > maxPerOrder, unknown/foreign pass, closed event, registration required', async () => {
  const capped = await createPass({ key: 'capped', maxPerOrder: 2 });
  assert.equal((await buy(buyer3.auth, capped.id, 3)).status, 422);
  assert.equal((await buy(buyer3.auth, uid())).status, 404);
  const foreign = await buy(buyer3.auth, passB.id);
  assert.equal(foreign.status, 201, 'a pass of event B is purchasable in event B');
  assert.equal((await api().get(`/v1/orders/${foreign.body.data.id}`).set(buyer1.auth)).status, 404, 'orders are private to the buyer');
  const needsReg = await buy(buyer3.auth, passStd.id);
  assert.equal(needsReg.status, 422);
  assert.equal(needsReg.body.error.code, 'REGISTRATION_REQUIRED');
  const alloc = await models.PassType.findOne({ where: { eventId: eventA.id, key: 'exhibitor' } });
  const na = await buy(buyer3.auth, alloc.id);
  assert.equal(na.status, 409);
  assert.equal(na.body.error.code, 'PASS_NOT_PURCHASABLE');
  await models.Event.update({ status: 'closed' }, { where: { id: eventA.id } });
  const closed = await buy(buyer3.auth, passBiz.id);
  await models.Event.update({ status: 'open' }, { where: { id: eventA.id } });
  assert.equal(closed.status, 409);
  assert.equal(closed.body.error.code, 'EVENT_NOT_OPEN');
});

test('TK-008: two buyers of the last unit - exactly one wins, the other gets 409 SOLD_OUT (never oversell)', async () => {
  const last = await createPass({ key: 'last', quota: 1 });
  const [a, b] = await Promise.all([buy(buyer2.auth, last.id), buy(buyer3.auth, last.id)]);
  const statuses = [a.status, b.status].sort();
  assert.deepEqual(statuses, [201, 409]);
  const loser = a.status === 409 ? a : b;
  assert.equal(loser.body.error.code, 'SOLD_OUT');
  const p = await models.PassType.findByPk(last.id);
  assert.equal(p.reservedCount + p.soldCount, 1);
});

test('TK-008: pending orders expire and release reservations (job)', async () => {
  const pass = await createPass({ key: 'expiring', quota: 3 });
  const o = await buy(buyer2.auth, pass.id, 3);
  assert.equal(o.status, 201);
  assert.equal((await buy(buyer3.auth, pass.id)).status, 409);
  await models.Order.update({ expiresAt: new Date(Date.now() - 1000) }, { where: { id: o.body.data.id } });
  assert.equal(await orderService.expirePendingOrders(), 1);
  assert.equal((await models.Order.findByPk(o.body.data.id)).status, 'cancelled');
  assert.equal((await models.PassType.findByPk(pass.id)).reservedCount, 0);
  assert.equal((await buy(buyer3.auth, pass.id)).status, 201, 'quota is available again');
  assert.equal((await api().post(`/v1/orders/${o.body.data.id}/pay`).set(buyer2.auth)).status, 409);
});

test('TK-004: free orders settle immediately and issue tickets without a gateway', async () => {
  const res = await buy(buyer3.auth, passFree.id);
  assert.equal(res.status, 201);
  assert.equal(res.body.data.status, 'paid');
  assert.equal(res.body.data.totalMinor, 0);
  assert.match(res.body.data.invoiceNumber, /^INV-\d{4}-\d+$/);
  const tickets = await ticketsOf(res.body.data.id);
  assert.equal(tickets.length, 1);
  assert.equal(tickets[0].status, 'active');
  assert.equal((await models.PassType.findByPk(passFree.id)).soldCount >= 1, true);
});

test('UAT-02: signed success callback issues exactly one ticket; second success callback and duplicate delivery issue none', async () => {
  const o = await buy(buyer2.auth, passBiz.id, 1);
  const orderId = o.body.data.id;
  const pay = await startPay(buyer2.auth, orderId);
  assert.equal(pay.provider, 'mock');
  assert.ok(pay.providerRef);
  assert.equal((await ticketsOf(orderId)).length, 0, 'no ticket before the gateway confirms');

  const body = { id: 'evt_' + uid(), type: 'payment.succeeded', orderId, amountMinor: o.body.data.totalMinor, currency: 'EGP', providerTxnId: pay.providerRef };
  const first = await webhook(body);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.data.outcome, 'settled');
  const order = await models.Order.findByPk(orderId);
  assert.equal(order.status, 'paid');
  assert.equal(order.invoiceNumber, `INV-${new Date().getUTCFullYear()}-${order.orderNumber}`);
  const [t] = await ticketsOf(orderId);
  assert.equal(t.status, 'active');
  assert.match(t.publicCode, /^TKT-[A-Z0-9]{8}$/);
  assert.ok(t.qrToken.length >= 40);
  const hist = await models.TicketStatusHistory.findAll({ where: { ticketId: t.id } });
  assert.equal(hist[0].fromStatus, 'pending');
  assert.equal(hist[0].toStatus, 'active');
  assert.equal(hist[0].reasonCode, 'payment_settled');

  const dup = await webhook(body);
  assert.equal(dup.status, 200);
  assert.equal(dup.body.data.duplicate, true);
  const second = await webhook({ ...body, id: 'evt_' + uid() });
  assert.equal(second.status, 200);
  assert.equal(second.body.data.outcome, 'already_paid');
  assert.equal((await ticketsOf(orderId)).length, 1, 'exactly one ticket');
  const attempts = await models.PaymentAttempt.findAll({ where: { orderId } });
  assert.ok(attempts.some((a) => a.status === 'settled' && a.verified));
  assert.ok(attempts.some((a) => a.status === 'duplicate'));
  const biz = await models.PassType.findByPk(passBiz.id);
  assert.ok(biz.soldCount >= 1);
  assert.ok(await models.AnalyticsEvent.findOne({ where: { name: 'order_paid', eventId: eventA.id } }));
  assert.ok(await models.AnalyticsEvent.findOne({ where: { name: 'ticket_issued', eventId: eventA.id } }));
});

test('UAT-02: concurrent duplicate deliveries of the same callback issue one ticket', async () => {
  const o = await buy(buyer3.auth, passBiz.id, 1);
  const body = { id: 'evt_' + uid(), type: 'payment.succeeded', orderId: o.body.data.id, amountMinor: o.body.data.totalMinor, currency: 'EGP' };
  const results = await Promise.all([webhook(body), webhook(body), webhook(body)]);
  assert.ok(results.every((r) => r.status === 200));
  assert.equal(results.filter((r) => r.body.data.duplicate).length, 2);
  assert.equal((await ticketsOf(o.body.data.id)).length, 1);
});

test('UAT-02: unsigned / badly signed / stale callbacks are 401, recorded, and issue no ticket', async () => {
  const o = await buy(buyer2.auth, passBiz.id, 1);
  const orderId = o.body.data.id;
  const body = { id: 'evt_' + uid(), type: 'payment.succeeded', orderId, amountMinor: o.body.data.totalMinor, currency: 'EGP' };

  const unsigned = await api().post('/v1/webhooks/payments/mock').send(body);
  assert.equal(unsigned.status, 401);
  const wrong = await webhook(body, { secret: 'attacker-secret' });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.body.error.code, 'INVALID_SIGNATURE');
  const old = String(Math.floor(Date.now() / 1000) - 3600);
  const replayed = await webhook(body, { timestamp: old });
  assert.equal(replayed.status, 401, 'valid signature outside the replay window is rejected');

  assert.equal((await ticketsOf(orderId)).length, 0);
  assert.equal((await models.Order.findByPk(orderId)).status, 'pending');
  const attempts = await models.PaymentAttempt.findAll({ where: { orderId, status: 'signature_invalid' } });
  assert.equal(attempts.length, 3);
  assert.ok(attempts.every((a) => a.verified === false));
  assert.ok((await models.WebhookReceipt.count({ where: { outcome: 'invalid_signature' } })) >= 2);
  // a rejected delivery must not poison the real event id
  const genuine = await webhook(body);
  assert.equal(genuine.body.data.outcome, 'settled');
  assert.equal((await webhook({ nope: true })).status, 400, 'signed but malformed payloads are rejected');
  assert.equal((await api().post('/v1/webhooks/payments/unknown').send({})).status, 404);
});

test('TK-005: amount mismatch keeps the order pending, records the attempt and audits it', async () => {
  const o = await buy(buyer3.auth, passBiz.id, 1);
  const orderId = o.body.data.id;
  const res = await webhook({ id: 'evt_' + uid(), type: 'payment.succeeded', orderId, amountMinor: o.body.data.totalMinor - 1, currency: 'EGP' });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.outcome, 'amount_mismatch');
  assert.equal((await models.Order.findByPk(orderId)).status, 'pending');
  assert.equal((await ticketsOf(orderId)).length, 0);
  assert.ok(await models.PaymentAttempt.findOne({ where: { orderId, status: 'amount_mismatch' } }));
  assert.ok(await models.AuditEvent.findOne({ where: { action: 'payment.amount_mismatch', objectId: orderId } }));
  const wrongCurrency = await webhook({ id: 'evt_' + uid(), type: 'payment.succeeded', orderId, amountMinor: o.body.data.totalMinor, currency: 'USD' });
  assert.equal(wrongCurrency.body.data.outcome, 'amount_mismatch');
});

test('TK-005: payment.failed keeps the pay-now reservation until the checkout window ends; the expiry job then releases it', async () => {
  const pass = await createPass({ key: 'failing', quota: 2 });
  const o = await buy(buyer2.auth, pass.id, 2);
  assert.equal((await models.PassType.findByPk(pass.id)).reservedCount, 2);
  await startPay(buyer2.auth, o.body.data.id);
  const res = await simulate(buyer2.auth, o.body.data.id, { outcome: 'failed' });
  assert.equal(res.body.data.outcome, 'failed_reservation_kept');
  assert.equal((await models.Order.findByPk(o.body.data.id)).status, 'pending');
  assert.equal((await models.PassType.findByPk(pass.id)).reservedCount, 2);
  assert.equal((await ticketsOf(o.body.data.id)).length, 0);
  const status = await api().get(`/v1/orders/${o.body.data.id}/payment`).set(buyer2.auth);
  assert.equal(status.body.data.status, 'failed');
  assert.equal(status.body.data.canRetry, true);
  // window over -> the expiry job releases the seats
  await models.Order.update({ expiresAt: new Date(Date.now() - 1000) }, { where: { id: o.body.data.id } });
  await orderService.expirePendingOrders();
  assert.equal((await models.PassType.findByPk(pass.id)).reservedCount, 0);
  assert.ok(await models.PaymentAttempt.findOne({ where: { orderId: o.body.data.id, status: 'failed' } }));
});

test('dev simulator: only the order owner, and duplicate event ids are idempotent', async () => {
  const o = await buy(buyer3.auth, passBiz.id, 1);
  assert.equal((await simulate(buyer2.auth, o.body.data.id)).status, 404);
  const eid = 'evt_' + uid();
  const a = await simulate(buyer3.auth, o.body.data.id, { outcome: 'succeeded', providerEventId: eid });
  const b = await simulate(buyer3.auth, o.body.data.id, { outcome: 'succeeded', providerEventId: eid });
  assert.equal(a.body.data.outcome, 'settled');
  assert.equal(b.body.data.duplicate, true);
});

test('orders: GET /orders/:id and /me/orders are own-only', async () => {
  const mine = await api().get('/v1/me/orders').set(buyer2.auth);
  assert.equal(mine.status, 200);
  assert.ok(mine.body.data.length > 0);
  assert.ok(mine.body.data.every((o) => o.items.length > 0));
  const u2 = await userOf('buyer2@test.dev');
  assert.ok((await models.Order.count({ where: { buyerUserId: u2.id } })) === mine.body.data.length);
  const someoneElses = await models.Order.findOne({ where: { buyerUserId: (await userOf('buyer3@test.dev')).id } });
  assert.equal((await api().get(`/v1/orders/${someoneElses.id}`).set(buyer2.auth)).status, 404);
  assert.equal((await api().post(`/v1/orders/${someoneElses.id}/pay`).set(buyer2.auth)).status, 404);
  assert.equal((await api().get('/v1/orders/not-a-uuid').set(buyer2.auth)).status, 404);
});

// ── Tickets ─────────────────────────────────────────────────
test('TK-006: my tickets use the SRS 9.4 shape, QR payload only for the holder', async () => {
  const o = await paidOrder(buyer2.auth, passBiz.id, 1);
  const list = await api().get(`/v1/me/tickets?eventId=${eventA.id}`).set(buyer2.auth);
  assert.equal(list.status, 200);
  const t = list.body.data.find((x) => x.order_id === o.id);
  assert.equal(t.status, 'active');
  assert.equal(t.pass_type, 'business');
  assert.equal(t.event_id, eventA.id);
  assert.ok(t.ticket_id);
  assert.ok(t.qr_payload.length >= 40);
  assert.match(t.public_code, /^TKT-/);
  assert.equal(t.duration, 2);
  assert.ok('rights' in t);
  const one = await api().get(`/v1/me/tickets/${t.ticket_id}`).set(buyer2.auth);
  assert.equal(one.body.data.qr_payload, t.qr_payload);
  const other = await api().get(`/v1/me/tickets/${t.ticket_id}`).set(buyer3.auth);
  assert.equal(other.status, 404, 'never expose another person\'s ticket/token');
  assert.ok(!(await api().get('/v1/me/tickets').set(buyer3.auth)).body.data.some((x) => x.ticket_id === t.ticket_id));
});

test('TK-006: ?sessionId= evaluates rights with the shared access service', async () => {
  const session = await models.Session.create({ eventId: eventA.id, title: { en: 'Pitch' }, startsAt: new Date(), endsAt: new Date(Date.now() + 3600000), accessGroup: 'workshops', status: 'published' });
  const t = (await api().get(`/v1/me/tickets?eventId=${eventA.id}&sessionId=${session.id}`).set(buyer2.auth)).body.data[0];
  assert.deepEqual(t.rights, { session_id: session.id, status: 'booking_required', reason_code: null });
});

test('TK-007: revoke and reissue need tickets.manage + reasonCode, keep immutable history, link tickets, emit events', async () => {
  const o = await paidOrder(buyer3.auth, passBiz.id, 1);
  const [t] = await ticketsOf(o.id);
  assert.equal((await api().post(adm(`/tickets/${t.id}/revoke`)).set(manager.auth).send({ reasonCode: 'fraud' })).status, 403);
  assert.equal((await api().post(adm(`/tickets/${t.id}/revoke`)).set(finance.auth).send({})).status, 422, 'reasonCode required');
  assert.equal((await api().post(adm(`/tickets/${t.id}/revoke`)).set(finance.auth).send({ reasonCode: 'nonsense' })).status, 422);

  const events = [];
  const bus = require('../src/shared/bus');
  bus.on('ticket.status_changed', (p) => events.push(p));
  const re = await api().post(adm(`/tickets/${t.id}/reissue`)).set(finance.auth).send({ reasonCode: 'duplicate_issue', note: 'lost phone' });
  assert.equal(re.status, 201, JSON.stringify(re.body));
  const old = await models.Ticket.findByPk(t.id);
  const fresh = await models.Ticket.findByPk(re.body.data.reissued.id);
  assert.equal(old.status, 'revoked');
  assert.equal(old.replacedByTicketId, fresh.id);
  assert.equal(fresh.replacesTicketId, old.id);
  assert.equal(fresh.status, 'active');
  assert.notEqual(fresh.qrToken, old.qrToken);
  const hist = await models.TicketStatusHistory.findAll({ where: { ticketId: old.id }, order: [['createdAt', 'ASC']] });
  assert.equal(hist[hist.length - 1].reasonCode, 'duplicate_issue');
  assert.ok(await models.AuditEvent.findOne({ where: { action: 'ticket.reissued', objectId: fresh.id } }));
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(events.some((e) => e.to === 'revoked'));

  const again = await api().post(adm(`/tickets/${t.id}/revoke`)).set(finance.auth).send({ reasonCode: 'fraud' });
  assert.equal(again.status, 409, 'revoked is terminal');
  assert.equal(again.body.error.code, 'INVALID_TICKET_TRANSITION');
  await assert.rejects(() => hist[0].update({ note: 'tamper' }), /immutable/);
  assert.equal((await api().post(adm(`/tickets/${uid()}/revoke`)).set(finance.auth).send({ reasonCode: 'fraud' })).status, 404);
  // revoked ticket shows no QR to the holder
  const mine = (await api().get(`/v1/me/tickets/${old.id}`).set(buyer3.auth)).body.data;
  assert.equal(mine.status, 'revoked');
  assert.equal(mine.qr_payload, null);
});

// ── Refunds ─────────────────────────────────────────────────
test('TK-010: finance requests, owner approves; tickets refunded immediately (UAT-22), order + quota updated', async () => {
  const o = await paidOrder(buyer2.auth, passBiz.id, 1);
  const before = await models.PassType.findByPk(passBiz.id);
  const [t] = await ticketsOf(o.id);

  const tooMuch = await api().post(adm(`/orders/${o.id}/refunds`)).set(finance.auth).send({ amountMinor: o.totalMinor + 1, reason: 'too much' });
  assert.equal(tooMuch.status, 422);
  assert.equal((await api().post(adm(`/orders/${o.id}/refunds`)).set(manager.auth).send({ reason: 'nope nope' })).status, 403);
  const req = await api().post(adm(`/orders/${o.id}/refunds`)).set(finance.auth).send({ reason: 'Attendee request' });
  assert.equal(req.status, 201, JSON.stringify(req.body));
  assert.equal(req.body.data.status, 'awaiting_approval');
  assert.equal(req.body.data.amountMinor, o.totalMinor);
  assert.match(req.body.data.refundCode, /^RF-\d{4}$/);
  const refundId = req.body.data.id;
  assert.equal((await models.Ticket.findByPk(t.id)).status, 'active', 'nothing changes before approval');

  const list = await api().get(adm('/refunds')).set(finance.auth);
  assert.equal(list.status, 200);
  assert.ok(list.body.counters.awaiting_approval >= 1);
  assert.ok(list.body.data.find((r) => r.id === refundId).orderNumber === o.orderNumber);
  assert.equal((await api().get(adm(`/refunds?q=${o.orderNumber}`)).set(finance.auth)).body.data.length, 1);

  assert.equal((await api().post(adm(`/refunds/${refundId}/approve`)).set(finance.auth)).status, 403, 'only the owner approves');
  const events = [];
  require('../src/shared/bus').on('order.refunded', (p) => events.push(p));
  const approve = await api().post(adm(`/refunds/${refundId}/approve`)).set(orgA.owner.auth);
  assert.equal(approve.status, 200, JSON.stringify(approve.body));
  assert.equal(approve.body.data.status, 'refunded');
  assert.equal((await models.Ticket.findByPk(t.id)).status, 'refunded');
  const h1 = await models.TicketStatusHistory.findAll({ where: { ticketId: t.id }, order: [['createdAt', 'DESC']] });
  assert.equal(h1[0].reasonCode, 'refund_approved');
  const order = await models.Order.findByPk(o.id);
  assert.equal(order.status, 'refunded');
  assert.equal(order.refundedMinor, o.totalMinor);
  assert.equal((await models.PassType.findByPk(passBiz.id)).soldCount, before.soldCount - 1);
  assert.ok(await models.AuditEvent.findOne({ where: { action: 'refund.approved', objectLabel: req.body.data.refundCode } }));
  assert.ok(await models.AnalyticsEvent.findOne({ where: { name: 'order_refunded' } }));
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(events.length >= 1, true);

  const mine = (await api().get(`/v1/me/tickets/${t.id}`).set(buyer2.auth)).body.data;
  assert.equal(mine.status, 'refunded');
  assert.equal(mine.qr_payload, null, 'UAT-22: a refunded ticket has no usable QR');
  assert.equal((await api().post(adm(`/refunds/${refundId}/approve`)).set(orgA.owner.auth)).status, 409);
  assert.equal((await api().post(adm(`/orders/${o.id}/refunds`)).set(finance.auth).send({ reason: 'again again' })).status, 409, 'order already refunded');
});

test('TK-010: owner can reject; partial refunds keep tickets and mark the order partially_refunded', async () => {
  const o = await paidOrder(buyer3.auth, passBiz.id, 2);
  const req = await api().post(adm(`/orders/${o.id}/refunds`)).set(finance.auth).send({ amountMinor: 1000, reason: 'goodwill' });
  const rej = await api().post(adm(`/refunds/${req.body.data.id}/reject`)).set(orgA.owner.auth).send({ note: 'not eligible' });
  assert.equal(rej.status, 200);
  assert.equal(rej.body.data.status, 'rejected');
  assert.equal((await models.Order.findByPk(o.id)).refundedMinor, 0);

  const partial = await api().post(adm(`/orders/${o.id}/refunds`)).set(finance.auth).send({ amountMinor: 1000, reason: 'goodwill' });
  assert.equal((await api().post(adm(`/refunds/${partial.body.data.id}/approve`)).set(orgA.owner.auth)).status, 200);
  const order = await models.Order.findByPk(o.id);
  assert.equal(order.status, 'partially_refunded');
  assert.equal(order.refundedMinor, 1000);
  assert.ok((await ticketsOf(o.id)).every((t) => t.status === 'active'));
  const counters = (await api().get(adm('/refunds')).set(orgA.owner.auth)).body.counters;
  assert.ok(counters.rejected >= 1 && counters.refunded >= 2);
});

test('refund.succeeded webhook finalizes a gateway_pending refund exactly once', async () => {
  const o = await paidOrder(buyer2.auth, passBiz.id, 1);
  const req = await api().post(adm(`/orders/${o.id}/refunds`)).set(finance.auth).send({ reason: 'webhook flow' });
  await models.Refund.update({ status: 'gateway_pending', gatewayRef: 'gw_123', currentStep: 'gateway' }, { where: { id: req.body.data.id } });
  const body = { id: 'evt_' + uid(), type: 'refund.succeeded', gatewayRef: 'gw_123' };
  assert.equal((await webhook(body)).body.data.outcome, 'refunded');
  assert.equal((await models.Order.findByPk(o.id)).refundedMinor, o.totalMinor);
  assert.equal((await webhook({ ...body, id: 'evt_' + uid() })).body.data.outcome, 'already_processed');
  assert.equal((await models.Order.findByPk(o.id)).refundedMinor, o.totalMinor);
});

// ── Admin orders ────────────────────────────────────────────
test('TK-04: orders list has search, filters, counters and row summaries; finance data needs orders.read', async () => {
  const o = await paidOrder(buyer2.auth, passBiz.id, 3);
  const res = await api().get(adm(`/orders?q=${o.orderNumber}`)).set(finance.auth);
  assert.equal(res.status, 200);
  assert.equal(res.body.data.length, 1);
  const row = res.body.data[0];
  assert.equal(row.itemsSummary, '3 × Business');
  assert.equal(row.ticketsSummary, '3 active');
  assert.equal(row.paymentStatus, 'paid');
  assert.equal(row.amountMinor, o.totalMinor);
  assert.ok(res.body.counters.paid >= 1);
  assert.ok(res.body.meta.total >= 1);
  const byEmail = await api().get(adm('/orders?q=buyer2@test')).set(finance.auth);
  assert.ok(byEmail.body.data.length >= 1);
  const byPass = await api().get(adm(`/orders?passTypeId=${passFree.id}&status=paid`)).set(finance.auth);
  assert.ok(byPass.body.data.every((r) => r.itemsSummary.includes('Visitor')));
  const pending = await api().get(adm('/orders?status=pending')).set(orgA.owner.auth);
  assert.ok(pending.body.data.every((r) => r.paymentStatus === 'pending' && r.ticketsSummary === 'Not issued'));
});

test('TK-05: order details include tickets with history, payment attempts, summary, invoice, refunds', async () => {
  const o = await paidOrder(buyer3.auth, passBiz.id, 1);
  const res = await api().get(adm(`/orders/${o.id}`)).set(finance.auth);
  assert.equal(res.status, 200);
  const d = res.body.data;
  assert.equal(d.invoiceNumber, `INV-${new Date().getUTCFullYear()}-${o.orderNumber}`);
  assert.equal(d.tickets[0].history[0].to, 'active');
  assert.equal(d.tickets[0].qrToken, undefined, 'admin views never expose QR tokens');
  assert.ok(d.paymentAttempts.some((a) => a.gatewayStatus === 'settled' && a.verified === true));
  assert.equal(d.summary.totalMinor, o.totalMinor);
  assert.equal(d.items[0].quantity, 1);
});

test('UAT-23: gate staff and event manager are denied finance routes with an audit entry', async () => {
  const o = await models.Order.findOne({ where: { eventId: eventA.id } });
  for (const who of [gate, manager]) {
    assert.equal((await api().get(adm('/orders')).set(who.auth)).status, 403);
    assert.equal((await api().get(adm(`/orders/${o.id}`)).set(who.auth)).status, 403);
  }
  const denied = await models.AuditEvent.findAll({ where: { eventId: eventA.id, action: 'access.denied', result: 'denied' } });
  assert.ok(denied.length >= 3);
  assert.equal((await api().get(adm('/refunds')).set(gate.auth)).status, 403);
});

test('UAT-01: orders, refunds, tickets and attendees of another event are 404', async () => {
  const bOrder = (await buy(buyer3.auth, passB.id)).body.data;
  assert.equal((await api().get(adm(`/orders/${bOrder.id}`)).set(orgA.owner.auth)).status, 404);
  assert.equal((await api().post(adm(`/orders/${bOrder.id}/refunds`)).set(orgA.owner.auth).send({ reason: 'cross tenant' })).status, 404);
  assert.equal((await api().get(adm('/orders', eventB)).set(orgA.owner.auth)).status, 404);
  await startPay(buyer3.auth, bOrder.id);
  await simulate(buyer3.auth, bOrder.id);
  const [bt] = await ticketsOf(bOrder.id);
  assert.equal((await api().post(adm(`/tickets/${bt.id}/revoke`)).set(orgA.owner.auth).send({ reasonCode: 'fraud' })).status, 404);
  assert.equal((await models.Ticket.findByPk(bt.id)).status, 'active');
  const inList = await api().get(adm('/orders?pageSize=100')).set(orgA.owner.auth);
  assert.ok(!inList.body.data.some((r) => r.id === bOrder.id));
});

// ── Attendees ───────────────────────────────────────────────
test('AT-01: attendee list shows pass, ticket status, consents chips, with filters', async () => {
  const u = await userOf('buyer3@test.dev');
  await api().put(`/v1/me/consents?eventId=${eventA.id}`).set(buyer3.auth).send({ consents: { marketing: true, networking: true, ai_matchmaking: true } });
  const res = await api().get(adm('/attendees?q=buyer3')).set(manager.auth);
  assert.equal(res.status, 200);
  const row = res.body.data.find((r) => r.userId === u.id);
  assert.equal(row.email, 'buyer3@test.dev');
  assert.deepEqual(row.consentChips, ['Mkt', 'Net', 'AI']);
  assert.ok(row.ticket.status);
  assert.ok(row.pass.name);
  const byConsent = await api().get(adm('/attendees?consent=ai_matchmaking')).set(manager.auth);
  assert.ok(byConsent.body.data.every((r) => r.consents.ai_matchmaking));
  const code = (await models.Ticket.findOne({ where: { holderUserId: u.id, eventId: eventA.id } })).publicCode;
  const byCode = await api().get(adm(`/attendees?q=${code}`)).set(manager.auth);
  assert.equal(byCode.body.data[0].userId, u.id);
  const byPass = await api().get(adm(`/attendees?passTypeId=${passFree.id}&ticketStatus=active`)).set(manager.auth);
  assert.ok(byPass.body.data.every((r) => r.pass.id === passFree.id));
  assert.equal((await api().get(adm('/attendees')).set(gate.auth)).status, 403);
});

test('AT-02/RG-007: details show profile, consent states, tickets; corrections need reason and are audited; consents untouchable', async () => {
  const u = await userOf('buyer1@test.dev');
  const d = await api().get(adm(`/attendees/${u.id}`)).set(manager.auth);
  assert.equal(d.status, 200);
  assert.equal(d.body.data.profile.email, 'buyer1@test.dev');
  assert.equal(d.body.data.consents.length, 5);
  assert.equal(d.body.data.profile.answers.full_name, 'Buyer 1 Updated');
  assert.equal((await api().patch(adm(`/attendees/${u.id}`)).set(manager.auth).send({ reason: 'typo fix', fullName: 'X' })).status, 403);
  assert.equal((await api().patch(adm(`/attendees/${u.id}`)).set(finance.auth).send({ fullName: 'No reason' })).status, 422);
  const fix = await api().patch(adm(`/attendees/${u.id}`)).set(finance.auth).send({ reason: 'attendee request', fullName: 'Buyer One Corrected', answers: { full_name: 'Buyer One Corrected' }, consents: { marketing: true } });
  assert.equal(fix.status, 200);
  assert.equal(fix.body.data.profile.fullName, 'Buyer One Corrected');
  const consentNow = fix.body.data.consents.find((c) => c.purpose === 'marketing');
  assert.equal(consentNow.granted, false, 'admins can not change consents');
  const a = await models.AuditEvent.findOne({ where: { action: 'attendee.corrected', objectId: u.id } });
  assert.equal(a.reason, 'attendee request');
  assert.ok('fullName' in a.before);
  assert.equal(a.after.fullName, 'Buyer One Corrected');
  const stranger = await models.User.create({ email: 'stranger@test.dev', fullName: 'Stranger' });
  assert.equal((await api().get(adm(`/attendees/${stranger.id}`)).set(manager.auth)).status, 404, 'not an attendee of this event');
  assert.equal((await api().get(adm(`/attendees/${u.id}`, eventB)).set(orgB.owner.auth)).status, 404);
});

test('MA Account: /me/summary counts saved sessions, attended events and upcoming tickets', async () => {
  const u = await userOf('buyer2@test.dev');
  const session = await models.Session.create({ eventId: eventA.id, title: { en: 'S' }, startsAt: new Date(), endsAt: new Date(Date.now() + 3600000), status: 'published' });
  await models.SavedSession.create({ userId: u.id, eventId: eventA.id, sessionId: session.id });
  await models.Ticket.update({ checkedInAt: new Date() }, { where: { holderUserId: u.id, status: 'active' } });
  const res = await api().get(`/v1/me/summary?eventId=${eventA.id}`).set(buyer2.auth);
  assert.equal(res.status, 200);
  assert.equal(res.body.data.savedSessions, 1);
  assert.equal(res.body.data.eventsAttended, 1);
  assert.ok(res.body.data.upcomingTickets >= 1);
  assert.equal((await api().get('/v1/me/summary')).status, 401);
});
