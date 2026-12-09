'use strict';

/**
 * Mobile v3 · section 11 «Volunteering» — M-05 card, M-17a details, M-17b form, M-17c status, M-17d pass, M-17e not accepted,
 * plus the organizer side (/admin/events/:eventId/volunteer-*).
 */
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { Op } = require('sequelize');
const h = require('./helpers');
const { clearCaches } = require('../src/shared/middleware/auth');
const bus = require('../src/shared/bus');
const opportunitiesService = require('../src/modules/volunteering/opportunities.service');
const passService = require('../src/modules/volunteering/pass.service');

const { api, models } = h;

let admin; let orgA; let orgB; let eventA; let eventB;
let manager; let finance; let gate;
let sara; let omar; let lina; let nour;
let main; // the open opportunity most tests use
let reception; let halls; let photo;
const seen = { decided: [], accepted: [], cancelled: [], applied: [] };

const adm = (eventId, path = '') => `/v1/admin/events/${eventId}${path}`;
const opps = (eventId, path = '') => adm(eventId, `/volunteer-opportunities${path}`);
const apps = (eventId, path = '') => adm(eventId, `/volunteer-applications${path}`);
const settle = () => new Promise((resolve) => { setTimeout(resolve, 120); });

async function until(check, ms = 4000) {
  const end = Date.now() + ms;
  for (;;) {
    if (await check()) return true;
    if (Date.now() > end) return false;
    await new Promise((resolve) => { setTimeout(resolve, 50); });
  }
}

const body = (overrides = {}) => ({
  title: { ar: 'تطوّع في تنظيم «ملتقى العطاء 2026»', en: 'Volunteer at Giving Forum 2026' },
  description: { ar: 'تبحث المؤسسة عن متطوعين للمساعدة في استقبال الضيوف وتنظيم القاعات يوم الفعالية.', en: 'Help us welcome guests.' },
  shiftStartsAt: h.inHours(24 * 30),
  shiftEndsAt: h.inHours(24 * 30 + 8),
  applicationDeadline: h.inHours(24 * 20),
  venueName: { ar: 'مركز القاهرة الدولي للمؤتمرات', en: 'CICC' },
  perks: [{ ar: 'شهادة تطوع', en: 'Certificate' }, { ar: 'دخول مجاني للفعالية', en: 'Free entry' }, { ar: 'وجبة', en: 'Meal' }],
  respondWithinDays: 3,
  gate: { ar: 'B · المتطوعون', en: 'B · Volunteers' },
  reportAt: h.inHours(24 * 30 - 0.5),
  roles: [
    { name: { ar: 'الاستقبال والتسجيل', en: 'Reception' }, capacity: 2 },
    { name: { ar: 'تنظيم القاعات', en: 'Halls' }, capacity: 3 },
    { name: { ar: 'التصوير', en: 'Photography' }, capacity: 1 },
  ],
  ...overrides,
});

async function createOpportunity(auth, eventId, overrides = {}, { open = true } = {}) {
  const res = await api().post(opps(eventId)).set(auth).send(body(overrides));
  assert.equal(res.status, 201, JSON.stringify(res.body));
  if (!open) return res.body.data;
  const opened = await api().post(opps(eventId, `/${res.body.data.id}/open`)).set(auth);
  assert.equal(opened.status, 200, JSON.stringify(opened.body));
  return opened.body.data;
}

const applyTo = (user, opportunityId, roleId, extra = {}) =>
  api().post(`/v1/volunteer-opportunities/${opportunityId}/applications`).set(user.auth).send({ phone: '+20 100 123 4567', roleId, motivation: 'أحب العمل مع الناس.', consent: true, ...extra });

async function applied(user, opportunityId, roleId) {
  const res = await applyTo(user, opportunityId, roleId);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data;
}

const publicCard = async (id, auth) => {
  const req = api().get(`/v1/volunteer-opportunities/${id}?lang=ar`);
  const res = await (auth ? req.set(auth) : req);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.data;
};

before(async () => {
  await h.resetDb();
  await h.createPlatformAdmin();
  admin = await h.staffLogin('root@tx.test');
  orgA = await h.createOrgWithOwner(admin.auth, { name: 'Nile Development Foundation', ownerEmail: 'owner.a@vol.test', ownerName: 'Owner A' });
  orgB = await h.createOrgWithOwner(admin.auth, { name: 'Org B', ownerEmail: 'owner.b@vol.test', ownerName: 'Owner B' });
  await models.Organization.update({ nameAr: 'مؤسسة النيل للتنمية', verified: true, logoUrl: 'https://cdn.test/nile.png' }, { where: { id: orgA.organization.id } });
  eventA = await h.createEvent(orgA.owner.auth, { name: { en: 'Giving Forum 2026', ar: 'ملتقى العطاء 2026' }, city: 'Cairo' });
  eventB = await h.createEvent(orgB.owner.auth, { name: { en: 'Other Event', ar: 'فعالية أخرى' }, city: 'Alexandria' });
  await models.Event.update({ status: 'open' }, { where: { id: [eventA.id, eventB.id] } });

  manager = await h.addTeamMember(orgA.owner.auth, eventA.id, { fullName: 'Mona Manager', email: 'manager@vol.test', role: 'event_manager' });
  finance = await h.addTeamMember(orgA.owner.auth, eventA.id, { fullName: 'Fady Finance', email: 'finance@vol.test', role: 'finance' });
  gate = await h.addTeamMember(orgA.owner.auth, eventA.id, { fullName: 'Gamal Gate', email: 'gate@vol.test', role: 'gate_staff' });

  sara = await h.attendeeLogin('sara@nileventures.com');
  omar = await h.attendeeLogin('omar@vol.test');
  lina = await h.attendeeLogin('lina@vol.test');
  nour = await h.attendeeLogin('nour@vol.test');
  await models.User.update({ fullName: 'سارة أحمد' }, { where: { email: 'sara@nileventures.com' } });
  clearCaches();

  for (const name of Object.keys(seen)) bus.on(`volunteer.${name}`, (p) => seen[name].push(p));
});

test('admin: an event manager creates a draft opportunity with roles, then opens it', async () => {
  const draft = await createOpportunity(manager.auth, eventA.id, {}, { open: false });
  assert.equal(draft.status, 'draft');
  assert.equal(draft.organizationId, orgA.organization.id);
  assert.equal(draft.roles.length, 3);
  assert.equal(draft.spotsTotal, 6);
  assert.equal(draft.spotsRemaining, 6);
  assert.deepEqual(draft.title, body().title, 'admin gets the raw bilingual object');

  // a draft does not exist for attendees
  assert.equal((await api().get(`/v1/volunteer-opportunities/${draft.id}`)).status, 404);
  const hidden = await api().get('/v1/volunteer-opportunities');
  assert.equal(hidden.body.data.length, 0);

  const opened = await api().post(opps(eventA.id, `/${draft.id}/open`)).set(manager.auth);
  assert.equal(opened.status, 200);
  assert.equal(opened.body.data.status, 'open');
  const again = await api().post(opps(eventA.id, `/${draft.id}/open`)).set(manager.auth);
  assert.equal(again.status, 409);
  assert.equal(again.body.error.code, 'INVALID_OPPORTUNITY_TRANSITION');

  main = opened.body.data;
  [reception, halls, photo] = main.roles;

  const bad = await api().post(opps(eventA.id)).set(manager.auth).send(body({ applicationDeadline: h.inHours(24 * 31) }));
  assert.equal(bad.status, 422);
  assert.equal(bad.body.error.code, 'INVALID_SCHEDULE');
  const noRoles = await api().post(opps(eventA.id)).set(manager.auth).send(body({ roles: [] }));
  assert.equal(noRoles.status, 422);
});

test('M-17a: details show organizer, shift, venue, remaining spots per role, perks and deadline', async () => {
  const card = await publicCard(main.id);
  assert.equal(card.title, 'تطوّع في تنظيم «ملتقى العطاء 2026»');
  assert.equal(card.eventName, 'ملتقى العطاء 2026');
  assert.deepEqual(card.organizer, { id: orgA.organization.id, name: 'مؤسسة النيل للتنمية', logoUrl: 'https://cdn.test/nile.png', verified: true });
  assert.equal(card.venueName, 'مركز القاهرة الدولي للمؤتمرات');
  assert.equal(card.city, 'Cairo', 'falls back to the event city');
  assert.equal(card.timezone, 'Africa/Cairo');
  assert.ok(card.startsAt && card.endsAt && card.applicationDeadline);
  assert.equal(card.spotsTotal, 6);
  assert.equal(card.spotsRemaining, 6);
  assert.deepEqual(card.roles.map((r) => [r.name, r.capacity, r.remaining]), [['الاستقبال والتسجيل', 2, 2], ['تنظيم القاعات', 3, 3], ['التصوير', 1, 1]]);
  assert.deepEqual(card.perks, ['شهادة تطوع', 'دخول مجاني للفعالية', 'وجبة']);
  assert.equal(card.respondWithinDays, 3);
  assert.equal(card.status, 'open');
  assert.equal(card.canApply, true);
  assert.equal(card.myApplication, null);

  const en = await api().get(`/v1/volunteer-opportunities/${main.id}?lang=en`);
  assert.equal(en.body.data.title, 'Volunteer at Giving Forum 2026');
  assert.equal(en.body.data.organizer.name, 'Nile Development Foundation');
  assert.equal((await api().get('/v1/volunteer-opportunities/not-a-uuid')).status, 404);
});

test('M-05: the public list only has open opportunities with a future deadline on visible events', async () => {
  const draft = await createOpportunity(manager.auth, eventA.id, { title: { en: 'Draft one' } }, { open: false });
  const closed = await createOpportunity(manager.auth, eventA.id, { title: { en: 'Closed one' } });
  assert.equal((await api().post(opps(eventA.id, `/${closed.id}/close`)).set(manager.auth)).body.data.status, 'closed');
  const late = await createOpportunity(manager.auth, eventA.id, { title: { en: 'Late one' } });
  await models.VolunteerOpportunity.update({ applicationDeadline: new Date(Date.now() - 60_000) }, { where: { id: late.id } });
  const other = await createOpportunity(orgB.owner.auth, eventB.id, { title: { en: 'Org B call' }, city: 'Giza' });
  const hiddenEvent = await h.createEvent(orgB.owner.auth, { name: { en: 'Draft event' } });
  const onDraftEvent = await createOpportunity(orgB.owner.auth, hiddenEvent.id, { title: { en: 'On a draft event' } });

  const all = await api().get('/v1/volunteer-opportunities');
  assert.equal(all.status, 200);
  assert.deepEqual(all.body.data.map((o) => o.id).sort(), [main.id, other.id].sort());
  assert.equal(all.body.meta.total, 2);
  for (const id of [draft.id, late.id, onDraftEvent.id]) assert.ok(!all.body.data.some((o) => o.id === id));

  const byOrg = await api().get(`/v1/volunteer-opportunities?organizerId=${orgA.organization.id}`);
  assert.deepEqual(byOrg.body.data.map((o) => o.id), [main.id]);
  const byEvent = await api().get(`/v1/volunteer-opportunities?eventId=${eventB.id}`);
  assert.deepEqual(byEvent.body.data.map((o) => o.id), [other.id]);
  assert.deepEqual((await api().get('/v1/volunteer-opportunities?city=cairo')).body.data.map((o) => o.id), [main.id], 'event city');
  assert.deepEqual((await api().get('/v1/volunteer-opportunities?city=Giza')).body.data.map((o) => o.id), [other.id], 'own city');
  assert.equal((await api().get('/v1/volunteer-opportunities?city=Alexandria')).body.data.length, 0, 'own city wins over the event city');
  assert.equal((await api().get('/v1/volunteer-opportunities?organizerId=nope')).status, 422);

  // a closed one can still be opened by id (people who applied need it); the others stay invisible
  assert.equal((await publicCard(closed.id)).canApply, false);
  assert.equal((await publicCard(late.id)).canApply, false);
  assert.equal((await api().get(`/v1/volunteer-opportunities/${draft.id}`)).status, 404);
  assert.equal((await api().get(`/v1/volunteer-opportunities/${onDraftEvent.id}`)).status, 404);

  // contract used by Home and the organizer profile
  const cards = await opportunitiesService.listOpen({ user: null, lang: 'ar', limit: 5, organizerId: orgA.organization.id });
  assert.deepEqual(cards.map((c) => c.id), [main.id]);
  const sameOverHttp = await api().get(`/v1/volunteer-opportunities?lang=ar&organizerId=${orgA.organization.id}`);
  assert.deepEqual(JSON.parse(JSON.stringify(cards)), sameOverHttp.body.data, 'same cards as GET /volunteer-opportunities');
  assert.equal((await opportunitiesService.listOpen({ user: null, lang: 'en', limit: 1 })).length, 1);
  assert.equal(await opportunitiesService.countOpenForOrganization(orgA.organization.id), 1);
  assert.equal(await opportunitiesService.countOpenForOrganization(orgB.organization.id), 1, 'the one on a draft event is not counted');

  // applying is refused on closed / past-deadline, and a draft does not exist
  const lateRole = late.roles[0].id;
  const r1 = await applyTo(nour, late.id, lateRole);
  assert.equal(r1.status, 409);
  assert.equal(r1.body.error.code, 'APPLICATIONS_CLOSED');
  const r2 = await applyTo(nour, closed.id, closed.roles[0].id);
  assert.equal(r2.body.error.code, 'APPLICATIONS_CLOSED');
  assert.equal((await applyTo(nour, draft.id, draft.roles[0].id)).status, 404);
  const reopen = await api().post(opps(eventA.id, `/${late.id}/close`)).set(manager.auth);
  assert.equal(reopen.status, 200);
  const stale = await api().post(opps(eventA.id, `/${late.id}/open`)).set(manager.auth);
  assert.equal(stale.status, 422);
  assert.equal(stale.body.error.code, 'DEADLINE_PASSED');
});

test('M-17b: applying needs a session, consent, a valid phone and a role of this opportunity; one application per person', async () => {
  const guest = await api().post(`/v1/volunteer-opportunities/${main.id}/applications`).send({ phone: '+201001234567', roleId: reception.id, consent: true });
  assert.equal(guest.status, 401);

  for (const consent of [false, undefined]) {
    const res = await applyTo(sara, main.id, reception.id, { consent });
    assert.equal(res.status, 422);
    assert.ok(res.body.error.details.some((d) => d.field === 'consent'));
  }
  assert.equal((await applyTo(sara, main.id, reception.id, { phone: 'call me' })).status, 422);
  assert.equal((await applyTo(sara, main.id, reception.id, { motivation: 'x'.repeat(501) })).status, 422);
  const wrongRole = await applyTo(sara, main.id, '7b0e1c66-58a5-4d7c-9a39-1f0f5f6f0001');
  assert.equal(wrongRole.status, 422);
  assert.equal(wrongRole.body.error.code, 'ROLE_NOT_FOUND');

  const res = await applyTo(sara, main.id, reception.id);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.equal(res.body.data.status, 'submitted');
  assert.equal(res.body.data.summary.email, 'sara@nileventures.com');
  assert.equal(res.body.data.summary.phone, '+20 100 123 4567');
  const row = await models.VolunteerApplication.findByPk(res.body.data.id);
  assert.equal(row.eventId, eventA.id);
  assert.equal(row.userId, sara.user.id);
  assert.ok(row.consentAt);

  const dup = await applyTo(sara, main.id, halls.id);
  assert.equal(dup.status, 409);
  assert.equal(dup.body.error.code, 'ALREADY_APPLIED');

  // an application does not take a spot; the card now carries myApplication for the signed-in user only
  const mine = await publicCard(main.id, sara.auth);
  assert.deepEqual(mine.myApplication, { id: res.body.data.id, status: 'submitted' });
  assert.equal(mine.canApply, false);
  assert.equal(mine.roles[0].remaining, 2);
  assert.equal((await publicCard(main.id, omar.auth)).myApplication, null);
  const list = await api().get(`/v1/volunteer-opportunities?eventId=${eventA.id}`).set(sara.auth);
  assert.deepEqual(list.body.data[0].myApplication, { id: res.body.data.id, status: 'submitted' });
  await settle();
  assert.equal(seen.applied.length, 1);
});

test('M-17c: status screen — timeline, summary, cancel allowed; only the applicant can read it', async () => {
  const list = await api().get('/v1/me/volunteer-applications?lang=ar').set(sara.auth);
  assert.equal(list.status, 200);
  assert.equal(list.body.meta.total, 1);
  const card = list.body.data[0];
  assert.equal(card.kind, 'volunteer');
  assert.equal(card.eventName, 'ملتقى العطاء 2026');
  assert.equal(card.roleName, 'الاستقبال والتسجيل');
  assert.equal(card.status, 'submitted');
  assert.equal(card.hasPass, false);
  assert.ok(card.startsAt);

  const res = await api().get(`/v1/me/volunteer-applications/${card.id}?lang=ar`).set(sara.auth);
  assert.equal(res.status, 200);
  const d = res.body.data;
  assert.deepEqual(d.timeline.map((s) => [s.key, s.state]), [['submitted', 'done'], ['under_review', 'current'], ['decision', 'upcoming']]);
  assert.ok(d.timeline[0].at);
  assert.equal(d.timeline[0].label, 'تم إرسال الطلب');
  assert.equal(d.timeline[1].label, 'قيد المراجعة لدى مؤسسة النيل للتنمية');
  assert.equal(d.timeline[1].hint, 'تردّ المؤسسة خلال 3 أيام');
  assert.equal(d.timeline[2].label, 'القرار');
  assert.equal(d.timeline[2].at, null);
  assert.equal(d.summary.eventName, 'ملتقى العطاء 2026');
  assert.equal(d.summary.roleName, 'الاستقبال والتسجيل');
  assert.ok(d.summary.date && d.summary.shift.startsAt && d.summary.shift.endsAt);
  assert.equal(d.canCancel, true);
  assert.equal(d.pass, null);
  assert.equal(d.decision, null);

  assert.equal((await api().get(`/v1/me/volunteer-applications/${card.id}`).set(omar.auth)).status, 404);
  assert.equal((await api().delete(`/v1/me/volunteer-applications/${card.id}`).set(omar.auth)).status, 404);
  assert.equal((await api().get('/v1/me/volunteer-applications')).status, 401);

  const reviewed = await api().post(apps(eventA.id, `/${card.id}/review`)).set(manager.auth);
  assert.equal(reviewed.status, 200);
  assert.equal(reviewed.body.data.status, 'under_review');
  assert.equal((await api().post(apps(eventA.id, `/${card.id}/review`)).set(manager.auth)).body.error.code, 'INVALID_APPLICATION_TRANSITION');
  const after = (await api().get(`/v1/me/volunteer-applications/${card.id}`).set(sara.auth)).body.data;
  assert.equal(after.status, 'under_review');
  assert.deepEqual(after.timeline.map((s) => s.state), ['done', 'current', 'upcoming']);
  assert.ok(after.timeline[1].at, 'review time is shown');
  assert.equal(after.canCancel, true);
});

test('M-17d: acceptance takes a role spot and gives a signed volunteer pass that verifyPass accepts', async () => {
  const [mine] = (await api().get('/v1/me/volunteer-applications').set(sara.auth)).body.data;
  seen.decided.length = 0; seen.accepted.length = 0;
  const res = await api().post(apps(eventA.id, `/${mine.id}/accept`)).set(manager.auth).send({});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.status, 'accepted');
  assert.match(res.body.data.passCode, /^VOL-[A-Z2-9]{8}$/);
  assert.equal((await api().post(apps(eventA.id, `/${mine.id}/accept`)).set(manager.auth).send({})).status, 409, 'cannot be accepted twice');

  const card = await publicCard(main.id);
  assert.equal(card.roles[0].remaining, 1);
  assert.equal(card.spotsRemaining, 5);

  const d = (await api().get(`/v1/me/volunteer-applications/${mine.id}?lang=ar`).set(sara.auth)).body.data;
  assert.equal(d.status, 'accepted');
  assert.equal(d.statusLabel, 'مقبول');
  assert.deepEqual(d.timeline.map((s) => s.state), ['done', 'done', 'done']);
  assert.equal(d.timeline[2].outcome, 'accepted');
  assert.equal(d.pass.type, 'volunteer_pass');
  assert.equal(d.pass.code, res.body.data.passCode);
  assert.equal(d.pass.gate, 'B · المتطوعون');
  assert.equal(new Date(d.pass.reportAt).getTime(), new Date(main.reportAt).getTime());
  assert.equal(d.pass.holderName, 'سارة أحمد');
  assert.equal(d.pass.roleName, 'الاستقبال والتسجيل');
  assert.equal(d.pass.eventName, 'ملتقى العطاء 2026');
  assert.equal(d.canCancel, true);

  // signed, typed and stable (works offline from the cached response)
  assert.match(d.pass.qr_payload, /^TXVOL1\.[A-Za-z0-9_-]+\.[0-9a-f]{64}$/);
  const again = (await api().get(`/v1/me/volunteer-applications/${mine.id}`).set(sara.auth)).body.data;
  assert.equal(again.pass.qr_payload, d.pass.qr_payload);
  const verdict = await passService.verifyPass(d.pass.qr_payload);
  assert.equal(verdict.valid, true);
  assert.equal(verdict.type, 'volunteer_pass');
  assert.equal(verdict.applicationId, mine.id);
  assert.equal(verdict.eventId, eventA.id);
  assert.equal(verdict.userId, sara.user.id);

  // tampering / foreign strings
  const [prefix, claims, signature] = d.pass.qr_payload.split('.');
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(claims, 'base64url').toString()), uid: omar.user.id })).toString('base64url');
  assert.deepEqual(await passService.verifyPass(`${prefix}.${forged}.${signature}`), { valid: false, reason: 'bad_signature' });
  assert.equal((await passService.verifyPass('some-ticket-token')).reason, 'malformed');
  assert.equal((await passService.verifyPass(null)).valid, false);
  // it can never be a paid ticket: no ticket carries this token
  assert.equal(await models.Ticket.count({ where: { qrToken: d.pass.qr_payload } }), 0);

  // other modules read this for the «متطوع» badge
  assert.equal(await models.VolunteerApplication.count({ where: { eventId: eventA.id, userId: sara.user.id, status: 'accepted' } }), 1);
  await settle();
  assert.equal(seen.decided.length, 1);
  assert.equal(seen.decided[0].status, 'accepted');
  assert.equal(seen.decided[0].userId, sara.user.id);
  assert.equal(seen.decided[0].event.id, eventA.id);
  assert.equal(seen.accepted.length, 1);
  assert.equal(seen.accepted[0].application.id, mine.id);
  assert.equal(seen.accepted[0].userId, sara.user.id);
});

test('M-17c: cancel before a decision; cancel after acceptance frees the spot and kills the pass', async () => {
  // before a decision
  const pending = await applied(omar, main.id, halls.id);
  assert.equal((await api().delete(`/v1/me/volunteer-applications/${pending.id}`).set(omar.auth)).status, 204);
  const gone = (await api().get(`/v1/me/volunteer-applications/${pending.id}`).set(omar.auth)).body.data;
  assert.equal(gone.status, 'cancelled');
  assert.equal(gone.canCancel, false);
  assert.equal(gone.pass, null);
  assert.equal((await api().delete(`/v1/me/volunteer-applications/${pending.id}`).set(omar.auth)).status, 409);
  assert.equal((await api().post(apps(eventA.id, `/${pending.id}/accept`)).set(manager.auth).send({})).body.error.code, 'INVALID_APPLICATION_TRANSITION');
  assert.equal((await publicCard(main.id, omar.auth)).myApplication, null, 'a cancelled application does not block a new one');

  // after acceptance
  const second = await applied(omar, main.id, halls.id);
  assert.equal((await api().post(apps(eventA.id, `/${second.id}/accept`)).set(orgA.owner.auth).send({})).status, 200);
  const accepted = (await api().get(`/v1/me/volunteer-applications/${second.id}`).set(omar.auth)).body.data;
  assert.equal((await publicCard(main.id)).roles[1].remaining, 2);
  assert.equal((await passService.verifyPass(accepted.pass.qr_payload)).valid, true);

  seen.cancelled.length = 0;
  assert.equal((await api().delete(`/v1/me/volunteer-applications/${second.id}`).set(omar.auth)).status, 204);
  assert.equal((await publicCard(main.id)).roles[1].remaining, 3, 'spot is free again');
  assert.equal((await models.VolunteerRole.findByPk(halls.id)).acceptedCount, 0);
  assert.equal((await passService.verifyPass(accepted.pass.qr_payload)).valid, false);
  assert.equal(await models.VolunteerApplication.count({ where: { eventId: eventA.id, userId: omar.user.id, status: 'accepted' } }), 0);
  await settle();
  assert.equal(seen.cancelled.length, 1);
  assert.equal(seen.cancelled[0].wasAccepted, true);
});

test('M-17d: two organizers accept the last spot of a role at the same moment — exactly one succeeds', async () => {
  const a = await applied(omar, main.id, photo.id);
  const b = await applied(lina, main.id, photo.id);
  const results = await Promise.all([
    api().post(apps(eventA.id, `/${a.id}/accept`)).set(orgA.owner.auth).send({}),
    api().post(apps(eventA.id, `/${b.id}/accept`)).set(manager.auth).send({}),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  assert.equal(results.find((r) => r.status === 409).body.error.code, 'ROLE_FULL');
  assert.equal((await models.VolunteerRole.findByPk(photo.id)).acceptedCount, 1);
  assert.equal(await models.VolunteerApplication.count({ where: { roleId: photo.id, status: 'accepted' } }), 1);
  assert.equal((await publicCard(main.id)).roles[2].remaining, 0);

  // a full role refuses new applications
  const full = await applyTo(nour, main.id, photo.id);
  assert.equal(full.status, 409);
  assert.equal(full.body.error.code, 'ROLE_FULL');
});

test('M-17e: a rejection shows its reason; the organizer may also accept into another role', async () => {
  const all = await api().get(apps(eventA.id, `?roleId=${photo.id}&status=submitted,under_review`)).set(manager.auth);
  assert.equal(all.body.data.length, 1);
  const loser = all.body.data[0];
  const loserUser = loser.applicant.email === 'omar@vol.test' ? omar : lina;

  assert.equal((await api().post(apps(eventA.id, `/${loser.id}/reject`)).set(manager.auth).send({ reasonCode: 'because' })).status, 422);
  seen.decided.length = 0; seen.accepted.length = 0;
  const res = await api().post(apps(eventA.id, `/${loser.id}/reject`)).set(manager.auth).send({ reasonCode: 'role_full', message: 'نراك في الفعالية القادمة' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.status, 'rejected');
  assert.deepEqual(res.body.data.decision, { reasonCode: 'role_full', message: 'نراك في الفعالية القادمة' });

  const d = (await api().get(`/v1/me/volunteer-applications/${loser.id}?lang=ar`).set(loserUser.auth)).body.data;
  assert.equal(d.status, 'rejected');
  assert.equal(d.statusLabel, 'لم يُقبل طلبك هذه المرة');
  assert.equal(d.decision.reasonCode, 'role_full');
  assert.equal(d.decision.text, 'اكتملت الأماكن في دور «التصوير».');
  assert.equal(d.decision.message, 'نراك في الفعالية القادمة');
  assert.equal(d.pass, null);
  assert.equal(d.canCancel, false);
  assert.deepEqual(d.timeline.map((s) => s.state), ['done', 'done', 'done']);
  assert.equal(d.timeline[2].outcome, 'rejected');
  assert.equal((await api().delete(`/v1/me/volunteer-applications/${loser.id}`).set(loserUser.auth)).status, 409);
  assert.equal((await applyTo(loserUser, main.id, halls.id)).body.error.code, 'ALREADY_APPLIED', 'M-17e offers other opportunities, not this one again');
  assert.equal((await api().post(apps(eventA.id, `/${loser.id}/accept`)).set(manager.auth).send({})).status, 409);
  await settle();
  assert.equal(seen.decided.length, 1);
  assert.equal(seen.decided[0].status, 'rejected');
  assert.equal(seen.accepted.length, 0);

  // preferred role is full → the organizer assigns another role of the same opportunity
  await models.VolunteerRole.update({ capacity: 2 }, { where: { id: photo.id } });
  const moved = await applied(nour, main.id, photo.id);
  await models.VolunteerRole.update({ capacity: 1 }, { where: { id: photo.id } });
  const fullRole = await api().post(apps(eventA.id, `/${moved.id}/accept`)).set(manager.auth).send({});
  assert.equal(fullRole.body.error.code, 'ROLE_FULL');
  const foreign = await api().post(apps(eventA.id, `/${moved.id}/accept`)).set(manager.auth).send({ roleId: (await models.VolunteerRole.findOne({ where: { eventId: eventB.id } })).id });
  assert.equal(foreign.status, 422);
  assert.equal(foreign.body.error.code, 'ROLE_NOT_FOUND');
  const ok = await api().post(apps(eventA.id, `/${moved.id}/accept`)).set(manager.auth).send({ roleId: halls.id });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.data.role.id, halls.id);
  assert.equal((await api().get(`/v1/me/volunteer-applications/${moved.id}?lang=ar`).set(nour.auth)).body.data.pass.roleName, 'تنظيم القاعات');
});

test('admin: applications list shows name, e-mail, phone and motivation, with filters', async () => {
  const res = await api().get(apps(eventA.id)).set(manager.auth);
  assert.equal(res.status, 200);
  assert.ok(res.body.meta.total >= 5);
  const saras = await api().get(apps(eventA.id, '?q=nileventures')).set(manager.auth);
  assert.equal(saras.body.data.length, 1);
  const row = saras.body.data[0];
  assert.equal(row.applicant.fullName, 'سارة أحمد');
  assert.equal(row.applicant.email, 'sara@nileventures.com');
  assert.equal(row.applicant.phone, '+20 100 123 4567');
  assert.equal(row.motivation, 'أحب العمل مع الناس.');
  assert.deepEqual(row.role.name, { ar: 'الاستقبال والتسجيل', en: 'Reception' });
  assert.equal(row.status, 'accepted');
  assert.equal((await api().get(apps(eventA.id, '?q=سارة')).set(manager.auth)).body.data.length, 1);
  assert.equal((await api().get(apps(eventA.id, '?q=100 123')).set(manager.auth)).body.meta.total, res.body.meta.total);
  assert.ok((await api().get(apps(eventA.id, '?status=cancelled')).set(manager.auth)).body.data.every((a) => a.status === 'cancelled'));
  assert.ok((await api().get(apps(eventA.id, `?opportunityId=${main.id}&roleId=${reception.id}`)).set(manager.auth)).body.data.every((a) => a.role.id === reception.id));
  const one = await api().get(apps(eventA.id, `/${row.id}`)).set(manager.auth);
  assert.equal(one.body.data.id, row.id);

  const detail = (await api().get(opps(eventA.id, `/${main.id}`)).set(manager.auth)).body.data;
  assert.equal(detail.applications.accepted, 3);
  assert.equal(detail.applications.rejected, 1);
  assert.equal(detail.roles.find((r) => r.id === reception.id).acceptedCount, 1);

  const auditRows = await models.AuditEvent.findAll({ where: { eventId: eventA.id, action: ['volunteer_application.accepted', 'volunteer_application.rejected', 'volunteer_opportunity.opened'] } });
  assert.ok(auditRows.some((a) => a.action === 'volunteer_application.accepted'));
  assert.ok(auditRows.some((a) => a.action === 'volunteer_application.rejected'));
  assert.ok(auditRows.some((a) => a.action === 'volunteer_opportunity.opened'));
});

test('admin: role capacity cannot go below accepted volunteers; a role with applications cannot be deleted', async () => {
  const current = (await api().get(opps(eventA.id, `/${main.id}`)).set(manager.auth)).body.data;
  const asInput = (r) => ({ id: r.id, name: r.name, capacity: r.capacity });
  const hallsNow = current.roles.find((r) => r.id === halls.id);
  assert.equal(hallsNow.acceptedCount, 1);

  const lower = await api().patch(opps(eventA.id, `/${main.id}`)).set(manager.auth).send({ roles: current.roles.map((r) => (r.id === halls.id ? { ...asInput(r), capacity: 0 } : asInput(r))) });
  assert.equal(lower.status, 422, 'capacity must be at least 1');
  await models.VolunteerRole.update({ acceptedCount: 2 }, { where: { id: halls.id } });
  const below = await api().patch(opps(eventA.id, `/${main.id}`)).set(manager.auth).send({ roles: current.roles.map((r) => (r.id === halls.id ? { ...asInput(r), capacity: 1 } : asInput(r))) });
  await models.VolunteerRole.update({ acceptedCount: 1 }, { where: { id: halls.id } });
  assert.equal(below.status, 409);
  assert.equal(below.body.error.code, 'CAPACITY_BELOW_ACCEPTED');

  const dropRole = await api().patch(opps(eventA.id, `/${main.id}`)).set(manager.auth).send({ roles: current.roles.filter((r) => r.id !== photo.id).map(asInput) });
  assert.equal(dropRole.status, 409);
  assert.equal(dropRole.body.error.code, 'ROLE_HAS_APPLICATIONS');
  assert.equal((await models.VolunteerRole.count({ where: { opportunityId: main.id } })), 3, 'nothing changed (one transaction)');

  // same body: rename, raise a capacity, add a role
  const added = await api().patch(opps(eventA.id, `/${main.id}`)).set(manager.auth).send({
    respondWithinDays: 5,
    roles: [...current.roles.map((r) => (r.id === halls.id ? { ...asInput(r), capacity: 8 } : asInput(r))), { name: { ar: 'الدعم الفني', en: 'Tech support' }, capacity: 2 }],
  });
  assert.equal(added.status, 200, JSON.stringify(added.body));
  assert.equal(added.body.data.respondWithinDays, 5);
  assert.equal(added.body.data.roles.length, 4);
  assert.equal(added.body.data.roles.find((r) => r.id === halls.id).capacity, 8);
  const tech = added.body.data.roles.find((r) => r.name.en === 'Tech support');
  // …and an unused role can be removed again
  const removed = await api().patch(opps(eventA.id, `/${main.id}`)).set(manager.auth).send({ roles: added.body.data.roles.filter((r) => r.id !== tech.id).map(asInput) });
  assert.equal(removed.status, 200);
  assert.equal(removed.body.data.roles.length, 3);
  const unknown = await api().patch(opps(eventA.id, `/${main.id}`)).set(manager.auth).send({ roles: [...current.roles.map(asInput), { id: tech.id, name: tech.name, capacity: 1 }] });
  assert.equal(unknown.body.error.code, 'ROLE_NOT_FOUND');

  const del = await api().delete(opps(eventA.id, `/${main.id}`)).set(manager.auth);
  assert.equal(del.status, 409);
  assert.equal(del.body.error.code, 'OPPORTUNITY_HAS_APPLICATIONS');
  const empty = await createOpportunity(manager.auth, eventA.id, { title: { en: 'To delete' } }, { open: false });
  assert.equal((await api().delete(opps(eventA.id, `/${empty.id}`)).set(manager.auth)).status, 204);
  assert.equal(await models.VolunteerRole.count({ where: { opportunityId: empty.id } }), 0);
});

test('permissions: finance, gate staff, platform admin and attendees cannot read or manage volunteers', async () => {
  const [anyApp] = (await api().get(apps(eventA.id, '?status=accepted')).set(manager.auth)).body.data;
  for (const who of [finance, gate, admin]) {
    for (const res of [
      await api().get(opps(eventA.id)).set(who.auth),
      await api().get(apps(eventA.id)).set(who.auth),
      await api().get(apps(eventA.id, `/${anyApp.id}`)).set(who.auth),
      await api().post(opps(eventA.id)).set(who.auth).send(body()),
      await api().patch(opps(eventA.id, `/${main.id}`)).set(who.auth).send({ respondWithinDays: 9 }),
      await api().post(opps(eventA.id, `/${main.id}/close`)).set(who.auth),
      await api().delete(opps(eventA.id, `/${main.id}`)).set(who.auth),
      await api().post(apps(eventA.id, `/${anyApp.id}/review`)).set(who.auth),
      await api().post(apps(eventA.id, `/${anyApp.id}/accept`)).set(who.auth).send({}),
      await api().post(apps(eventA.id, `/${anyApp.id}/reject`)).set(who.auth).send({ reasonCode: 'other' }),
    ]) {
      assert.equal(res.status, 403, `${res.req.method} ${res.req.path}`);
      assert.equal(res.body.error.code, 'PERMISSION_DENIED');
    }
  }
  assert.equal((await api().get(apps(eventA.id)).set(sara.auth)).status, 404, 'an attendee has no role on the event');
  assert.equal((await api().get(apps(eventA.id))).status, 401);
  assert.equal((await api().get(opps(eventA.id, `/${main.id}`)).set(manager.auth)).body.data.status, 'open', 'nothing was changed');
});

test('tenant isolation: another organization cannot see or decide, and ids from another event are 404', async () => {
  const [anyApp] = (await api().get(apps(eventA.id, '?status=accepted')).set(manager.auth)).body.data;
  // org B on event A
  for (const res of [
    await api().get(opps(eventA.id)).set(orgB.owner.auth),
    await api().get(apps(eventA.id)).set(orgB.owner.auth),
    await api().post(apps(eventA.id, `/${anyApp.id}/reject`)).set(orgB.owner.auth).send({ reasonCode: 'other' }),
  ]) assert.equal(res.status, 404);
  // org B through its own event, with ids of event A
  for (const res of [
    await api().get(opps(eventB.id, `/${main.id}`)).set(orgB.owner.auth),
    await api().patch(opps(eventB.id, `/${main.id}`)).set(orgB.owner.auth).send({ respondWithinDays: 9 }),
    await api().post(opps(eventB.id, `/${main.id}/close`)).set(orgB.owner.auth),
    await api().delete(opps(eventB.id, `/${main.id}`)).set(orgB.owner.auth),
    await api().get(apps(eventB.id, `/${anyApp.id}`)).set(orgB.owner.auth),
    await api().post(apps(eventB.id, `/${anyApp.id}/review`)).set(orgB.owner.auth),
    await api().post(apps(eventB.id, `/${anyApp.id}/accept`)).set(orgB.owner.auth).send({}),
    await api().post(apps(eventB.id, `/${anyApp.id}/reject`)).set(orgB.owner.auth).send({ reasonCode: 'other' }),
  ]) assert.equal(res.status, 404, `${res.req.method} ${res.req.path}`);
  const listB = await api().get(apps(eventB.id)).set(orgB.owner.auth);
  assert.equal(listB.status, 200);
  assert.equal(listB.body.data.length, 0);
  assert.ok((await api().get(opps(eventB.id)).set(orgB.owner.auth)).body.data.every((o) => o.eventId === eventB.id));
  assert.equal((await models.VolunteerApplication.findByPk(anyApp.id)).status, 'accepted');
});

test('account deletion: user.deleted cancels the person\'s applications, frees the spot, but keeps what they wrote (soft delete)', async () => {
  const fresh = await createOpportunity(manager.auth, eventA.id, { title: { en: 'Second call' } });
  const pending = await applied(sara, fresh.id, fresh.roles[0].id);
  const acceptedRow = await models.VolunteerApplication.findOne({ where: { userId: sara.user.id, status: 'accepted' } });
  const lost = await models.VolunteerApplication.findOne({ where: { status: 'rejected' } });
  assert.equal((await models.VolunteerRole.findByPk(reception.id)).acceptedCount, 1);

  bus.emit('user.deleted', { userId: sara.user.id });
  const done = await until(async () => (await models.VolunteerApplication.count({ where: { userId: sara.user.id, status: { [Op.ne]: 'cancelled' } } })) === 0);
  assert.ok(done, 'listener ran');

  const rows = await models.VolunteerApplication.findAll({ where: { userId: sara.user.id } });
  assert.equal(rows.length, 2);
  for (const r of rows) {
    assert.equal(r.status, 'cancelled');
    assert.equal(r.phone, '+20 100 123 4567');
    assert.equal(r.motivation, 'أحب العمل مع الناس.');
    assert.equal(r.passCode, null);
  }
  assert.ok(rows.some((r) => r.id === pending.id) && rows.some((r) => r.id === acceptedRow.id));
  assert.equal((await models.VolunteerRole.findByPk(reception.id)).acceptedCount, 0, 'accepted spot is free again');
  assert.equal(await models.VolunteerApplication.count({ where: { eventId: eventA.id, userId: sara.user.id, status: 'accepted' } }), 0);
  // other people's applications are untouched
  const untouched = await models.VolunteerApplication.findByPk(lost.id);
  assert.equal(untouched.status, 'rejected');
  assert.ok(untouched.phone);
});
