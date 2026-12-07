'use strict';

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const h = require('./helpers');
const bus = require('../src/shared/bus');

const { models } = h;
const A = '/v1/admin/events';

let admin; let org; let other; let ev; let eventId; let base;
let owner; let gate;
let venue; let zone; let roomA; let roomB; let track;
let standard; let vip; let visitor;
let u1; let u2; let u3;
let sp1; let sp2;
const attendeeAuth = {};
const busEvents = [];

const at = (hours) => new Date(base + hours * 3_600_000).toISOString();
const adm = (path) => `${A}/${eventId}${path}`;
const pub = (path) => `/v1/events/${eventId}${path}`;

async function ticketFor(user, passType) {
  const n = (await models.Order.count({ where: { eventId } })) + 1;
  const order = await models.Order.create({ eventId, orderNumber: n, buyerUserId: user.id, status: 'paid' });
  return models.Ticket.create({
    eventId, orderId: order.id, passTypeId: passType.id, holderUserId: user.id, publicCode: `TKT-${crypto.randomBytes(5).toString('hex')}`, qrToken: crypto.randomBytes(24).toString('hex'), status: 'active',
  });
}

async function makeSpeaker(body = {}) {
  const res = await h.api().post(adm('/speakers')).set(owner.auth).send({ fullName: { en: 'Speaker', ar: 'متحدث' }, ...body });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const pubRes = await h.api().post(adm(`/speakers/${res.body.data.id}/publish`)).set(owner.auth);
  assert.equal(pubRes.status, 200);
  return pubRes.body.data;
}

async function makeSession(body = {}) {
  const res = await h.api().post(adm('/sessions')).set(owner.auth).send({ title: { en: 'Session', ar: 'جلسة' }, startsAt: at(1), endsAt: at(2), ...body });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data;
}

const publishSession = (id) => h.api().post(adm(`/sessions/${id}/publish`)).set(owner.auth);

before(async () => {
  await h.resetDb();
  await h.createPlatformAdmin();
  admin = await h.staffLogin('root@tx.test');
  org = await h.createOrgWithOwner(admin.auth, { name: 'Org A', ownerEmail: 'owner.a@test.dev' });
  other = await h.createOrgWithOwner(admin.auth, { name: 'Org B', ownerEmail: 'owner.b@test.dev' });
  owner = org.owner;
  ev = await h.createEvent(owner.auth);
  eventId = ev.id;
  base = new Date(ev.startsAt).getTime();
  await models.Event.update({ status: 'open' }, { where: { id: eventId } });
  gate = await h.addTeamMember(owner.auth, eventId, { fullName: 'Gate Guy', email: 'gate@test.dev', role: 'gate_staff' });

  venue = await models.Venue.create({ eventId, name: { en: 'CICC', ar: 'المركز' }, status: 'published', accessibilityNotes: { en: 'Step-free entrance' } });
  zone = await models.VenueZone.create({ eventId, venueId: venue.id, code: 'Z1', name: { en: 'Main hall', ar: 'القاعة' }, floor: 'Ground' });
  roomA = await models.Room.create({ eventId, venueId: venue.id, zoneId: zone.id, name: { en: 'Room A', ar: 'أ' }, capacity: 100 });
  roomB = await models.Room.create({ eventId, venueId: venue.id, zoneId: zone.id, name: { en: 'Room B', ar: 'ب' }, capacity: 50 });
  track = await models.Track.create({ eventId, name: { en: 'AI', ar: 'ذكاء' } });

  visitor = await models.PassType.create({ eventId, key: 'visitor', name: { en: 'Visitor' }, status: 'on_sale', upgradeMessage: { en: 'Upgrade to Standard', ar: 'ترقية' } });
  standard = await models.PassType.create({ eventId, key: 'standard', name: { en: 'Standard' }, status: 'on_sale', upgradeMessage: { en: 'Upgrade to VIP for workshops', ar: 'ترقية' } });
  vip = await models.PassType.create({ eventId, key: 'vip', name: { en: 'VIP' }, status: 'on_sale' });
  const rule = (passType, key, access) => models.EntitlementRule.create({ eventId, passTypeId: passType.id, subjectType: 'session_group', subjectKey: key, access });
  await Promise.all([rule(standard, 'main_stage', 'included'), rule(standard, 'workshops', 'upgrade'), rule(vip, 'main_stage', 'included'), rule(vip, 'workshops', 'included')]);

  const users = {};
  for (const n of ['u1', 'u2', 'u3']) {
    const session = await h.attendeeLogin(`${n}@test.dev`);
    attendeeAuth[`${n}@test.dev`] = session.auth;
    users[n] = session.user;
  }
  ({ u1, u2, u3 } = users);
  await ticketFor(u1, standard);
  await ticketFor(u2, vip);
  await ticketFor(u3, vip);

  for (const name of ['session.changed', 'content.changed']) bus.on(name, (p) => busEvents.push({ name, ...p }));

  sp1 = await makeSpeaker({ fullName: { en: 'Dana Fox', ar: 'دانة' }, email: 'dana@x.com', bio: { en: 'Bio', ar: 'سيرة' } });
  sp2 = await makeSpeaker({ fullName: { en: 'Omar K', ar: 'عمر' } });
});

async function login(email) {
  if (!attendeeAuth[email]) attendeeAuth[email] = (await h.attendeeLogin(email)).auth;
  return attendeeAuth[email];
}

// ── A. session types & reference ────────────────────────────
test('AG-02 session types CRUD and reference data', async () => {
  const list = await h.api().get(adm('/session-types')).set(owner.auth);
  assert.equal(list.status, 200);
  assert.ok(list.body.data.some((t) => t.key === 'workshop' && t.defaultBookingRule === 'booking_required'));

  const create = await h.api().post(adm('/session-types')).set(owner.auth).send({ key: 'hackathon', name: { en: 'Hackathon' }, defaultBookingRule: 'booking_required' });
  assert.equal(create.status, 201);
  assert.equal((await h.api().post(adm('/session-types')).set(owner.auth).send({ key: 'hackathon', name: { en: 'Dup' } })).status, 409);

  const ref = await h.api().get(adm('/agenda/reference')).set(owner.auth);
  assert.equal(ref.status, 200);
  assert.equal(ref.body.data.tracks[0].sessions, 0);
  assert.equal(ref.body.data.rooms.find((r) => r.id === roomA.id).zone.code, 'Z1');
  assert.ok(ref.body.data.sessionTypes.length >= 8);
  assert.equal((await h.api().delete(adm(`/session-types/${create.body.data.id}`)).set(owner.auth)).status, 204);
});

// ── B. sessions ─────────────────────────────────────────────
test('sessions: validation of references, speakers and event dates', async () => {
  const otherEv = await h.createEvent(other.owner.auth);
  const foreignTrack = await models.Track.create({ eventId: otherEv.id, name: { en: 'X' } });
  const draftSpeaker = (await h.api().post(adm('/speakers')).set(owner.auth).send({ fullName: { en: 'Draft Dan' } })).body.data;

  const post = (body) => h.api().post(adm('/sessions')).set(owner.auth).send({ title: { en: 'T' }, startsAt: at(1), endsAt: at(2), ...body });
  assert.equal((await post({ trackId: foreignTrack.id })).body.error.code, 'REFERENCE_MISMATCH');
  const draftRes = await post({ speakers: [{ speakerId: draftSpeaker.id }] });
  assert.equal(draftRes.status, 422);
  assert.equal(draftRes.body.error.code, 'SPEAKER_NOT_PUBLISHED');
  assert.equal((await post({ startsAt: at(-48), endsAt: at(-47) })).body.error.code, 'OUTSIDE_EVENT_DATES');
  assert.equal((await post({ startsAt: at(3), endsAt: at(2) })).status, 422);
  assert.equal((await post({ title: {} })).status, 422);
});

test('UAT-04: overlaps are reported on drafts and block publishing', async () => {
  const s1 = await makeSession({ roomId: roomA.id, startsAt: at(5), endsAt: at(6), speakers: [{ speakerId: sp1.id }] });
  assert.deepEqual(s1.validation.errors, []);
  assert.equal((await publishSession(s1.id)).status, 200);

  const s2 = await makeSession({ roomId: roomA.id, startsAt: at(5.5), endsAt: at(6.5), speakers: [{ speakerId: sp1.id }] });
  const codes = s2.validation.errors.map((e) => e.code).sort();
  assert.deepEqual(codes, ['ROOM_OVERLAP', 'SPEAKER_OVERLAP']);
  assert.equal(s2.validation.errors[0].sessionId, s1.id);
  assert.ok(s2.validation.errors[0].title.en);

  const blocked = await publishSession(s2.id);
  assert.equal(blocked.status, 422);
  assert.equal(blocked.body.error.code, 'SESSION_VALIDATION_FAILED');
  assert.equal(blocked.body.error.details.errors.length, 2);

  // fix: move to another room and another speaker
  const fixed = await h.api().patch(adm(`/sessions/${s2.id}`)).set(owner.auth).send({ roomId: roomB.id, speakers: [{ speakerId: sp2.id, role: 'moderator' }] });
  assert.equal(fixed.status, 200);
  assert.deepEqual(fixed.body.data.validation.errors, []);
  assert.equal((await publishSession(s2.id)).status, 200);

  // a published session may not be edited into an overlap
  const bad = await h.api().patch(adm(`/sessions/${s2.id}`)).set(owner.auth).send({ roomId: roomA.id });
  assert.equal(bad.status, 422);
  assert.equal(bad.body.error.code, 'SESSION_VALIDATION_FAILED');
});

test('session.changed / content.changed are emitted after commit; moves are typed', async () => {
  const s = await makeSession({ startsAt: at(8), endsAt: at(9), roomId: roomB.id });
  busEvents.length = 0;
  await publishSession(s.id);
  await h.api().patch(adm(`/sessions/${s.id}`)).set(owner.auth).send({ startsAt: at(8.5), endsAt: at(9.5) });
  await h.api().patch(adm(`/sessions/${s.id}`)).set(owner.auth).send({ title: { en: 'Renamed' } });
  await new Promise((r) => setTimeout(r, 100));
  const types = busEvents.filter((e) => e.name === 'session.changed' && e.session.id === s.id).map((e) => e.changeType);
  assert.deepEqual(types, ['published', 'moved', 'updated']);
  assert.ok(busEvents.some((e) => e.name === 'content.changed' && e.entityType === 'session' && e.action === 'published'));
});

test('AG-006: rule changes are audited and listed; capacity cannot drop below bookings', async () => {
  const s = await makeSession({ startsAt: at(10), endsAt: at(11), capacity: 30, bookingRule: 'booking_required' });
  await h.api().patch(adm(`/sessions/${s.id}`)).set(owner.auth).send({ capacity: 20 });
  await h.api().patch(adm(`/sessions/${s.id}`)).set(owner.auth).send({ title: { en: 'No rule change' } });
  const changes = await h.api().get(adm(`/sessions/${s.id}/rule-changes`)).set(owner.auth);
  assert.equal(changes.status, 200);
  assert.equal(changes.body.data.length, 1);
  assert.equal(changes.body.data[0].summary, 'Capacity 30 → 20');
  assert.equal(changes.body.data[0].actor, 'Olivia Owner');

  await models.Session.update({ bookedCount: 15 }, { where: { id: s.id } });
  const low = await h.api().patch(adm(`/sessions/${s.id}`)).set(owner.auth).send({ capacity: 10 });
  assert.equal(low.status, 422);
  assert.equal(low.body.error.code, 'CAPACITY_BELOW_BOOKED');
});

test('delete rules and cancel flow', async () => {
  const draft = await makeSession({ startsAt: at(12), endsAt: at(13) });
  assert.equal((await h.api().delete(adm(`/sessions/${draft.id}`)).set(owner.auth)).status, 204);

  const live = await makeSession({ startsAt: at(14), endsAt: at(15), accessGroup: 'main_stage' });
  await publishSession(live.id);
  await models.SavedSession.create({ userId: u1.id, eventId, sessionId: live.id });
  const del = await h.api().delete(adm(`/sessions/${live.id}`)).set(owner.auth);
  assert.equal(del.status, 409);
  assert.match(del.body.error.message, /1 attendee/);

  busEvents.length = 0;
  const cancelled = await h.api().post(adm(`/sessions/${live.id}/cancel`)).set(owner.auth).send({ reason: 'Speaker ill' });
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.body.data.status, 'cancelled');
  await new Promise((r) => setTimeout(r, 100));
  assert.ok(busEvents.some((e) => e.name === 'session.changed' && e.changeType === 'cancelled'));
  assert.equal((await h.api().post(adm(`/sessions/${live.id}/cancel`)).set(owner.auth).send({ reason: 'again' })).status, 409);
  assert.equal((await h.api().patch(adm(`/sessions/${live.id}`)).set(owner.auth).send({ title: { en: 'x' } })).status, 409);
});

test('grid, list filters and header counts', async () => {
  const grid = await h.api().get(adm('/agenda/grid')).set(owner.auth);
  assert.equal(grid.status, 200);
  assert.match(grid.body.data.summary, /\d+ sessions · 1 tracks · 2 rooms/);
  assert.equal(grid.body.data.rooms.length, 2);
  const flat = [...grid.body.data.rooms.flatMap((r) => r.sessions), ...grid.body.data.unassigned];
  assert.ok(flat.length >= 2);
  assert.ok(flat.every((s) => typeof s.overlaps.room === 'boolean'));

  const dsess = await makeSession({ roomId: roomB.id, startsAt: at(20), endsAt: at(21), trackId: track.id, speakers: [{ speakerId: sp2.id }] });
  const byTrack = await h.api().get(adm(`/sessions?trackId=${track.id}`)).set(owner.auth);
  assert.deepEqual(byTrack.body.data.map((s) => s.id), [dsess.id]);
  assert.equal(byTrack.body.meta.total, 1);

  const bySpeaker = await h.api().get(adm('/sessions?q=omar')).set(owner.auth);
  assert.ok(bySpeaker.body.data.some((s) => s.id === dsess.id));
  const row = bySpeaker.body.data.find((s) => s.id === dsess.id);
  assert.equal(row.speakers[0].fullName.en, 'Omar K');
  assert.equal(row.room.name.en, 'Room B');

  const drafts = await h.api().get(adm('/sessions?status=draft&sort=title&dir=desc&pageSize=2')).set(owner.auth);
  assert.equal(drafts.status, 200);
  assert.ok(drafts.body.data.length <= 2 && drafts.body.data.every((s) => s.status === 'draft'));
});

test('permissions and tenant isolation (UAT-01)', async () => {
  assert.equal((await h.api().post(adm('/sessions')).set(gate.auth).send({ title: { en: 'x' }, startsAt: at(1), endsAt: at(2) })).status, 403);
  assert.equal((await h.api().get(adm('/sessions')).set(other.owner.auth)).status, 404);
  const s = await makeSession({ startsAt: at(30), endsAt: at(31) });
  const otherEv = await h.createEvent(other.owner.auth);
  assert.equal((await h.api().get(`${A}/${otherEv.id}/sessions/${s.id}`).set(other.owner.auth)).status, 404);
  assert.equal((await h.api().get(adm('/sessions'))).status, 401);
});

// ── C. speakers ─────────────────────────────────────────────
test('speakers: versioning, revisions, language gaps, private email, delete guard', async () => {
  const created = await h.api().post(adm('/speakers')).set(owner.auth).send({ fullName: { en: 'Lina Ahmed' }, email: 'lina@x.com', role: 'mentor', company: 'Nile AI' });
  assert.equal(created.status, 201);
  const id = created.body.data.id;
  assert.equal(created.body.data.version, 1);
  assert.deepEqual(created.body.data.missingLanguages.sort(), ['ar', 'en']);

  const patched = await h.api().patch(adm(`/speakers/${id}`)).set(owner.auth).send({ bio: { en: 'Mentor', ar: 'مرشد' }, fullName: { en: 'Lina Ahmed', ar: 'لينا' } });
  assert.equal(patched.body.data.version, 2);
  assert.deepEqual(patched.body.data.languages, ['en', 'ar']);
  assert.equal(patched.body.data.editedBy.name, 'Olivia Owner');
  const revs = await h.api().get(adm(`/speakers/${id}/revisions`)).set(owner.auth);
  assert.equal(revs.body.data.length, 2);

  const gaps = await h.api().get(adm('/speakers?gap=ar&role=speaker')).set(owner.auth);
  assert.ok(gaps.body.data.every((s) => s.missingLanguages.includes('ar')));
  const search = await h.api().get(adm('/speakers?q=nile')).set(owner.auth);
  assert.equal(search.body.data.length, 1);
  assert.equal(search.body.data[0].email, 'lina@x.com'); // admin sees private e-mail

  assert.equal((await h.api().patch(adm(`/speakers/${id}`)).set(owner.auth).send({ websiteUrl: 'javascript:alert(1)' })).status, 422);
  assert.equal((await h.api().patch(adm(`/speakers/${id}`)).set(owner.auth).send({ websiteUrl: 'http://example.com' })).status, 422);

  // delete guard: sp1 is attached to sessions
  const del = await h.api().delete(adm(`/speakers/${sp1.id}`)).set(owner.auth);
  assert.equal(del.status, 409);
  assert.equal(del.body.error.code, 'SPEAKER_HAS_SESSIONS');
  assert.ok(del.body.error.details.sessions.length >= 1);
  assert.ok(del.body.error.details.sessions[0].title && del.body.error.details.sessions[0].status);
  assert.equal((await h.api().post(adm(`/speakers/${sp1.id}/unpublish`)).set(owner.auth)).status, 409);

  assert.equal((await h.api().delete(adm(`/speakers/${id}`)).set(owner.auth)).status, 204);
});

// ── D. import ───────────────────────────────────────────────
const CSV = [
  'Full name,Role,Email,LinkedIn,Website',
  'Ivy Import,speaker,ivy@x.com,https://linkedin.com/in/ivy,https://ivy.dev',
  'Ivy Import,speaker,ivy2@x.com,,',
  ',speaker,nobody@x.com,,',
  'Eve Hack,speaker,eve@x.com,javascript:alert(1),',
  'Bob Local,speaker,bob@x.com,http://localhost/x,',
  'Existing Dana,speaker,dana@x.com,,',
  'Cred User,speaker,cred@x.com,https://user:pw@evil.com/,',
].join('\n');

test('IM-01: import validation categories, then commit of valid rows as drafts', async () => {
  const res = await h.api().post(adm('/import/validate?kind=speakers')).set(owner.auth).set('Content-Type', 'text/csv').send(CSV);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.data.counts, { total: 7, valid: 1, duplicates: 2, missing: 1, unsafe: 3, invalid: 0 });
  const rows = res.body.data.skipped.map((s) => s.row);
  assert.deepEqual(rows, [2, 3, 4, 5, 6, 7]);
  assert.equal(res.body.data.skipped[0].problems[0].code, 'duplicate');

  const commit = await h.api().post(adm('/import/commit')).set(owner.auth).send({ kind: 'speakers', csv: CSV, mode: 'valid_only' });
  assert.equal(commit.status, 201);
  assert.equal(commit.body.data.inserted, 1);
  const imported = await models.Speaker.findOne({ where: { eventId, email: 'ivy@x.com' } });
  assert.equal(imported.status, 'draft');
  assert.equal(imported.importBatchId, commit.body.data.batchId);

  // second commit: the same row is now an existing duplicate
  const again = await h.api().post(adm('/import/commit')).set(owner.auth).send({ kind: 'speakers', csv: CSV });
  assert.equal(again.body.data.inserted, 0);

  const partners = await h.api().post(adm('/import/validate')).set(owner.auth).send({ kind: 'partners', rows: [{ name: 'Acme', type: 'sponsor', website: 'https://acme.io' }, { name: 'NoType' }, { name: 'Acme', type: 'exhibitor' }, { name: { en: 'Bad', ar: '' }, type: 'sponsor', website: 'http://10.0.0.5/' }] });
  assert.deepEqual(partners.body.data.counts, { total: 4, valid: 1, duplicates: 1, missing: 1, unsafe: 1, invalid: 0 });
  assert.equal((await h.api().post(adm('/import/validate')).set(gate.auth).send({ kind: 'partners', rows: [] })).status, 403);
});

// ── E. partners ─────────────────────────────────────────────
let partnerA; let partnerB; let exhibitorSession;

test('EX-01: partners, booths and publishing', async () => {
  const booth = await h.api().post(adm('/booths')).set(owner.auth).send({ code: 'B-12', zoneId: zone.id });
  assert.equal(booth.status, 201);
  const dup = await h.api().post(adm('/booths')).set(owner.auth).send({ code: 'B-12' });
  assert.equal(dup.status, 409);
  assert.equal(dup.body.error.code, 'BOOTH_CODE_TAKEN');

  const a = await h.api().post(adm('/partners')).set(owner.auth).send({ kind: 'exhibitor', name: { en: 'Nile AI', ar: 'نايل' }, boothId: booth.body.data.id, websiteUrl: 'https://nile.ai', category: 'AI & Data' });
  assert.equal(a.status, 201);
  partnerA = a.body.data;
  assert.equal(partnerA.booth.code, 'B-12');
  const b = await h.api().post(adm('/partners')).set(owner.auth).send({ kind: 'sponsor', name: { en: 'Delta Bank' }, tier: 'Gold' });
  partnerB = b.body.data;

  assert.equal((await h.api().post(adm('/partners')).set(owner.auth).send({ name: { en: 'Evil' }, websiteUrl: 'http://evil.com' })).status, 422);
  assert.equal((await h.api().delete(adm(`/booths/${booth.body.data.id}`)).set(owner.auth)).status, 409);

  const published = await h.api().post(adm(`/partners/${partnerA.id}/publish`)).set(owner.auth);
  assert.equal(published.body.data.status, 'published');
  assert.equal(published.body.data.version, 2);
  const list = await h.api().get(adm('/partners?kind=sponsor')).set(owner.auth);
  assert.deepEqual(list.body.data.map((p) => p.id), [partnerB.id]);
});

test('EX-001/EX-002: contact invite creates exhibitor_admin; partner user only touches own partner', async () => {
  const invite = await h.api().post(adm(`/partners/${partnerA.id}/contacts`)).set(owner.auth).send({ name: 'Mona Exhibitor', email: 'mona@nile.ai', access: 'admin', invite: true });
  assert.equal(invite.status, 201, JSON.stringify(invite.body));
  assert.ok(invite.body.data.devInviteToken);
  const user = await models.User.findOne({ where: { email: 'mona@nile.ai' } });
  assert.equal(user.status, 'invited');
  assert.equal(user.organizationId, ev.organizationId);
  assert.ok(await models.RoleAssignment.findOne({ where: { userId: user.id, eventId, role: 'exhibitor_admin' } }));
  assert.equal((await h.api().post(adm(`/partners/${partnerA.id}/contacts`)).set(owner.auth).send({ name: 'Dup', email: 'mona@nile.ai' })).status, 409);

  await h.api().post('/v1/auth/password/reset').send({ token: invite.body.data.devInviteToken, newPassword: h.PASSWORD });
  const mona = await h.staffLogin('mona@nile.ai');

  const profile = await h.api().get(`/v1/partner/events/${eventId}/profile`).set(mona.auth);
  assert.equal(profile.status, 200);
  assert.equal(profile.body.data.id, partnerA.id);
  assert.equal(profile.body.data.contacts.length, 1);

  const patched = await h.api().patch(`/v1/partner/events/${eventId}/profile`).set(mona.auth).send({ description: { en: 'We build AI' }, websiteUrl: 'https://nile.ai/new', kind: 'sponsor', tier: 'Platinum' });
  assert.equal(patched.status, 200);
  assert.equal(patched.body.data.description.en, 'We build AI');
  assert.equal(patched.body.data.kind, 'exhibitor'); // protected fields are ignored
  assert.equal(patched.body.data.tier, null);
  assert.equal((await h.api().patch(`/v1/partner/events/${eventId}/profile`).set(mona.auth).send({ websiteUrl: 'javascript:alert(1)' })).status, 422);

  // admin endpoints are closed to partner users, and partner B is untouched
  assert.equal((await h.api().get(adm(`/partners/${partnerB.id}`)).set(mona.auth)).status, 403);
  assert.equal((await h.api().patch(adm(`/partners/${partnerB.id}`)).set(mona.auth).send({ category: 'x' })).status, 403);
  assert.equal((await models.Partner.findByPk(partnerB.id)).category, null);

  // an owner is not a partner contact: no profile
  assert.equal((await h.api().get(`/v1/partner/events/${eventId}/profile`).set(owner.auth)).status, 403);

  // existing same-org user is reused
  const again = await h.api().post(adm(`/partners/${partnerB.id}/contacts`)).set(owner.auth).send({ name: 'Mona', email: 'mona@nile.ai', access: 'representative', invite: true });
  assert.equal(again.status, 201);
  assert.equal(again.body.data.devInviteToken, undefined);
  assert.equal(await models.User.count({ where: { email: 'mona@nile.ai' } }), 1);
  exhibitorSession = mona;
});

// ── F. FAQ & pages ──────────────────────────────────────────
test('AIC-03: FAQ and pages CRUD, filters, publish and verified date', async () => {
  const faq = await h.api().post(adm('/faq')).set(owner.auth).send({ question: { en: 'Where is parking?' }, answer: { en: 'Gate 2' }, category: 'Venue' });
  assert.equal(faq.status, 201);
  assert.equal(faq.body.data.verified, false);
  assert.deepEqual(faq.body.data.missingLanguages, ['ar']);

  const verified = await h.api().post(adm(`/faq/${faq.body.data.id}/verify`)).set(owner.auth);
  assert.equal(verified.body.data.verified, true);
  assert.equal(verified.body.data.version, 2);

  assert.equal((await h.api().get(adm('/faq?missing=ar')).set(owner.auth)).body.data.length, 1);
  assert.equal((await h.api().get(adm('/faq?language=ar')).set(owner.auth)).body.data.length, 0);
  assert.equal((await h.api().get(adm('/faq?q=parking&status=draft')).set(owner.auth)).body.data.length, 1);

  // drafts are invisible to attendees
  assert.equal((await h.api().get(pub('/faq'))).body.data.length, 0);
  await h.api().post(adm(`/faq/${faq.body.data.id}/publish`)).set(owner.auth);
  const publicFaq = await h.api().get(pub('/faq?lang=ar'));
  assert.equal(publicFaq.body.data[0].question, 'Where is parking?'); // falls back to EN

  const page = await h.api().post(adm('/pages')).set(owner.auth).send({ slug: 'visa-info', kind: 'practical_info', title: { en: 'Visa information' }, body: { en: 'Apply early' } });
  assert.equal(page.status, 201);
  assert.equal((await h.api().post(adm('/pages')).set(owner.auth).send({ slug: 'visa-info', title: { en: 'dup' } })).status, 409);
  assert.equal((await h.api().get(pub('/pages/visa-info'))).status, 404);
  await h.api().post(adm(`/pages/${page.body.data.id}/publish`)).set(owner.auth);
  const got = await h.api().get(pub('/pages/visa-info'));
  assert.equal(got.body.data.body, 'Apply early');
  assert.equal((await h.api().patch(adm(`/faq/${faq.body.data.id}`)).set(gate.auth).send({ category: 'x' })).status, 403);
});

// ── G. attendee-facing ──────────────────────────────────────
let std; let workshop; let mainSession;

test('attendee agenda: drafts are invisible, access status differs by pass (UAT-03)', async () => {
  mainSession = await makeSession({ title: { en: 'Opening keynote', ar: 'الافتتاح' }, startsAt: at(40), endsAt: at(41), accessGroup: 'main_stage', roomId: roomA.id, speakers: [{ speakerId: sp1.id }], capacity: 100 });
  workshop = await makeSession({ title: { en: 'AI workshop' }, startsAt: at(42), endsAt: at(43), accessGroup: 'workshops', roomId: roomB.id, bookingRule: 'booking_required', capacity: 1 });
  const hidden = await makeSession({ title: { en: 'Secret draft' }, startsAt: at(44), endsAt: at(45), accessGroup: 'main_stage' });
  await publishSession(mainSession.id);
  await publishSession(workshop.id);

  const t1 = await login('u1@test.dev');
  const res = await h.api().get(pub('/agenda')).set(t1);
  assert.equal(res.status, 200);
  const byId = new Map(res.body.data.map((s) => [s.id, s]));
  assert.ok(!byId.has(hidden.id));
  assert.equal(byId.get(mainSession.id).access.status, 'included');
  assert.equal(byId.get(mainSession.id).room.zone.name, 'Main hall');
  assert.equal(byId.get(mainSession.id).room.venue.name, 'CICC');
  assert.equal(byId.get(mainSession.id).speakers[0].fullName, 'Dana Fox');
  assert.equal(byId.get(workshop.id).access.status, 'upgrade'); // standard pass
  assert.equal(byId.get(workshop.id).access.reason_code, 'PASS_NOT_ELIGIBLE');
  assert.equal(byId.get(workshop.id).access.upgrade_message, 'Upgrade to VIP for workshops');

  const t2 = await login('u2@test.dev');
  const vipView = await h.api().get(pub('/agenda')).set(t2);
  assert.equal(vipView.body.data.find((s) => s.id === workshop.id).access.status, 'booking_required');

  const anon = await h.api().get(pub('/agenda'));
  assert.equal(anon.body.data.find((s) => s.id === mainSession.id).access.reason_code, 'NO_TICKET');

  const eligible = await h.api().get(pub('/agenda?eligible=true')).set(t1);
  assert.ok(eligible.body.data.some((s) => s.id === mainSession.id));
  assert.ok(!eligible.body.data.some((s) => s.id === workshop.id));
  assert.equal((await h.api().get(pub(`/agenda?speakerId=${sp1.id}`)).set(t1)).body.data.length >= 1, true);
  assert.equal((await h.api().get(pub('/agenda?q=keynote')).set(t1)).body.data.length, 1);
  assert.equal((await h.api().get(pub(`/sessions/${hidden.id}`)).set(t1)).status, 404);
  assert.equal((await h.api().get(pub(`/sessions/${mainSession.id}?lang=ar`)).set(t1)).body.data.title, 'الافتتاح');

  // draft event is invisible entirely
  const draftEv = await h.createEvent(owner.auth);
  assert.equal((await h.api().get(`/v1/events/${draftEv.id}/agenda`)).status, 404);
});

test('AG-004: ETag honours If-None-Match and changes when content changes', async () => {
  const t1 = await login('u1@test.dev');
  const first = await h.api().get(pub('/agenda')).set(t1);
  const etag = first.headers.etag;
  assert.ok(etag);
  assert.equal(first.headers['cache-control'], 'no-cache');
  const second = await h.api().get(pub('/agenda')).set(t1).set('If-None-Match', etag);
  assert.equal(second.status, 304);

  await h.api().patch(adm(`/sessions/${mainSession.id}`)).set(owner.auth).send({ title: { en: 'Opening keynote (moved)' } });
  const third = await h.api().get(pub('/agenda')).set(t1).set('If-None-Match', etag);
  assert.equal(third.status, 200);
  assert.notEqual(third.headers.etag, etag);
});

test('preview as pass uses the same access evaluation', async () => {
  const res = await h.api().get(adm(`/preview/agenda?passTypeId=${standard.id}`)).set(owner.auth);
  assert.equal(res.status, 200);
  assert.equal(res.body.data.sessions.find((s) => s.id === workshop.id).access.status, 'upgrade');
  assert.equal(res.body.data.sessions.find((s) => s.id === mainSession.id).access.status, 'included');
  const visitorView = await h.api().get(adm(`/preview/agenda?passTypeId=${visitor.id}`)).set(owner.auth);
  assert.equal(visitorView.body.data.sessions.find((s) => s.id === mainSession.id).access.status, 'prohibited');
  assert.equal((await h.api().get(adm('/preview/agenda?passTypeId=00000000-0000-4000-8000-000000000000')).set(owner.auth)).status, 404);
});

test('public speakers, partners, venues and search; private data stays private', async () => {
  const list = await h.api().get(pub('/speakers'));
  assert.equal(list.status, 200);
  assert.ok(list.body.data.length >= 2);
  const detail = await h.api().get(pub(`/speakers/${sp1.id}`));
  assert.equal(detail.body.data.fullName, 'Dana Fox');
  assert.ok(detail.body.data.sessions.length >= 1);
  assert.ok(!JSON.stringify(list.body).includes('dana@x.com') && !JSON.stringify(detail.body).includes('dana@x.com'));

  const draftSpeaker = await models.Speaker.findOne({ where: { eventId, email: 'ivy@x.com' } });
  assert.equal((await h.api().get(pub(`/speakers/${draftSpeaker.id}`))).status, 404);

  const partners = await h.api().get(pub('/partners?kind=exhibitor'));
  assert.deepEqual(partners.body.data.map((p) => p.id), [partnerA.id]);
  assert.equal((await h.api().get(pub(`/partners/${partnerB.id}`))).status, 404); // still draft
  const one = await h.api().get(pub(`/partners/${partnerA.id}`));
  assert.equal(one.body.data.booth.zone, 'Main hall');

  const venues = await h.api().get(pub('/venues'));
  assert.equal(venues.body.data[0].zones[0].rooms.length, 2);
  assert.equal(venues.body.data[0].accessibility, 'Step-free entrance');

  const search = await h.api().get(pub('/search?q=keynote'));
  assert.equal(search.body.data.sessions.length, 1);
  assert.equal((await h.api().get(pub('/search?q=parking'))).body.data.faq.length, 1);
  assert.equal((await h.api().get(pub('/search?q=nile'))).body.data.partners.length, 1);
  assert.equal((await h.api().get(pub('/search?q=a'))).status, 422);
  assert.equal((await h.api().get(pub('/search?q=secret'))).body.data.sessions.length, 0);
});

test('AG-003: My Agenda — save, idempotency, ineligible, conflicts, meetings, removal', async () => {
  const t1 = await login('u1@test.dev');
  const saved = await h.api().post('/v1/me/agenda').set(t1).send({ sessionId: mainSession.id });
  assert.equal(saved.status, 201);
  assert.equal((await h.api().post('/v1/me/agenda').set(t1).send({ sessionId: mainSession.id })).status, 200);
  assert.equal(await models.SavedSession.count({ where: { userId: u1.id, sessionId: mainSession.id } }), 1);
  assert.equal(await models.AnalyticsEvent.count({ where: { name: 'session_saved', eventId } }), 1);

  const denied = await h.api().post('/v1/me/agenda').set(t1).send({ sessionId: workshop.id });
  assert.equal(denied.status, 403);
  assert.equal(denied.body.error.code, 'ACCESS_NOT_ELIGIBLE');
  assert.equal(denied.body.error.details.reason_code, 'PASS_NOT_ELIGIBLE');

  // an accepted meeting that overlaps the keynote shows up read-only and as a conflict
  const meeting = await models.Meeting.create({ eventId, requesterId: u1.id, recipientId: u2.id, status: 'accepted', startsAt: at(40.5), endsAt: at(41.5) });
  const agenda = await h.api().get(`/v1/me/agenda?eventId=${eventId}`).set(t1);
  assert.equal(agenda.status, 200);
  // the session cancelled earlier stays visible (as cancelled, without conflicts)
  assert.ok(agenda.body.data.items.some((i) => i.status === 'cancelled' && i.conflicts.length === 0));
  const items = agenda.body.data.items.filter((i) => i.status !== 'cancelled');
  assert.deepEqual(items.map((i) => i.type), ['session', 'meeting']);
  const [sItem, mItem] = items;
  assert.deepEqual(sItem.conflicts, [meeting.id]);
  assert.deepEqual(mItem.conflicts, [mainSession.id]);

  const second = await h.api().post('/v1/me/agenda').set(await login('u2@test.dev')).send({ sessionId: mainSession.id });
  assert.equal(second.body.data.conflicts.length, 1);
  assert.equal(second.body.data.conflicts[0].type, 'meeting');

  assert.equal((await h.api().delete(`/v1/me/agenda/${mainSession.id}`).set(t1)).status, 204);
  assert.equal((await h.api().delete(`/v1/me/agenda/${mainSession.id}`).set(t1)).status, 204);
  assert.equal((await h.api().get('/v1/me/agenda')).status, 401);
  await models.Meeting.destroy({ where: { id: meeting.id } });
});

test('My Agenda save honours zone entitlements — same verdict as GET /agenda', async () => {
  // visitor's only rule is on a zone: access comes from session → room → zone
  const lounge = await models.VenueZone.create({ eventId, venueId: venue.id, code: 'Z9', name: { en: 'Lounge', ar: 'الاستراحة' }, floor: 'Ground' });
  const diner = await models.Room.create({ eventId, venueId: venue.id, zoneId: lounge.id, name: { en: 'Diner', ar: 'المطعم' }, capacity: 200 });
  await models.EntitlementRule.create({ eventId, passTypeId: visitor.id, subjectType: 'zone', subjectId: lounge.id, access: 'included' });
  const lunch = await makeSession({ title: { en: 'Networking lunch', ar: 'غداء التواصل' }, startsAt: at(70), endsAt: at(71), roomId: diner.id });
  await publishSession(lunch.id);

  const guest = await h.attendeeLogin('visitor@test.dev');
  await ticketFor(guest.user, visitor);
  const tv = guest.auth;

  const listed = (await h.api().get(pub('/agenda')).set(tv)).body.data.find((s) => s.id === lunch.id);
  assert.equal(listed.access.status, 'included');
  const saved = await h.api().post('/v1/me/agenda').set(tv).send({ sessionId: lunch.id });
  assert.equal(saved.status, 201, JSON.stringify(saved.body));
});

test('UAT-05: two attendees race for the last seat — exactly one is confirmed; cancel promotes the waitlist', async () => {
  const t2 = await login('u2@test.dev');
  const t3 = await login('u3@test.dev');
  const [r2, r3] = await Promise.all([
    h.api().post(pub(`/sessions/${workshop.id}/book`)).set(t2),
    h.api().post(pub(`/sessions/${workshop.id}/book`)).set(t3),
  ]);
  assert.deepEqual([r2.status, r3.status], [201, 201]);
  const statuses = [r2.body.data.status, r3.body.data.status].sort();
  assert.deepEqual(statuses, ['confirmed', 'waitlisted']);
  const waiting = [r2, r3].find((r) => r.body.data.status === 'waitlisted');
  assert.equal(waiting.body.data.waitlistPosition, 1);
  assert.equal((await models.Session.findByPk(workshop.id)).bookedCount, 1);
  assert.equal(await models.SessionBooking.count({ where: { sessionId: workshop.id, status: 'confirmed' } }), 1);

  // duplicate booking is idempotent
  const confirmedAuth = r2.body.data.status === 'confirmed' ? t2 : t3;
  const dupe = await h.api().post(pub(`/sessions/${workshop.id}/book`)).set(confirmedAuth);
  assert.equal(dupe.status, 200);
  assert.equal(dupe.body.data.status, 'confirmed');
  assert.equal((await models.Session.findByPk(workshop.id)).bookedCount, 1);

  // visible on My Agenda as a booking
  const mine = await h.api().get(`/v1/me/agenda?eventId=${eventId}`).set(confirmedAuth);
  assert.ok(mine.body.data.items.some((i) => i.type === 'booking' && i.bookingStatus === 'confirmed'));

  const cancel = await h.api().delete(pub(`/sessions/${workshop.id}/book`)).set(confirmedAuth);
  assert.equal(cancel.status, 200);
  assert.equal(cancel.body.data.status, 'cancelled');
  const promoted = await models.SessionBooking.findOne({ where: { sessionId: workshop.id, status: 'confirmed' } });
  assert.ok(promoted);
  assert.equal(promoted.waitlistPosition, null);
  assert.equal((await models.Session.findByPk(workshop.id)).bookedCount, 1);
  assert.equal((await h.api().delete(pub(`/sessions/${workshop.id}/book`)).set(confirmedAuth)).status, 404);
});

test('booking: ineligible pass, first-come full, invite-only, capacity increase promotes', async () => {
  const t1 = await login('u1@test.dev');
  assert.equal((await h.api().post(pub(`/sessions/${workshop.id}/book`)).set(t1)).body.error.code, 'ACCESS_NOT_ELIGIBLE');
  assert.equal((await h.api().post(pub(`/sessions/${workshop.id}/book`))).status, 401);

  const fc = await makeSession({ title: { en: 'Small talk' }, startsAt: at(50), endsAt: at(51), accessGroup: 'main_stage', capacity: 1, bookingRule: 'first_come' });
  await publishSession(fc.id);
  assert.equal((await h.api().post(pub(`/sessions/${fc.id}/book`)).set(t1)).body.data.status, 'confirmed');
  const full = await h.api().post(pub(`/sessions/${fc.id}/book`)).set(await login('u2@test.dev'));
  assert.equal(full.status, 409);
  assert.equal(full.body.error.code, 'SESSION_FULL');

  const inv = await makeSession({ title: { en: 'Closed door' }, startsAt: at(52), endsAt: at(53), accessGroup: 'main_stage', bookingRule: 'invite_only' });
  await publishSession(inv.id);
  assert.equal((await h.api().post(pub(`/sessions/${inv.id}/book`)).set(t1)).body.error.code, 'INVITE_ONLY');

  // organizer raises workshop capacity -> the waitlist is promoted
  const t3 = await login('u3@test.dev');
  const waitingUser = await models.SessionBooking.findOne({ where: { sessionId: workshop.id, status: 'confirmed' } });
  const other3 = waitingUser.userId === u2.id ? t3 : await login('u2@test.dev');
  const joined = await h.api().post(pub(`/sessions/${workshop.id}/book`)).set(other3);
  assert.equal(joined.body.data.status, 'waitlisted');
  await h.api().patch(adm(`/sessions/${workshop.id}`)).set(owner.auth).send({ capacity: 2 });
  assert.equal(await models.SessionBooking.count({ where: { sessionId: workshop.id, status: 'confirmed' } }), 2);
  assert.equal((await models.Session.findByPk(workshop.id)).bookedCount, 2);

  // cancelling the session cancels bookings
  await h.api().post(adm(`/sessions/${workshop.id}/cancel`)).set(owner.auth).send({ reason: 'Room flooded' });
  assert.equal(await models.SessionBooking.count({ where: { sessionId: workshop.id, status: 'confirmed' } }), 0);
  const view = await h.api().get(pub(`/sessions/${workshop.id}`)).set(t3);
  assert.equal(view.body.data.status, 'cancelled');
  assert.equal(view.body.data.access.reason_code, 'SESSION_CANCELLED');
});

test('exhibitor user has no access to other admin content endpoints', async () => {
  assert.equal((await h.api().get(adm('/sessions')).set(exhibitorSession.auth)).status, 403);
});
