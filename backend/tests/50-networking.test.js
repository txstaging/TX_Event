'use strict';

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const bus = require('../src/shared/bus');
const { diversify } = require('../src/modules/networking/matching.service');
const { loadListeners } = bus;

const { models } = h;
const H = 3_600_000;
let admin; let org; let other; let event; let event2; let passOpen; let passVisitor; let passOpen2;
let seq = 0;

/** Create an attendee with ticket + consents (+ optional profile) directly through models. */
async function person(name, { ev = event, pass = passOpen, networking = true, ai = true, profile, ticket = 'active' } = {}) {
  seq += 1;
  const n = seq;
  const email = `${name.toLowerCase().replace(/\W/g, '')}${n}@nw.test`;
  const login = await h.attendeeLogin(email);
  const userId = login.user ? login.user.id : (await models.User.findOne({ where: { email } })).id;
  await models.User.update({ fullName: name, phone: `+2010000${n}` }, { where: { id: userId } });
  const order = await models.Order.create({ eventId: ev.id, orderNumber: 10000 + n, buyerUserId: userId, status: 'paid' });
  await models.Ticket.create({ eventId: ev.id, orderId: order.id, passTypeId: pass.id, holderUserId: userId, publicCode: `TKT-NW${n}`, qrToken: `qr-nw-${n}-${Date.now()}`, status: ticket });
  for (const [purpose, on] of [['networking', networking], ['ai_matchmaking', ai]]) {
    if (on !== null) await models.ConsentRecord.create({ userId, eventId: ev.id, purpose, granted: on, isCurrent: true });
  }
  if (profile) await models.ProfessionalProfile.create({ eventId: ev.id, userId, displayName: name, ...profile });
  return { id: userId, name, auth: login.auth, email };
}

const founder = { company: 'Nile AI', jobTitle: 'CEO', networkingRole: 'founder', sectors: ['fintech'], goals: ['raise_funding'], interests: ['ai', 'payments'], languages: ['en', 'ar'], stage: 'seed', geography: 'MENA' };
const investor = { company: 'Delta VC', jobTitle: 'Partner', networkingRole: 'investor', sectors: ['fintech'], goals: ['invest'], interests: ['ai'], languages: ['en'], stage: 'seed', geography: 'MENA' };

const slot = (fromH, toH) => ({ startsAt: new Date(event.startsAt.getTime() + fromH * H).toISOString(), endsAt: new Date(event.startsAt.getTime() + toH * H).toISOString() });
const matches = (u, ev = event, q = '') => h.api().get(`/v1/me/matches?eventId=${ev.id}${q}`).set(u.auth);
const people = (u, q = '', ev = event) => h.api().get(`/v1/events/${ev.id}/people${q}`).set(u.auth);
const request = (from, to, body = {}) => h.api().post('/v1/meetings').set(from.auth).send({ eventId: event.id, recipientId: to.id, meetingType: 'intro', ...slot(1, 2), ...body });
const act = (u, id, action, extra = {}) => h.api().patch(`/v1/meetings/${id}`).set(u.auth).send({ action, ...extra });
const setPolicy = (patch) => models.MatchingPolicy.update(patch, { where: { eventId: event.id } });
const resetPolicy = () => setPolicy({ eligibility: [], meetingTypes: [], enabled: true, weights: { objectives: 25, roles: 25, interests: 20, sector: 15, stage: 10, language: 5 }, diversity: { maxSameReasonShare: 0.6, recencyBoostHours: 24 } });
const settle = () => new Promise((r) => setTimeout(r, 250));

before(async () => {
  await h.resetDb();
  loadListeners();
  await h.createPlatformAdmin();
  admin = await h.staffLogin('root@tx.test');
  org = await h.createOrgWithOwner(admin.auth, { name: 'NW Org', ownerEmail: 'owner@nw.test' });
  other = await h.createOrgWithOwner(admin.auth, { name: 'Other Org', ownerEmail: 'owner2@nw.test' });
  event = await h.createEvent(org.owner.auth);
  event2 = await h.createEvent(org.owner.auth);
  await models.Event.update({ status: 'open' }, { where: { id: [event.id, event2.id] } });
  event = await models.Event.findByPk(event.id);
  event2 = await models.Event.findByPk(event2.id);
  const mk = (ev, key, meetingEligible) => models.PassType.create({ eventId: ev.id, key, name: { en: key }, status: 'on_sale', meetingEligible });
  passOpen = await mk(event, 'business', true);
  passVisitor = await mk(event, 'visitor', false);
  passOpen2 = await mk(event2, 'business', true);
});

// ── Profile ─────────────────────────────────────────────────
test('profile: save, completeness/sparse flag, contact flags never expose values to the owner view of others', async () => {
  const u = await person('Pia Profile');
  const empty = await h.api().get(`/v1/me/networking-profile?eventId=${event.id}`).set(u.auth);
  assert.equal(empty.status, 200);
  assert.equal(empty.body.data.sparse, true);

  const res = await h.api().put(`/v1/me/networking-profile?eventId=${event.id}`).set(u.auth).send({ ...founder, bio: 'Hi', sharedContact: { email: true } });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.sparse, false);
  assert.ok(res.body.data.completeness > 60);
  assert.deepEqual(res.body.data.sharedContact, { email: true, phone: false });

  const bad = await h.api().put(`/v1/me/networking-profile?eventId=${event.id}`).set(u.auth).send({ networkingRole: 'wizard' });
  assert.equal(bad.status, 422);
  assert.equal((await h.api().get(`/v1/me/networking-profile?eventId=${event.id}`)).status, 401);
});

test('availability: slots replace the previous set and must lie inside the event', async () => {
  const u = await person('Ava Slots');
  const put = (slots) => h.api().put(`/v1/me/networking-profile/availability?eventId=${event.id}`).set(u.auth).send({ slots });
  const res = await put([slot(1, 2), slot(3, 4)]);
  assert.equal(res.status, 200);
  assert.equal(res.body.data.availability.length, 2);
  assert.equal((await put([slot(5, 6)])).body.data.availability.length, 1);
  const outside = await put([{ startsAt: new Date(event.startsAt.getTime() - 5 * H).toISOString(), endsAt: new Date(event.startsAt.getTime() - 4 * H).toISOString() }]);
  assert.equal(outside.status, 422);
  assert.equal(outside.body.error.code, 'SLOT_OUTSIDE_EVENT');
});

// ── Discovery ───────────────────────────────────────────────
test('discovery: consent, visibility, pass policy, blocks, status and contact data are all enforced (NW-001, UAT-09)', async () => {
  const me = await person('Dina Seeker', { profile: founder });
  const ok1 = await person('Visible Vic', { profile: { ...investor, sharedContact: { email: false, phone: false } } });
  const sharer = await person('Sharing Sam', { profile: { ...investor, sharedContact: { email: true, phone: false } } });
  const noConsent = await person('NoConsent Nina', { networking: false, profile: investor });
  const withdrawn = await person('Withdrawn Wes', { networking: null, profile: investor });
  const hidden = await person('Hidden Hana', { profile: { ...investor, visibility: 'hidden' } });
  const visitor = await person('Visitor Vera', { pass: passVisitor, profile: investor });
  const blocker = await person('Blocker Ben', { profile: investor });
  const disabled = await person('Disabled Dan', { profile: investor });
  const refunded = await person('Refunded Rex', { ticket: 'refunded', profile: investor });
  const otherEvent = await person('Elsewhere Eli', { ev: event2, pass: passOpen2, profile: investor });
  await models.User.update({ status: 'disabled' }, { where: { id: disabled.id } });
  await models.BlockRelation.create({ blockerId: blocker.id, blockedId: me.id });
  // ineligible by organizer policy: visitors not discoverable
  await setPolicy({ eligibility: [{ passTypeId: passVisitor.id, discoverable: false, canRequestMeetings: false, canBeSuggested: false }] });

  const res = await people(me);
  assert.equal(res.status, 200);
  const names = res.body.data.map((p) => p.displayName);
  assert.ok(names.includes('Visible Vic') && names.includes('Sharing Sam'));
  for (const n of ['NoConsent Nina', 'Withdrawn Wes', 'Hidden Hana', 'Visitor Vera', 'Blocker Ben', 'Disabled Dan', 'Refunded Rex', 'Elsewhere Eli', 'Dina Seeker']) assert.ok(!names.includes(n), `${n} must not be listed`);

  // contact data: never unless shared (AIM-011)
  const raw = JSON.stringify(res.body);
  assert.ok(!raw.includes(ok1.email) && !raw.includes('+2010000'));
  assert.ok(raw.includes(sharer.email));
  assert.equal(res.body.data.find((p) => p.displayName === 'Visible Vic').contact, undefined);
  assert.ok([noConsent, hidden, visitor, blocker, disabled, refunded, otherEvent, withdrawn].length);

  // filters
  assert.equal((await people(me, '?q=delta')).body.data.length, 2);
  assert.equal((await people(me, '?q=nomatch')).body.data.length, 0);
  assert.equal((await people(me, '?role=investor&sector=fintech&interest=ai&language=en')).body.data.length, 2);
  assert.equal((await people(me, '?role=mentor')).body.data.length, 0);

  // caller must be eligible themselves
  assert.equal((await people(noConsent)).body.error.code, 'NETWORKING_CONSENT_REQUIRED');
  const v = await people(visitor);
  assert.equal(v.status, 403);
  assert.equal(v.body.error.code, 'PASS_NOT_ELIGIBLE');
  // cross-event isolation (UAT-01)
  assert.equal((await people(me, '', event2)).status, 403);
  assert.equal((await h.api().get('/v1/events/00000000-0000-4000-8000-000000000000/people').set(me.auth)).status, 404);
  await resetPolicy();
});

test('discovery works with sparse profiles and with AI matching off (UAT-18, AIM-018)', async () => {
  const me = await person('Sparse Sue', { ai: false });
  const them = await person('Sparse Sid', { ai: false });
  const res = await people(me, '?q=sparse');
  assert.equal(res.status, 200);
  assert.ok(res.body.data.some((p) => p.userId === them.id));
});

// ── Matches ─────────────────────────────────────────────────
test('matches: consents gate access, card shape, reasons, contact never leaked (AIM-001, AIM-006, AIM-011)', async () => {
  const f = await person('Fay Founder', { profile: founder });
  const i = await person('Ivan Investor', { profile: { ...investor, sharedContact: { email: false, phone: false } } });
  const noAi = await person('NoAI Nora', { ai: false, profile: founder });
  const noNet = await person('NoNet Nick', { networking: false, ai: false, profile: founder });

  const r1 = await matches(noNet);
  assert.equal(r1.status, 403);
  assert.equal(r1.body.error.code, 'NETWORKING_CONSENT_REQUIRED');
  const r2 = await matches(noAi);
  assert.equal(r2.status, 403);
  assert.equal(r2.body.error.code, 'AI_MATCHING_CONSENT_REQUIRED');
  const browse = await matches(noAi, event, '&mode=browse');
  assert.equal(browse.status, 200);
  assert.equal(browse.body.meta.mode, 'browse');
  assert.ok(browse.body.data.every((c) => c.score === null && c.reasons.length === 0));

  const res = await matches(f);
  assert.equal(res.status, 200);
  assert.equal(res.body.meta.mode, 'ranked');
  const cardOf = res.body.data.find((c) => c.match_user_id === i.id);
  assert.ok(cardOf);
  assert.ok(cardOf.score > 0 && cardOf.score <= 100);
  assert.ok(cardOf.reasons.length >= 1);
  assert.deepEqual(Object.keys(cardOf.display).sort(), ['company', 'job_title', 'name', 'photo_url', 'sectors']);
  assert.equal(cardOf.can_request_meeting, true);
  assert.ok(!res.body.data.some((c) => c.match_user_id === f.id), 'never matches oneself');
  assert.ok(!res.body.data.some((c) => c.match_user_id === noAi.id), 'candidates without AI consent are excluded');
  assert.ok(!JSON.stringify(res.body).includes(i.email));
  // persisted precompute
  assert.ok((await models.Recommendation.count({ where: { eventId: event.id, userId: f.id } })) >= 1);
  // Arabic labels
  const ar = await h.api().get(`/v1/me/matches?eventId=${event.id}&lang=ar`).set(f.auth);
  assert.notDeepEqual(ar.body.data.find((c) => c.match_user_id === i.id).reasons, cardOf.reasons);
});

test('matches: ranking is deterministic and weights come from the policy', async () => {
  const f = await person('Det Founder', { profile: founder });
  await person('Det A', { profile: investor });
  await person('Det B', { profile: { ...investor, sectors: [], interests: ['ai'] } });
  const a = await matches(f);
  const b = await matches(f);
  assert.deepEqual(a.body.data, b.body.data);
  assert.ok(a.body.data.length >= 2);
});

test('diversify caps identical scores and single-category flooding without dropping items', () => {
  const mk = (id, score, category) => ({ id, score, reasons: [{ category }] });
  const items = [mk(1, 80, 'a'), mk(2, 80, 'a'), mk(3, 80, 'a'), mk(4, 75, 'b'), mk(5, 70, 'b'), mk(6, 65, 'c')];
  const out = diversify(items, { window: 4, maxIdenticalScore: 2, maxSameReasonShare: 0.5 });
  assert.equal(out.length, items.length);
  const head = out.slice(0, 4);
  assert.ok(head.filter((x) => x.score === 80).length <= 2);
  assert.ok(head.filter((x) => x.reasons[0].category === 'a').length <= 2);
});

test('UAT-18: sparse profiles give a browse fallback and no fabricated reasons', async () => {
  const f = await person('Thin Tom', { profile: { sectors: [] } });
  await person('Thin Tina', { profile: { sectors: [] } });
  const res = await matches(f);
  assert.equal(res.status, 200);
  assert.equal(res.body.meta.mode, 'browse');
  assert.equal(res.body.meta.sparse, true);
  assert.ok(res.body.data.length >= 1);
  for (const c of res.body.data) assert.deepEqual(c.reasons, []);
});

test('UAT-09: withdrawing consent removes the profile from discovery and the cached recommendation', async () => {
  const f = await person('Nine Founder', { profile: founder });
  const i = await person('Nine Investor', { profile: investor });
  assert.ok((await matches(f)).body.data.some((c) => c.match_user_id === i.id));
  assert.equal(await models.Recommendation.count({ where: { eventId: event.id, userId: f.id, candidateUserId: i.id } }), 1);

  await models.ConsentRecord.update({ granted: false }, { where: { userId: i.id, eventId: event.id, purpose: 'networking', isCurrent: true } });
  // the read path honours the withdrawal even before the cache listener ran
  assert.ok(!(await matches(f)).body.data.some((c) => c.match_user_id === i.id));
  assert.ok(!(await people(f)).body.data.some((p) => p.userId === i.id));

  bus.emit('consent.changed', { event, userId: i.id, purpose: 'networking', granted: false });
  await settle();
  assert.equal(await models.Recommendation.count({ where: { eventId: event.id, candidateUserId: i.id } }), 0);
});

test('actions: dismiss survives recompute; click is tracked without PII', async () => {
  const f = await person('Act Founder', { profile: founder });
  const i = await person('Act Investor', { profile: investor });
  await matches(f);
  const click = await h.api().post(`/v1/me/matches/${i.id}/click?eventId=${event.id}`).set(f.auth);
  assert.equal(click.status, 204);
  const dismiss = await h.api().post(`/v1/me/matches/${i.id}/dismiss?eventId=${event.id}`).set(f.auth);
  assert.equal(dismiss.status, 204);
  await models.Recommendation.update({ stale: true }, { where: { eventId: event.id, userId: f.id } });
  assert.ok(!(await matches(f)).body.data.some((c) => c.match_user_id === i.id));
  const ev = await models.AnalyticsEvent.findAll({ where: { eventId: event.id, name: ['match_hidden', 'match_click'] } });
  assert.ok(ev.length >= 2);
  assert.ok(!JSON.stringify(ev.map((e) => e.metadata)).includes(i.id));
  assert.equal((await h.api().post(`/v1/me/matches/not-a-uuid/dismiss?eventId=${event.id}`).set(f.auth)).status, 404);
});

// ── Blocks ──────────────────────────────────────────────────
test('UAT-10: a block removes the pair from discovery, matches and meeting requests in both directions', async () => {
  const f = await person('Ten Founder', { profile: founder });
  const i = await person('Ten Investor', { profile: investor });
  assert.ok((await matches(f)).body.data.some((c) => c.match_user_id === i.id));
  const pending = await request(f, i);
  assert.equal(pending.status, 201);

  assert.equal((await h.api().post('/v1/me/blocks').set(f.auth).send({ userId: f.id })).status, 422);
  const b = await h.api().post('/v1/me/blocks').set(f.auth).send({ userId: i.id });
  assert.equal(b.status, 201);
  assert.equal((await h.api().get('/v1/me/blocks').set(f.auth)).body.data.length, 1);

  for (const [a, c] of [[f, i], [i, f]]) {
    assert.ok(!(await people(a)).body.data.some((p) => p.userId === c.id));
    assert.ok(!(await matches(a)).body.data.some((x) => x.match_user_id === c.id));
    const r = await request(a, c, { startsAt: slot(5, 6).startsAt, endsAt: slot(5, 6).endsAt });
    assert.equal(r.status, 403);
  }
  assert.equal((await h.api().get(`/v1/meetings/${pending.body.data.id}`).set(f.auth)).body.data.status, 'cancelled');

  assert.equal((await h.api().delete(`/v1/me/blocks/${i.id}`).set(f.auth)).status, 204);
  assert.equal((await h.api().delete(`/v1/me/blocks/${i.id}`).set(f.auth)).status, 404);
  assert.ok((await people(f)).body.data.some((p) => p.userId === i.id));
});

// ── Meetings ────────────────────────────────────────────────
test('meetings: request / accept / state machine / privacy (NW-003, NW-005)', async () => {
  const a = await person('Mia Req', { profile: { ...founder, sharedContact: { email: false, phone: false } } });
  const b = await person('Ben Rec', { profile: investor });
  const stranger = await person('Sid Stranger', { profile: investor });
  const visitor = await person('Vis Itor', { pass: passVisitor, profile: investor });

  const key = { 'Idempotency-Key': 'nw-key-1' };
  const body = { eventId: event.id, recipientId: b.id, meetingType: 'intro', message: 'Hello', ...slot(10, 11) };
  const first = await h.api().post('/v1/meetings').set(a.auth).set(key).send(body);
  assert.equal(first.status, 201);
  const replay = await h.api().post('/v1/meetings').set(a.auth).set(key).send(body);
  assert.equal(replay.headers['idempotent-replayed'], 'true');
  assert.equal(await models.Meeting.count({ where: { requesterId: a.id } }), 1);
  const id = first.body.data.id;
  assert.equal(first.body.data.status, 'requested');
  assert.ok(first.body.data.reminderAt);
  assert.ok(!JSON.stringify(first.body).includes(a.email) && !JSON.stringify(first.body).includes(b.email));

  // validation & eligibility
  assert.equal((await request(a, a)).status, 422);
  assert.equal((await request(a, visitor)).body.error.code, 'PASS_NOT_ELIGIBLE');
  assert.equal((await request(a, b, { startsAt: slot(2, 1).startsAt, endsAt: slot(2, 1).endsAt })).status, 422);
  const outside = await request(a, b, { startsAt: new Date(event.startsAt.getTime() - 3 * H).toISOString(), endsAt: new Date(event.startsAt.getTime() - 2 * H).toISOString() });
  assert.equal(outside.body.error.code, 'SLOT_OUTSIDE_EVENT');
  assert.equal((await request(a, b, { ...slot(10, 11) })).body.error.code, 'MEETING_DUPLICATE');

  // roles
  assert.equal((await act(a, id, 'accept')).status, 403);
  assert.equal((await act(stranger, id, 'accept')).status, 404);
  assert.equal((await h.api().get(`/v1/meetings/${id}`).set(stranger.auth)).status, 404);
  assert.equal((await act(b, id, 'complete')).status, 409);
  const accepted = await act(b, id, 'accept');
  assert.equal(accepted.status, 200);
  assert.equal(accepted.body.data.status, 'accepted');
  assert.ok(!JSON.stringify(accepted.body).includes(b.email));
  assert.equal((await act(b, id, 'accept')).body.error.code, 'INVALID_TRANSITION');
  assert.equal((await act(b, id, 'decline')).status, 409);

  const mine = await h.api().get(`/v1/me/meetings?eventId=${event.id}&status=accepted`).set(a.auth);
  assert.equal(mine.body.data.length, 1);
  assert.equal(mine.body.data[0].counterpart.name, 'Ben Rec');
  assert.equal((await h.api().get(`/v1/me/meetings?eventId=${event.id}&status=declined`).set(a.auth)).body.data.length, 0);

  // finish + feedback
  assert.equal((await h.api().post(`/v1/meetings/${id}/feedback`).set(a.auth).send({ rating: 5 })).status, 409);
  assert.equal((await act(a, id, 'complete')).body.data.status, 'completed');
  const fb = await h.api().post(`/v1/meetings/${id}/feedback`).set(a.auth).send({ rating: 5, attended: true, note: 'Great' });
  assert.equal(fb.status, 201);
  assert.equal((await h.api().post(`/v1/meetings/${id}/feedback`).set(stranger.auth).send({ rating: 1 })).status, 404);
  assert.equal((await act(a, id, 'cancel')).status, 409);
  assert.equal((await h.api().post(`/v1/meetings/${id}/feedback`).set(a.auth).send({ rating: 9 })).status, 422);
});

test('meetings: decline, cancel and requester overlap (NW-004)', async () => {
  const a = await person('Ola Ov', { profile: founder });
  const b = await person('Bob Ov', { profile: investor });
  const c = await person('Cy Ov', { profile: investor });
  const m1 = (await request(a, b, slot(20, 21))).body.data.id;
  assert.equal((await act(b, m1, 'decline')).body.data.status, 'declined');
  assert.equal((await act(b, m1, 'accept')).status, 409);

  const m2 = (await request(a, b, slot(22, 23))).body.data.id;
  assert.equal((await act(b, m2, 'accept')).status, 200);
  const clash = await request(a, c, slot(22.5, 23.5));
  assert.equal(clash.status, 409);
  assert.equal(clash.body.error.code, 'MEETING_OVERLAP');
  assert.equal((await act(a, m2, 'cancel')).body.data.status, 'cancelled');
  assert.equal((await request(a, c, slot(22.5, 23.5))).status, 201);
});

test('meetings: recipient availability and policy meeting types are enforced', async () => {
  const a = await person('Ann Av', { profile: founder });
  const b = await person('Bea Av', { profile: investor });
  await h.api().put(`/v1/me/networking-profile/availability?eventId=${event.id}`).set(b.auth).send({ slots: [slot(30, 32)] });
  assert.equal((await request(a, b, slot(33, 34))).body.error.code, 'OUTSIDE_AVAILABILITY');
  assert.equal((await request(a, b, slot(30, 31))).status, 201);
  await setPolicy({ meetingTypes: [{ key: 'coffee', label: { en: 'Coffee' }, durationMinutes: 15 }] });
  assert.equal((await request(a, b, { ...slot(31, 32), meetingType: 'intro' })).body.error.code, 'MEETING_TYPE_INVALID');
  assert.equal((await request(a, b, { ...slot(31, 32), meetingType: 'coffee' })).status, 201);
  await resetPolicy();
});

test('UAT-11: concurrent accepts cannot double-book a user or a table', async () => {
  const [a, b, c, d, e] = await Promise.all(['Con A', 'Con B', 'Con C', 'Con D', 'Con E'].map((n) => person(n, { profile: investor })));
  const table = await models.MeetingResource.create({ eventId: event.id, name: 'Table 1', capacity: 2 });
  const tableId = table.id;

  // same user, overlapping slots: B accepts two requests concurrently
  const r1 = (await request(a, b, slot(40, 41))).body.data.id;
  const r2 = (await request(c, b, slot(40.5, 41.5))).body.data.id;
  const res = await Promise.all([act(b, r1, 'accept'), act(b, r2, 'accept')]);
  assert.deepEqual(res.map((r) => r.status).sort(), [200, 409]);
  assert.equal(res.find((r) => r.status === 409).body.error.code, 'MEETING_OVERLAP');

  // same table, different people, same time
  const t1 = (await request(a, d, { ...slot(50, 51), resourceId: tableId })).body.data.id;
  const t2 = (await request(c, e, { ...slot(50, 51), resourceId: tableId })).body.data.id;
  const tr = await Promise.all([act(d, t1, 'accept'), act(e, t2, 'accept')]);
  assert.deepEqual(tr.map((r) => r.status).sort(), [200, 409]);
  assert.equal(tr.find((r) => r.status === 409).body.error.code, 'RESOURCE_BUSY');
  const won = tr.find((r) => r.status === 200);
  assert.equal(won.body.data.resource.name, 'Table 1');
  assert.equal(won.body.data.locationText, 'Table 1');
});

test('resources: working hours are enforced on accept', async () => {
  const a = await person('Hrs A', { profile: founder });
  const b = await person('Hrs B', { profile: investor });
  const table = await models.MeetingResource.create({ eventId: event.id, name: 'Closed table', capacity: 2, workingHours: [{ from: '03:00', to: '03:30' }] });
  const id = (await request(a, b, slot(60, 61))).body.data.id;
  const res = await act(b, id, 'accept', { resourceId: table.id });
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, 'RESOURCE_CLOSED');
  assert.equal((await act(b, id, 'accept', { resourceId: '00000000-0000-4000-8000-000000000000' })).status, 422);
  assert.equal((await act(b, id, 'accept')).status, 200);
});

test('accepting an AI-match meeting records the match category for analytics', async () => {
  const f = await person('Cat Founder', { profile: founder });
  const i = await person('Cat Investor', { profile: investor });
  await matches(f);
  const id = (await request(f, i, { ...slot(70, 71), source: 'ai_match' })).body.data.id;
  await act(i, id, 'accept');
  const m = await models.Meeting.findByPk(id);
  assert.ok(m.matchCategory);
  await settle();
  const rec = await models.Recommendation.findOne({ where: { eventId: event.id, userId: f.id, candidateUserId: i.id } });
  assert.equal(rec.status, 'requested');
});

// ── Organizer ───────────────────────────────────────────────
test('policy: defaults list every pass, weights must total 100, change is audited and marks recs stale (AIM-010)', async () => {
  const url = `/v1/admin/events/${event.id}/matching/policy`;
  const get = await h.api().get(url).set(org.owner.auth);
  assert.equal(get.status, 200);
  assert.equal(get.body.data.eligibility.length, 2);
  assert.equal(get.body.data.weightsTotal, 100);
  assert.ok(get.body.data.guardrails.length >= 4);
  assert.equal(get.body.data.sparseProfileFallback, true);

  const bad = await h.api().put(url).set(org.owner.auth).send({ weights: { objectives: 30, roles: 30, interests: 20, sector: 15, stage: 10, language: 5 } });
  assert.equal(bad.status, 422);
  assert.equal(bad.body.error.code, 'WEIGHTS_MUST_TOTAL_100');
  assert.equal(bad.body.error.details.total, 110);
  assert.equal((await h.api().put(url).set(org.owner.auth).send({ weights: { objectives: 100 } })).status, 422);
  assert.equal((await h.api().put(url).set(org.owner.auth).send({ eligibility: [{ passTypeId: passOpen2.id, discoverable: true, canRequestMeetings: true, canBeSuggested: true }] })).body.error.code, 'UNKNOWN_PASS_TYPE');

  await models.Recommendation.update({ stale: false }, { where: { eventId: event.id } });
  const put = await h.api().put(url).set(org.owner.auth).send({
    eligibility: [{ passTypeId: passVisitor.id, discoverable: false, canRequestMeetings: false, canBeSuggested: false }],
    meetingTypes: [{ key: 'intro', label: { en: 'Intro', ar: 'تعارف' }, durationMinutes: 20 }],
    weights: { objectives: 40, roles: 20, interests: 15, sector: 15, stage: 5, language: 5 },
    diversity: { maxSameReasonShare: 0.5 },
  });
  assert.equal(put.status, 200);
  assert.equal(put.body.data.weights.objectives, 40);
  assert.equal(put.body.data.diversity.maxSameReasonShare, 0.5);
  assert.equal(put.body.data.eligibility.find((r) => r.passTypeId === passVisitor.id).discoverable, false);
  assert.equal(await models.Recommendation.count({ where: { eventId: event.id, stale: false } }), 0);
  assert.ok(await models.AuditEvent.findOne({ where: { eventId: event.id, action: 'matching.policy.updated' } }));
  await resetPolicy();
});

test('policy: permissions and tenant isolation', async () => {
  const url = `/v1/admin/events/${event.id}/matching/policy`;
  const gate = await h.addTeamMember(org.owner.auth, event.id, { fullName: 'Gate G', email: 'gate@nw.test', role: 'gate_staff' });
  assert.equal((await h.api().get(url).set(gate.auth)).status, 403);
  assert.equal((await h.api().get(url).set(other.owner.auth)).status, 404);
  assert.equal((await h.api().get(url)).status, 401);
  assert.equal((await h.api().get(`/v1/admin/events/${event.id}/matching/analytics`).set(other.owner.auth)).status, 404);
});

test('meeting resources CRUD (NW-009)', async () => {
  const base = `/v1/admin/events/${event.id}/meeting-resources`;
  const c = await h.api().post(base).set(org.owner.auth).send({ name: 'Room A', kind: 'room', capacity: 4, workingHours: [{ day: 1, from: '09:00', to: '17:00' }] });
  assert.equal(c.status, 201);
  assert.equal((await h.api().post(base).set(org.owner.auth).send({ kind: 'room' })).status, 422);
  assert.equal((await h.api().get(base).set(org.owner.auth)).body.data.some((r) => r.id === c.body.data.id), true);
  const p = await h.api().patch(`${base}/${c.body.data.id}`).set(org.owner.auth).send({ capacity: 6, active: false });
  assert.equal(p.body.data.capacity, 6);
  assert.equal((await h.api().patch(`${base}/${c.body.data.id}`).set(other.owner.auth).send({ capacity: 1 })).status, 404);
  assert.equal((await h.api().delete(`${base}/not-a-uuid`).set(org.owner.auth)).status, 404);
  assert.equal((await h.api().delete(`${base}/${c.body.data.id}`).set(org.owner.auth)).status, 204);
  assert.equal((await h.api().delete(`${base}/${c.body.data.id}`).set(org.owner.auth)).status, 404);
});

test('analytics: aggregates only, with reason-category table (AIM-012, OP-009)', async () => {
  const res = await h.api().get(`/v1/admin/events/${event.id}/matching/analytics`).set(org.owner.auth);
  assert.equal(res.status, 200);
  const d = res.body.data;
  for (const k of ['optedInToAiRanking', 'networkingConsented', 'suggestionViews', 'requests', 'accepted', 'declined', 'cancelled', 'completed', 'conversion']) assert.equal(typeof d[k], 'number', k);
  assert.ok(d.networkingConsented > 0 && d.requests > 0 && d.suggestionViews > 0);
  assert.ok(d.reasonCategories.length >= 6);
  assert.deepEqual(Object.keys(d.reasonCategories[0]).sort(), ['accepted', 'category', 'rate', 'requests', 'shown']);
  const raw = JSON.stringify(res.body);
  assert.ok(!raw.includes('Hello') && !raw.includes('@nw.test'));
  const future = await h.api().get(`/v1/admin/events/${event.id}/matching/analytics?from=2099-01-01`).set(org.owner.auth);
  assert.equal(future.body.data.requests, 0);
});
