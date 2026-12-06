'use strict';

/**
 * Mobile app v3 — discovery (docs/MOBILE_APP.md §02 Home, §03 Explore & event details). Tests are named by screen id:
 *   M-05 Home · M-05b Home without bookings · M-08a Explore · M-15d no results · M-08d Interest page
 *   M-07 Event details (M-02e guest) · M-08e Organizer profile
 * plus the organizer / platform side that feeds them (interest tags of an event, organizer profile, «موثّقة»).
 */
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const h = require('./helpers');
const { api, models } = h;
const mailer = require('../src/shared/services/mailer');
const { clearCaches } = require('../src/shared/middleware/auth');
const catalog = require('../src/modules/events/catalog.service');
const { buildEventCalendar, escapeText, fold } = require('../src/modules/events/ics');
const communityService = require('../src/modules/community/community.service');

mailer.send = async () => ({ provider: 'test', id: null });

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const uid = () => crypto.randomUUID();
const tick = (ms = 80) => new Promise((resolve) => { setTimeout(resolve, ms); });
const iso = (ms) => new Date(ms).toISOString();
const adm = (eventId, path = '') => `/v1/admin/events/${eventId}${path}`;
const ids = (rows) => rows.map((r) => r.id);
const localDay = (date, timeZone) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(date));
const localClock = (date, timeZone) => new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(date));

let admin; let orgA; let orgB; let orgC;
let interest = {}; // key → platform interest
let live; let summit; let aiWeek; let expo; let far; let draft; let hidden; let lonelyDraft;
let pass = {}; // name → pass type
let sara; let mona; let nada; let omar;
let summitStart; let community; let opportunity;

const get = (path, auth) => (auth ? api().get(path).set(auth) : api().get(path));
const data = async (path, auth) => {
  const res = await get(path, auth);
  assert.equal(res.status, 200, `${path}: ${JSON.stringify(res.body)}`);
  return res.body.data;
};
const explore = async (query = '', auth) => {
  const res = await get(`/v1/events?lang=ar${query ? `&${query}` : ''}`, auth);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body;
};

async function login(email, fullName, extra = {}) {
  const session = await h.attendeeLogin(email);
  await models.User.update({ fullName, firstName: fullName.split(' ')[0], ...extra }, { where: { email } });
  clearCaches();
  return session;
}
async function createInterest(key, en, ar, sortOrder, extra = {}) {
  const res = await api().post('/v1/platform/interests').set(admin.auth).send({ key, name: { en, ar }, sortOrder, ...extra });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data;
}
async function createPass(event, auth, body) {
  const res = await api().post(adm(event.id, '/passes')).set(auth).send({ status: 'on_sale', quota: 100, ...body });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data;
}
/** The real purchase flow: order → (pay → signed gateway callback) → tickets. */
async function buy(user, items, extra = {}) {
  const created = await api().post('/v1/orders').set(user.auth).set('Idempotency-Key', uid()).send({ items, ...extra });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const order = created.body.data;
  if (order.status === 'pending' && extra.paymentMode !== 'pay_later') {
    const pay = await api().post(`/v1/orders/${order.id}/pay`).set(user.auth).send({ method: 'card' });
    assert.equal(pay.status, 200, JSON.stringify(pay.body));
    const settled = await api().post(`/v1/dev/payments/${order.id}/simulate`).set(user.auth).send({ method: 'card', last4: '4242' });
    assert.equal(settled.body.data.outcome, 'settled', JSON.stringify(settled.body));
  }
  await tick();
  return (await api().get(`/v1/orders/${order.id}`).set(user.auth)).body.data;
}

before(async () => {
  await h.resetDb();
  await h.createPlatformAdmin();
  admin = await h.staffLogin('root@tx.test');
  orgA = await h.createOrgWithOwner(admin.auth, { name: 'Nile Development Foundation', ownerEmail: 'owner.a@disc.test', ownerName: 'Owner A' });
  orgB = await h.createOrgWithOwner(admin.auth, { name: 'Org B', ownerEmail: 'owner.b@disc.test', ownerName: 'Owner B' });
  orgC = await h.createOrgWithOwner(admin.auth, { name: 'Org C', ownerEmail: 'owner.c@disc.test', ownerName: 'Owner C' });
  await models.Organization.update({ nameAr: 'مؤسسة النيل للتنمية' }, { where: { id: orgA.organization.id } });

  interest.entrepreneurship = await createInterest('entrepreneurship', 'Entrepreneurship', 'ريادة أعمال', 1);
  interest.ai = await createInterest('ai', 'AI', 'ذكاء اصطناعي', 2);
  interest.design = await createInterest('design', 'Design', 'تصميم', 3);
  interest.retired = await createInterest('retired', 'Retired', 'قديم', 4, { active: false });

  // the summit starts at 07:00 UTC four days from today and runs three days
  const today = new Date();
  summitStart = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + 4, 7);
  const now = Date.now();
  live = await h.createEvent(orgA.owner.auth, { name: { en: 'Live Now Meetup', ar: 'لقاء مباشر' }, startsAt: iso(now - HOUR), endsAt: iso(now + 5 * HOUR), city: 'Giza' });
  summit = await h.createEvent(orgA.owner.auth, {
    name: { en: 'Future Founders Summit 2026', ar: 'قمة رواد المستقبل 2026' }, shortDescription: { en: 'Three days, founders; and investors', ar: 'ثلاثة أيام تجمع رواد الأعمال' },
    startsAt: iso(summitStart), endsAt: iso(summitStart + 2 * DAY + 9 * HOUR), city: 'Cairo', venueSummary: 'Egypt Expo Center',
    interestIds: [interest.entrepreneurship.id],
  });
  aiWeek = await h.createEvent(orgB.owner.auth, { name: { en: 'Cairo AI Week', ar: 'أسبوع القاهرة للذكاء الاصطناعي' }, startsAt: iso(now + 10 * DAY), endsAt: iso(now + 10 * DAY + 8 * HOUR), city: 'Cairo', interestIds: [interest.ai.id] });
  expo = await h.createEvent(orgA.owner.auth, { name: { en: 'Nile Expo 2026', ar: 'معرض النيل 2026' }, startsAt: iso(now + 20 * DAY), endsAt: iso(now + 21 * DAY), city: 'Alexandria' });
  far = await h.createEvent(orgB.owner.auth, { name: { en: 'Far Future Forum', ar: 'ملتقى المستقبل البعيد' }, startsAt: iso(now + 60 * DAY), endsAt: iso(now + 61 * DAY), city: 'Dubai' });
  draft = await h.createEvent(orgA.owner.auth, { name: { en: 'Secret Draft', ar: 'مسودة سرية' }, startsAt: iso(now + 5 * DAY), endsAt: iso(now + 6 * DAY), interestIds: [interest.entrepreneurship.id, interest.ai.id] });
  hidden = await h.createEvent(orgB.owner.auth, { name: { en: 'Hidden Gala', ar: 'حفل مخفي' }, startsAt: iso(now + 6 * DAY), endsAt: iso(now + 7 * DAY), interestIds: [interest.ai.id] });
  lonelyDraft = await h.createEvent(orgC.owner.auth, { name: { en: 'Org C Draft' }, startsAt: iso(now + 6 * DAY), endsAt: iso(now + 7 * DAY) });
  await models.Event.update({ status: 'open' }, { where: { id: [live.id, summit.id, aiWeek.id, expo.id, far.id, hidden.id] } });
  await models.Event.update({ hiddenByPlatform: true }, { where: { id: hidden.id } });

  pass.live = await createPass(live, orgA.owner.auth, { key: 'visitor', name: { en: 'Visitor', ar: 'زائر' }, priceMinor: 0, quota: null });
  pass.business = await createPass(summit, orgA.owner.auth, { key: 'business', name: { en: 'Business', ar: 'تذكرة أعمال' }, priceMinor: 240000, quota: 200 });
  pass.standard = await createPass(summit, orgA.owner.auth, { key: 'standard', name: { en: 'Standard', ar: 'قياسي' }, priceMinor: 45000, quota: 10 });
  pass.aiWeek = await createPass(aiWeek, orgB.owner.auth, { key: 'visitor', name: { en: 'Visitor', ar: 'زائر' }, priceMinor: 0, quota: null });
  pass.expo = await createPass(expo, orgA.owner.auth, { key: 'standard', name: { en: 'Standard', ar: 'قياسي' }, priceMinor: 30000, quota: 2 });
  pass.far = await createPass(far, orgB.owner.auth, { key: 'standard', name: { en: 'Standard', ar: 'قياسي' }, priceMinor: 15000 });
  await createPass(draft, orgA.owner.auth, { key: 'standard', name: { en: 'Standard' }, priceMinor: 100 });
  await createPass(hidden, orgB.owner.auth, { key: 'standard', name: { en: 'Standard' }, priceMinor: 100 });
  // a staff-only pass never sets the public price
  await createPass(summit, orgA.owner.auth, { key: 'crew', name: { en: 'Crew' }, priceMinor: 0, allocated: true });

  sara = await login('sara@disc.test', 'Sara Ahmed', { headline: 'Marketing Manager', avatarUrl: 'https://cdn.test/sara.png' });
  mona = await login('mona@disc.test', 'Mona Adel', { headline: ' marketing manager ' });
  nada = await login('nada@disc.test', 'Nada Fathy');
  omar = await login('omar@disc.test', 'Omar Nabil');
  const picked = await api().put('/v1/me/interests').set(sara.auth).send({ interestIds: [interest.ai.id] });
  assert.equal(picked.status, 200, JSON.stringify(picked.body));

  community = await models.Community.create({ kind: 'tx', name: { en: 'AI in the region', ar: 'الذكاء الاصطناعي في المنطقة' }, status: 'active', official: true, memberCount: 12400 });
  const small = await models.Community.create({ kind: 'tx', name: { en: 'Prompt club', ar: 'نادي الأوامر' }, status: 'active', memberCount: 30 });
  const archived = await models.Community.create({ kind: 'tx', name: { en: 'Old AI group' }, status: 'archived', memberCount: 99999 });
  await models.CommunityInterest.bulkCreate([community, small, archived].map((c) => ({ communityId: c.id, interestId: interest.ai.id })));

  const created = await api().post(adm(summit.id, '/volunteer-opportunities')).set(orgA.owner.auth).send({
    title: { ar: 'تطوّع في تنظيم القمة', en: 'Volunteer at the summit' }, description: { ar: 'استقبال الضيوف', en: 'Welcome guests' },
    shiftStartsAt: iso(summitStart), shiftEndsAt: iso(summitStart + 8 * HOUR), applicationDeadline: iso(now + 2 * DAY),
    roles: [{ name: { ar: 'الاستقبال', en: 'Reception' }, capacity: 18 }],
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const opened = await api().post(adm(summit.id, `/volunteer-opportunities/${created.body.data.id}/open`)).set(orgA.owner.auth);
  assert.equal(opened.status, 200, JSON.stringify(opened.body));
  opportunity = opened.body.data;
});

// ── Organizer: what an event is about ───────────────────────
test('Organizer: `interestIds` (max 5) on event create / update replace the tags and come back as `interests`', async () => {
  const created = await data(adm(summit.id), orgA.owner.auth);
  assert.deepEqual(created.interests.map((i) => [i.key, i.name.ar]), [['entrepreneurship', 'ريادة أعمال']]);
  assert.deepEqual(created.interestIds, [interest.entrepreneurship.id]);
  assert.deepEqual((await data(adm(expo.id), orgA.owner.auth)).interests, []);

  // a live event can be re-tagged (its identity fields stay locked); duplicates collapse; catalogue order
  let res = await api().patch(adm(expo.id)).set(orgA.owner.auth).send({ interestIds: [interest.design.id, interest.ai.id, interest.design.id] });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.data.interests.map((i) => i.key), ['ai', 'design']);
  res = await api().patch(adm(expo.id)).set(orgA.owner.auth).send({ interestIds: [interest.design.id] });
  assert.deepEqual(res.body.data.interests.map((i) => i.key), ['design']);
  assert.equal(await models.EventInterest.count({ where: { eventId: expo.id } }), 1, 'the rows are replaced, not appended');
  const log = await models.AuditEvent.findOne({ where: { action: 'event.updated', objectId: expo.id }, order: [['createdAt', 'DESC']] });
  assert.deepEqual(log.after.interestIds, [interest.design.id]);

  // other fields are untouched by a tag-only update, and a field-only update keeps the tags
  res = await api().patch(adm(expo.id)).set(orgA.owner.auth).send({ venueSummary: 'Bibliotheca Alexandrina' });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.data.interests.map((i) => i.key), ['design']);

  res = await api().patch(adm(expo.id)).set(orgA.owner.auth).send({ interestIds: [interest.design.id, uid()] });
  assert.equal(res.status, 422);
  assert.equal(res.body.error.code, 'UNKNOWN_INTEREST');
  res = await api().patch(adm(expo.id)).set(orgA.owner.auth).send({ interestIds: [interest.retired.id] });
  assert.equal(res.body.error.code, 'UNKNOWN_INTEREST', 'a retired interest cannot be used');
  res = await api().patch(adm(expo.id)).set(orgA.owner.auth).send({ interestIds: Array.from({ length: 6 }, uid) });
  assert.equal(res.status, 422, 'at most five');
  assert.equal(await models.EventInterest.count({ where: { eventId: expo.id } }), 1, 'a rejected request changes nothing');

  // another tenant cannot tag this event
  res = await api().patch(adm(expo.id)).set(orgB.owner.auth).send({ interestIds: [] });
  assert.equal(res.status, 404);
  // creating with an unknown interest creates nothing
  const before = await models.Event.count();
  res = await api().post('/v1/admin/events').set(orgA.owner.auth).send({ name: { en: 'Nope' }, startsAt: h.inHours(48), endsAt: h.inHours(50), interestIds: [uid()] });
  assert.equal(res.body.error.code, 'UNKNOWN_INTEREST');
  assert.equal(await models.Event.count(), before);
});

// ── 03 · Explore ────────────────────────────────────────────
test('M-08a: a guest explores visible upcoming events, soonest first, with the real total; drafts and hidden events never appear', async () => {
  const body = await explore();
  assert.deepEqual(ids(body.data), [live.id, summit.id, aiWeek.id, expo.id, far.id]);
  assert.equal(body.meta.total, 5, '«5 فعاليات»');
  const paged = await explore('pageSize=2&page=2');
  assert.deepEqual(ids(paged.data), [aiWeek.id, expo.id]);
  assert.deepEqual(paged.meta, { page: 2, pageSize: 2, total: 5, totalPages: 3 });
  const raw = JSON.stringify(body);
  assert.ok(!raw.includes('مسودة سرية') && !raw.includes('حفل مخفي') && !raw.includes(draft.id) && !raw.includes(hidden.id));
});

test('M-08a: the event card carries price, seats, organizer, interests and (signed in) `isBooked` — next to the older fields', async () => {
  const body = await explore();
  const by = Object.fromEntries(body.data.map((e) => [e.id, e]));
  const s = by[summit.id];
  assert.equal(s.name, 'قمة رواد المستقبل 2026');
  assert.equal(s.priceFromMinor, 45000, 'the cheapest public pass; the allocated crew pass is ignored');
  assert.equal(s.currency, 'EGP');
  assert.equal(s.isFree, false);
  assert.equal(s.seatsRemaining, 210);
  assert.equal(s.soldOut, false);
  assert.deepEqual(s.organizer, { id: orgA.organization.id, name: 'مؤسسة النيل للتنمية', logoUrl: null, verified: false });
  assert.deepEqual(s.interests, [{ id: interest.entrepreneurship.id, key: 'entrepreneurship', name: 'ريادة أعمال' }]);
  assert.equal(s.isBooked, null, 'unknown for a guest');
  // older fields keep working
  assert.equal(s.fromPriceMinor, 45000);
  assert.equal(s.seats.level, 'high');
  assert.equal(s.registrationOpen, true);
  assert.equal(s.venue, 'Egypt Expo Center');
  assert.equal(s.organizerName, 'مؤسسة النيل للتنمية');

  assert.equal(by[aiWeek.id].priceFromMinor, 0);
  assert.equal(by[aiWeek.id].isFree, true);
  assert.equal(by[aiWeek.id].seatsRemaining, null, 'null = unlimited');
  assert.equal(by[aiWeek.id].soldOut, false);
  assert.equal(by[expo.id].seatsRemaining, 2);

  const english = (await get('/v1/events?lang=en')).body.data.find((e) => e.id === summit.id);
  assert.equal(english.organizer.name, 'Nile Development Foundation');
  assert.equal(english.interests[0].name, 'Entrepreneurship');
  const signedIn = await explore('', omar.auth);
  assert.ok(signedIn.data.every((e) => e.isBooked === false));
});

test('M-08a: filters — interest (key or id), price, organizer, city, sort; M-15d: nothing found is an empty page', async () => {
  assert.deepEqual(ids((await explore('interest=ai')).data), [aiWeek.id], 'the hidden and the draft event tagged «ai» stay out');
  assert.deepEqual(ids((await explore(`interest=${interest.design.id}`)).data), [expo.id]);
  assert.equal((await explore('interest=entrepreneurship')).meta.total, 1);
  for (const unknown of ['nope', 'retired', uid()]) {
    const none = await explore(`interest=${unknown}`);
    assert.deepEqual([none.data, none.meta.total], [[], 0]);
  }

  assert.deepEqual(ids((await explore('price=free')).data), [live.id, aiWeek.id]);
  const paid = await explore('price=paid');
  assert.deepEqual(ids(paid.data), [summit.id, expo.id, far.id]);
  assert.equal(paid.meta.total, 3);
  assert.deepEqual(ids((await explore('price=paid&sort=price_low')).data), [far.id, expo.id, summit.id]);
  assert.deepEqual(ids((await explore('sort=price_low')).data), [live.id, aiWeek.id, far.id, expo.id, summit.id], 'free first, ties by date');

  assert.deepEqual(ids((await explore(`organizerId=${orgB.organization.id}`)).data), [aiWeek.id, far.id]);
  assert.deepEqual(ids((await explore(`organizerId=${orgC.organization.id}`)).data), []);
  assert.deepEqual(ids((await explore('city=cairo')).data), [summit.id, aiWeek.id]);
  assert.deepEqual(ids((await explore('city=cairo&price=free&interest=ai')).data), [aiWeek.id], 'filters combine');

  for (const bad of ['price=cheap', 'sort=random', 'when=someday', 'organizerId=abc', 'tz=Mars/Olympus']) {
    assert.equal((await get(`/v1/events?${bad}`)).status, 422, bad);
  }
  // the older parameters still answer
  assert.equal((await get('/v1/events?section=recommended')).status, 200);
  assert.equal((await get('/v1/events?section=this_month')).status, 200);
});

test('M-08a / M-15d: search matches the name, description, city and venue in both languages', async () => {
  await models.Venue.create({ eventId: expo.id, name: { en: 'Bibliotheca', ar: 'مكتبة الإسكندرية' }, address: { en: 'Corniche, Alexandria', ar: 'الكورنيش، الإسكندرية' }, city: 'Alexandria', status: 'published' });
  await models.Venue.create({ eventId: far.id, name: { en: 'Unpublished hall', ar: 'قاعة غير منشورة' }, status: 'draft' });
  const q = async (text) => ids((await explore(`q=${encodeURIComponent(text)}`)).data);
  assert.deepEqual(await q('النيل'), [expo.id], 'Arabic name');
  assert.deepEqual(await q('nile'), [expo.id], 'English name, any case');
  assert.deepEqual(await q('رواد الأعمال'), [summit.id], 'Arabic short description');
  assert.deepEqual(await q('الإسكندرية'), [expo.id], 'Arabic city through the published venue');
  assert.deepEqual(await q('alexandria'), [expo.id]);
  assert.deepEqual(await q('Egypt Expo'), [summit.id], 'venue label');
  assert.deepEqual(await q('غير منشورة'), [], 'an unpublished venue is not searchable');
  assert.deepEqual(await q('مسودة'), [], 'a draft is never found');
  assert.deepEqual(await q('100%'), [], 'wildcards are literal');
  assert.deepEqual(await q('"ar"'), [], 'the stored JSON itself is not searched');
  const none = await explore(`q=${encodeURIComponent('لا يوجد شيء كهذا')}`);
  assert.deepEqual([none.data, none.meta.total], [[], 0]);
});

test('M-08a: «متى» — today, this week, explicit dates; month chips follow the calendar of the requested time zone', async () => {
  assert.deepEqual(ids((await explore('when=today')).data), [live.id]);
  assert.deepEqual(ids((await explore('when=this_week')).data), [live.id, summit.id]);
  assert.deepEqual(ids((await explore('when=this_week&tz=Asia/Riyadh&price=paid')).data), [summit.id]);
  const now = Date.now();
  assert.deepEqual(ids((await explore(`from=${iso(now + 9 * DAY)}&to=${iso(now + 25 * DAY)}`)).data), [aiWeek.id, expo.id]);
  assert.deepEqual(ids((await explore(`from=${iso(now + 59 * DAY)}`)).data), [far.id]);

  const at = new Date('2026-03-10T23:30:00Z'); // already 11 March 01:30 in Cairo
  const range = (when, tz) => catalog.whenRange(when, tz, at).map((d) => d.toISOString());
  assert.deepEqual(range('today', 'Africa/Cairo'), ['2026-03-10T22:00:00.000Z', '2026-03-11T22:00:00.000Z']);
  assert.deepEqual(range('this_week', 'Africa/Cairo'), ['2026-03-10T22:00:00.000Z', '2026-03-17T22:00:00.000Z']);
  assert.deepEqual(range('this_month', 'Africa/Cairo'), ['2026-02-28T22:00:00.000Z', '2026-03-31T22:00:00.000Z']);
  assert.deepEqual(range('next_month', 'Africa/Cairo'), ['2026-03-31T22:00:00.000Z', '2026-04-30T21:00:00.000Z'], 'summer time starts in April');
  assert.deepEqual(range('today', 'UTC'), ['2026-03-10T00:00:00.000Z', '2026-03-11T00:00:00.000Z']);
  assert.deepEqual(catalog.whenRange('next_month', 'UTC', new Date('2026-12-15T12:00:00Z')).map((d) => d.toISOString()), ['2027-01-01T00:00:00.000Z', '2027-02-01T00:00:00.000Z']);
});

// ── 02 · Home ───────────────────────────────────────────────
test('M-05 (guest): Home works without a token — no user, no upcoming block, popular events without a reason', async () => {
  const home = await data('/v1/home?lang=ar');
  assert.equal(home.user, null);
  assert.equal(home.upcoming, null);
  assert.deepEqual(ids(home.trending), [live.id, summit.id, aiWeek.id, expo.id], 'the next 30 days; the far event is not «this month»');
  assert.deepEqual(ids(home.recommended), [live.id, summit.id, aiWeek.id, expo.id, far.id]);
  assert.ok(home.recommended.every((e) => e.reason === null && e.isBooked === null));
  assert.deepEqual(home.interests.map((i) => [i.key, i.eventCount, i.isMine]), [['entrepreneurship', 1, false], ['ai', 1, false], ['design', 1, false]]);
  assert.deepEqual(home.communities.map((c) => c.name), ['الذكاء الاصطناعي في المنطقة', 'نادي الأوامر']);
  assert.deepEqual(home.volunteering.map((o) => o.id), [opportunity.id]);
  const raw = JSON.stringify(home);
  assert.ok(!raw.includes(draft.id) && !raw.includes(hidden.id) && !raw.includes('مسودة سرية') && !raw.includes('حفل مخفي'));
  assert.equal((await get('/v1/home?lang=fr')).status, 422);
});

test('M-05b: a signed-in person with no bookings gets the empty upcoming block and personal reasons', async () => {
  const empty = await data('/v1/home?lang=ar', omar.auth);
  assert.deepEqual(empty.user, { firstName: 'Omar', fullName: 'Omar Nabil', jobTitle: null, avatarUrl: null, unreadNotifications: 0 });
  assert.deepEqual(empty.upcoming, { next: null, pendingPayments: [], count: 0 });
  assert.ok(empty.recommended.length === 5 && empty.recommended.every((e) => e.reason.type === 'popular' && e.reason.label === 'رائج الآن'));

  // Mona (same job title as Sara) and Nada book the expo: it sells out
  const monaOrder = await buy(mona, [{ passTypeId: pass.expo.id, quantity: 1 }], { showInAttendeeList: true });
  assert.equal(monaOrder.status, 'paid', JSON.stringify(monaOrder));
  await buy(nada, [{ passTypeId: pass.expo.id, quantity: 1 }], { showInAttendeeList: false });

  const home = await data('/v1/home?lang=ar', sara.auth);
  assert.deepEqual(home.user, { firstName: 'Sara', fullName: 'Sara Ahmed', jobTitle: 'Marketing Manager', avatarUrl: 'https://cdn.test/sara.png', unreadNotifications: 0 });
  assert.deepEqual(home.upcoming, { next: null, pendingPayments: [], count: 0 });
  const reasons = home.recommended.map((e) => [e.id, e.reason.type]);
  assert.deepEqual(reasons, [[aiWeek.id, 'interest'], [expo.id, 'same_job'], [live.id, 'popular'], [summit.id, 'popular'], [far.id, 'popular']]);
  assert.deepEqual(home.recommended[0].reason, { type: 'interest', label: 'يناسب اهتمامك: ذكاء اصطناعي', interest: { id: interest.ai.id, key: 'ai', name: 'ذكاء اصطناعي' } });
  assert.deepEqual(home.recommended[1].reason, { type: 'same_job', label: 'حضره أشخاص بوظيفتك' });
  assert.equal((await data('/v1/home?lang=en', sara.auth)).recommended[0].reason.label, 'Matches your interest: AI');
  assert.deepEqual(home.interests.map((i) => [i.key, i.isMine]), [['ai', true], ['entrepreneurship', false], ['design', false]], 'my interests first');
  assert.ok(!JSON.stringify(home).includes('Mona'), 'the job-title reason names nobody');
});

test('M-08a: a sold-out event says so, `sort=popular` ranks by tickets sold, and the buyer sees `isBooked`', async () => {
  const body = await explore('sort=popular', mona.auth);
  assert.deepEqual(ids(body.data), [expo.id, live.id, summit.id, aiWeek.id, far.id]);
  const card = body.data[0];
  assert.equal(card.seatsRemaining, 0);
  assert.equal(card.soldOut, true);
  assert.equal(card.priceFromMinor, 30000, 'a sold-out event keeps its price');
  assert.equal(card.isBooked, true);
  assert.equal(body.data[1].isBooked, false);
  assert.deepEqual(ids((await data('/v1/home', omar.auth)).trending), [expo.id, live.id, summit.id, aiWeek.id], 'trending: most booked first');
});

test('M-05: Home shows my next event, my unpaid reservation and stops recommending what I booked', async () => {
  // Sara: a business ticket for herself + a standard one for Karim (no account yet); then a pay-later reservation
  const order = await buy(sara, [
    { passTypeId: pass.business.id, quantity: 1, holders: [{ name: 'Sara Ahmed', email: 'sara@disc.test', isSelf: true }] },
    { passTypeId: pass.standard.id, quantity: 1, holders: [{ name: 'Karim Hassan', email: 'karim@disc.test' }] },
  ], { showInAttendeeList: false });
  assert.equal(order.status, 'paid', JSON.stringify(order));
  const reserved = await buy(sara, [{ passTypeId: pass.far.id, quantity: 2 }], { paymentMode: 'pay_later' });
  assert.equal(reserved.status, 'pending', JSON.stringify(reserved));
  await buy(mona, [{ passTypeId: pass.standard.id, quantity: 1 }], { showInAttendeeList: true });

  const home = await data('/v1/home?lang=ar', sara.auth);
  const { next, pendingPayments, count } = home.upcoming;
  assert.equal(next.event.id, summit.id);
  assert.equal(next.event.name, 'قمة رواد المستقبل 2026');
  assert.equal(next.event.isBooked, true);
  assert.equal(next.passName, 'تذكرة أعمال');
  assert.equal(next.ticketId, order.tickets.find((t) => t.isMine).id);
  assert.equal(next.ticketCount, 1, 'Karim’s ticket is not mine');
  const expectedDays = Math.round((Date.parse(localDay(summitStart, 'Africa/Cairo')) - Date.parse(localDay(Date.now(), 'Africa/Cairo'))) / DAY);
  assert.equal(next.daysUntil, expectedDays);
  assert.ok([3, 4].includes(next.daysUntil));
  assert.equal(next.phase, 'upcoming');
  // each reservation carries the event card (cover, date, venue) — M-05 «فعالياتك القادمة · بانتظار الدفع»
  assert.equal(pendingPayments[0].event.id, far.id);
  assert.ok('coverImageUrl' in pendingPayments[0].event && pendingPayments[0].event.startsAt);
  assert.deepEqual(pendingPayments.map(({ event, ...p }) => p), [{ orderId: reserved.id, number: reserved.number, eventId: far.id, eventName: 'ملتقى المستقبل البعيد', ticketCount: 2, paymentDueAt: reserved.paymentDueAt, totalMinor: reserved.totalMinor, currency: 'EGP' }]);
  assert.match(pendingPayments[0].number, /^TX-\d+$/);
  assert.equal(new Date(pendingPayments[0].paymentDueAt).getTime(), new Date(far.startsAt).getTime() - 48 * HOUR);
  assert.equal(count, 2);
  assert.deepEqual(home.recommended.map((e) => [e.id, e.reason.type]), [[aiWeek.id, 'interest'], [expo.id, 'same_job'], [live.id, 'popular']], 'booked and reserved events are gone');

  // a running event comes before a later one
  await buy(sara, [{ passTypeId: pass.live.id, quantity: 1 }]);
  const again = (await data('/v1/home?lang=ar', sara.auth)).upcoming;
  assert.equal(again.next.event.id, live.id);
  assert.deepEqual([again.next.daysUntil, again.next.phase, again.next.passName, again.count], [0, 'live', 'زائر', 3]);

  // a reservation whose deadline passed is no longer offered for payment
  await models.Order.update({ paymentDueAt: new Date(Date.now() - HOUR) }, { where: { id: reserved.id } });
  assert.deepEqual((await data('/v1/home', sara.auth)).upcoming.pendingPayments, []);
  await models.Order.update({ paymentDueAt: reserved.paymentDueAt }, { where: { id: reserved.id } });
});

test('M-05: a ticket booked for my e-mail is in my account as soon as I sign in (OTP sign-in claims it)', async () => {
  const ticket = await models.Ticket.findOne({ where: { eventId: summit.id, holderEmail: 'karim@disc.test' } });
  assert.equal(ticket.holderUserId, null, 'no account yet');
  const karim = await login('karim@disc.test', 'Karim Hassan');
  const linked = await models.Ticket.findByPk(ticket.id);
  assert.equal(linked.holderUserId, karim.user.id, 'linked by the sign-in itself, before any ticket screen is opened');
  let home = await data('/v1/home?lang=ar', karim.auth);
  assert.equal(home.upcoming.next.event.id, summit.id);
  assert.equal(home.upcoming.next.ticketId, ticket.id);
  assert.equal(home.upcoming.next.passName, 'قياسي');
  assert.equal(home.upcoming.count, 1);
  assert.ok(!ids(home.recommended).includes(summit.id));

  // Home links on its own too (a ticket issued while the session was already open on another device)
  await models.Ticket.update({ holderUserId: null }, { where: { id: ticket.id } });
  home = await data('/v1/home', karim.auth);
  assert.equal(home.upcoming.next.ticketId, ticket.id);
  assert.equal((await models.Ticket.findByPk(ticket.id)).holderUserId, karim.user.id);
});

test('M-05: one failing section does not break Home', async () => {
  const original = communityService.suggestedFor;
  communityService.suggestedFor = async () => { throw new Error('boom'); };
  try {
    const home = await data('/v1/home', sara.auth);
    assert.deepEqual(home.communities, []);
    assert.ok(home.trending.length && home.interests.length && home.upcoming.next);
  } finally {
    communityService.suggestedFor = original;
  }
  assert.equal((await data('/v1/home', sara.auth)).communities.length, 2);
});

// ── 03 · Event details ──────────────────────────────────────
test('M-07 / M-02e: the event page for a guest — organizer, schedule, venue, seats, programme, speakers, sponsors, price', async () => {
  const room = await models.Room.create({ eventId: summit.id, venueId: (await models.Venue.create({ eventId: summit.id, name: { en: 'Egypt International Exhibition Center', ar: 'مركز مصر للمعارض الدولية' }, address: { en: 'Fifth Settlement, Cairo', ar: 'التجمع الخامس، القاهرة' }, city: 'Cairo', latitude: '30.0131', longitude: '31.4089', mapUrl: 'https://maps.test/eiec', status: 'published', sortOrder: 1 })).id, name: { en: 'Main Stage', ar: 'المسرح الرئيسي' } });
  await models.Venue.create({ eventId: summit.id, name: { en: 'Secret annex', ar: 'ملحق سري' }, status: 'draft', sortOrder: 0 });
  const session = (title, from, to, status = 'published') => models.Session.create({ eventId: summit.id, roomId: room.id, title, startsAt: new Date(summitStart + from * HOUR), endsAt: new Date(summitStart + to * HOUR), status, publishedAt: status === 'published' ? new Date() : null });
  await session({ en: 'Investor readiness', ar: 'كيف تجهّز شركتك لجولة استثمار' }, 2, 3.5);
  await session({ en: 'Opening', ar: 'افتتاح القمة' }, 0.5, 1.5);
  await session({ en: 'Closing party', ar: 'الحفل الختامي' }, 50, 57);
  await session({ en: 'Unannounced session', ar: 'جلسة غير معلنة' }, -3, 20, 'draft');
  const speaker = (en, ar, status, extra = {}) => models.Speaker.create({ eventId: summit.id, fullName: { en, ar }, title: { en: 'Advisor', ar: 'مستشار' }, company: 'Nile Ventures', status, ...extra });
  for (const [en, ar] of [['Omar Nabil', 'عمر نبيل'], ['Laila Sami', 'ليلى سامي'], ['Karim Hassan', 'كريم حسن'], ['Mona Adel', 'د. منى عادل'], ['Fifth Speaker', 'المتحدث الخامس']]) {
    await speaker(en, ar, 'published', { email: 'private.speaker@disc.test' });
    await tick(5);
  }
  await speaker('Draft Speaker', 'متحدث غير منشور', 'draft');
  const partner = (kind, en, status, tier = null) => models.Partner.create({ eventId: summit.id, kind, name: { en, ar: en }, status, tier, logoUrl: `https://cdn.test/${en.replace(/\s/g, '')}.png` });
  const gold = await partner('sponsor', 'Gold Bank', 'published', 'Gold');
  await partner('sponsor', 'Draft Sponsor', 'draft');
  await partner('exhibitor', 'Booth Co', 'published');

  const e = await data(`/v1/events/${summit.id}?lang=ar`);
  assert.equal(e.name, 'قمة رواد المستقبل 2026');
  assert.deepEqual(e.organizer, { id: orgA.organization.id, name: 'مؤسسة النيل للتنمية', logoUrl: null, verified: false });
  const tz = 'Africa/Cairo';
  assert.deepEqual(e.schedule, {
    days: 3, startsAt: summit.startsAt, endsAt: summit.endsAt, timezone: tz,
    dailyStart: localClock(summitStart + 0.5 * HOUR, tz), dailyEnd: localClock(summitStart + 57 * HOUR, tz),
  }, 'daily hours come from the published sessions (the draft one is ignored)');
  assert.deepEqual(e.venue, { id: e.venue.id, name: 'مركز مصر للمعارض الدولية', address: 'التجمع الخامس، القاهرة', city: 'Cairo', latitude: '30.0131', longitude: '31.4089', mapUrl: 'https://maps.test/eiec' });
  assert.equal(e.venues.length, 1);
  assert.equal(e.venueSummary, 'Egypt Expo Center');
  assert.deepEqual([e.seats.capacity, e.seats.remaining, e.seats.soldOut], [210, 207, false]);
  assert.ok(e.seats.level, 'older seat fields are still there');
  assert.deepEqual(e.priceFrom, { amountMinor: 45000, currency: 'EGP', isFree: false });
  assert.equal(e.priceFromMinor, 45000);

  assert.deepEqual(e.agendaPreview.map((s) => [s.title, s.room.name]), [['افتتاح القمة', 'المسرح الرئيسي'], ['كيف تجهّز شركتك لجولة استثمار', 'المسرح الرئيسي']]);
  assert.ok(e.agendaPreview.every((s) => s.startsAt && s.endsAt && !('inMyAgenda' in s)));
  assert.equal(e.sessionCount, 3);
  assert.deepEqual(e.speakers.map((s) => s.fullName), ['عمر نبيل', 'ليلى سامي', 'كريم حسن', 'د. منى عادل']);
  assert.deepEqual(Object.keys(e.speakers[0]).sort(), ['company', 'fullName', 'id', 'photoUrl', 'role', 'title']);
  assert.equal(e.speakerCount, 5);
  assert.deepEqual(e.sponsors, [{ id: gold.id, name: 'Gold Bank', logoUrl: 'https://cdn.test/GoldBank.png', tier: 'Gold' }]);
  assert.deepEqual(e.interests.map((i) => i.key), ['entrepreneurship']);
  assert.deepEqual(e.volunteering.map((o) => [o.id, o.spotsRemaining]), [[opportunity.id, 18]]);
  assert.equal(e.myBooking, null);
  assert.equal(e.isBooked, null);
  assert.match(e.calendarUrl, new RegExp(`/v1/events/${summit.id}/calendar\\.ics$`));
  assert.match(e.shareUrl, new RegExp(`/events/${summit.slug}$`));
  assert.ok(Array.isArray(e.goals) && Array.isArray(e.tracks) && 'description' in e && 'legal' in e, 'older fields are still there');

  const raw = JSON.stringify(e);
  for (const secret of ['private.speaker@disc.test', 'متحدث غير منشور', 'Draft Sponsor', 'Booth Co', 'ملحق سري', 'جلسة غير معلنة']) assert.ok(!raw.includes(secret), secret);

  // an event without sessions falls back to its own start / end; one without a published venue has `venue: null`
  const plain = await data(`/v1/events/${aiWeek.id}?lang=en`);
  assert.deepEqual([plain.schedule.days >= 1, plain.schedule.dailyStart, plain.venue, plain.agendaPreview, plain.speakers, plain.sponsors, plain.volunteering], [true, localClock(aiWeek.startsAt, tz), null, [], [], [], []]);
  assert.deepEqual(plain.priceFrom, { amountMinor: 0, currency: 'EGP', isFree: true });
  assert.deepEqual([plain.seats.capacity, plain.seats.remaining, plain.seats.soldOut], [null, null, false]);
  const sold = await data(`/v1/events/${expo.id}`);
  assert.deepEqual([sold.seats.capacity, sold.seats.remaining, sold.seats.soldOut, sold.soldOut], [2, 0, true, true]);

  for (const id of [draft.id, hidden.id, lonelyDraft.id, uid(), 'nope']) {
    assert.equal((await get(`/v1/events/${id}`)).status, 404, id);
    assert.equal((await get(`/v1/events/${id}`, sara.auth)).status, 404, id);
  }
});

test('M-07: «حجز 3 أشخاص» — the preview shows a letter and a photo of listed people only; the list opens after booking', async () => {
  const guest = await data(`/v1/events/${summit.id}?lang=ar`);
  assert.equal(guest.attendees.bookedCount, 3, 'Sara, Karim, Mona');
  assert.deepEqual(guest.attendees.preview, [{ initial: 'M', avatarUrl: null }], 'only Mona agreed to be listed');
  assert.equal(guest.attendees.listAvailable, false);
  const raw = JSON.stringify(guest);
  for (const secret of ['Mona Adel', 'Sara Ahmed', 'Karim Hassan', 'mona@disc.test', 'sara@disc.test', 'karim@disc.test', mona.user.id, sara.user.id]) assert.ok(!raw.includes(secret), secret);

  // Sara turns her visibility on for this event: she appears (photo first), still without a name
  const visible = await api().put('/v1/me/visibility').set(sara.auth).send({ events: [{ eventId: summit.id, visible: true }] });
  assert.equal(visible.status, 200, JSON.stringify(visible.body));
  assert.deepEqual((await data(`/v1/events/${summit.id}`)).attendees.preview, [{ initial: 'S', avatarUrl: 'https://cdn.test/sara.png' }, { initial: 'M', avatarUrl: null }]);
  // the master switch hides her again
  await api().put('/v1/me/visibility').set(mona.auth).send({ attendeeListVisible: false });
  clearCaches();
  assert.deepEqual((await data(`/v1/events/${summit.id}`)).attendees.preview, [{ initial: 'S', avatarUrl: 'https://cdn.test/sara.png' }]);
  await api().put('/v1/me/visibility').set(mona.auth).send({ attendeeListVisible: true });
  clearCaches();

  assert.equal((await data(`/v1/events/${summit.id}`, omar.auth)).attendees.listAvailable, false);
  assert.equal((await data(`/v1/events/${summit.id}`, sara.auth)).attendees.listAvailable, true);
});

test('M-07: `myBooking` drives the button — ticket, unpaid reservation, nothing', async () => {
  const mine = await data(`/v1/events/${summit.id}`, sara.auth);
  const ticket = await models.Ticket.findOne({ where: { eventId: summit.id, holderEmail: 'sara@disc.test' } });
  assert.deepEqual(mine.myBooking, { hasTicket: true, ticketIds: [ticket.id], pendingOrder: null, isVolunteer: false });
  assert.equal(mine.isBooked, true);

  const reserved = await models.Order.findOne({ where: { eventId: far.id, status: 'pending' } });
  const pending = await data(`/v1/events/${far.id}`, sara.auth);
  assert.deepEqual(pending.myBooking, { hasTicket: false, ticketIds: [], pendingOrder: { id: reserved.id, number: `TX-${reserved.orderNumber}`, paymentDueAt: reserved.paymentDueAt.toISOString() }, isVolunteer: false });
  assert.equal(pending.isBooked, false, 'a reservation is not a ticket yet');
  assert.equal(pending.seats.remaining, 98, 'reserved seats are held');

  assert.deepEqual((await data(`/v1/events/${far.id}`, omar.auth)).myBooking, { hasTicket: false, ticketIds: [], pendingOrder: null, isVolunteer: false }, 'another person’s reservation is not mine');

  // an accepted volunteer
  const role = await models.VolunteerRole.findOne({ where: { opportunityId: opportunity.id } });
  const applied = await api().post(`/v1/volunteer-opportunities/${opportunity.id}/applications`).set(omar.auth).send({ phone: '+20 100 123 4567', roleId: role.id, consent: true });
  assert.equal(applied.status, 201, JSON.stringify(applied.body));
  const accepted = await api().post(adm(summit.id, `/volunteer-applications/${applied.body.data.id}/accept`)).set(orgA.owner.auth).send({});
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  const volunteer = await data(`/v1/events/${summit.id}`, omar.auth);
  assert.deepEqual(volunteer.myBooking, { hasTicket: false, ticketIds: [], pendingOrder: null, isVolunteer: true });
  assert.equal(volunteer.attendees.listAvailable, true, 'volunteers enter the event space');
});

test('M-07 «أضف إلى التقويم»: calendar.ics is a valid public iCalendar file', async () => {
  const res = await api().get(`/v1/events/${summit.id}/calendar.ics?lang=ar`);
  assert.equal(res.status, 200);
  assert.equal(res.headers['content-type'], 'text/calendar; charset=utf-8');
  assert.equal(res.headers['content-disposition'], `attachment; filename="${summit.slug}.ics"`);
  const { text } = res;
  assert.ok(text.endsWith('\r\n'));
  assert.ok(!/[^\r]\n/.test(text), 'CRLF line endings only');
  const physical = text.split('\r\n').slice(0, -1);
  assert.ok(physical.every((line) => Buffer.byteLength(line, 'utf8') <= 75), 'lines are folded at 75 octets');
  const lines = text.replace(/\r\n /g, '').split('\r\n').filter(Boolean); // unfolded
  const value = (name) => { const line = lines.find((l) => l.startsWith(`${name}:`)); return line ? line.slice(name.length + 1) : undefined; };
  const stamp = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').replace('.000', '');
  assert.deepEqual([lines[0], lines[1], lines.at(-1)], ['BEGIN:VCALENDAR', 'VERSION:2.0', 'END:VCALENDAR']);
  assert.ok(value('PRODID'));
  assert.equal(lines.filter((l) => l === 'BEGIN:VEVENT').length, 1);
  assert.ok(lines.indexOf('END:VEVENT') > lines.indexOf('BEGIN:VEVENT'));
  assert.equal(value('UID'), `event-${summit.id}@tx-events`);
  assert.match(value('DTSTAMP'), /^\d{8}T\d{6}Z$/);
  assert.equal(value('DTSTART'), stamp(summitStart));
  assert.equal(value('DTEND'), stamp(summitStart + 2 * DAY + 9 * HOUR));
  assert.equal(value('SUMMARY'), 'قمة رواد المستقبل 2026');
  assert.equal(value('LOCATION'), 'مركز مصر للمعارض الدولية\\, التجمع الخامس، القاهرة\\, Cairo', 'the published venue, commas escaped');
  assert.equal(value('DESCRIPTION'), 'ثلاثة أيام تجمع رواد الأعمال');
  assert.match(value('URL'), new RegExp(`/events/${summit.slug}$`));
  const english = await api().get(`/v1/events/${summit.id}/calendar.ics?lang=en`);
  assert.ok(english.text.includes('SUMMARY:Future Founders Summit 2026\r\n'));
  assert.ok(english.text.includes('DESCRIPTION:Three days\\, founders\\; and investors\r\n'), 'TEXT values are escaped');

  for (const id of [draft.id, hidden.id, uid(), 'nope']) assert.equal((await api().get(`/v1/events/${id}/calendar.ics`)).status, 404, id);

  // the builder itself: escaping and folding (RFC 5545 §3.1, §3.3.11)
  assert.equal(escapeText('a\\b; c, d\r\ne\nf'), 'a\\\\b\\; c\\, d\\ne\\nf');
  const long = fold(`SUMMARY:${'ق'.repeat(100)}`).split('\r\n');
  assert.ok(long.length > 1 && long.every((l) => Buffer.byteLength(l, 'utf8') <= 75) && long.slice(1).every((l) => l.startsWith(' ')));
  assert.equal(long.join('').replace(/ /g, ''), `SUMMARY:${'ق'.repeat(100)}`, 'no character is split');
  const file = buildEventCalendar({ uid: 'x@y', startsAt: '2026-03-12T07:00:00Z', endsAt: '2026-03-14T16:00:00Z', summary: 'A, B', now: new Date('2026-01-01T00:00:00Z') });
  assert.ok(file.includes('DTSTAMP:20260101T000000Z\r\nDTSTART:20260312T070000Z\r\nDTEND:20260314T160000Z\r\nSUMMARY:A\\, B\r\n'));
  assert.ok(!file.includes('LOCATION') && !file.includes('DESCRIPTION'), 'empty properties are left out');
});

// ── 03 · Interest page ──────────────────────────────────────
test('M-08d: the interest page — «1 فعالية قادمة · 2 مجتمعات» and the related community, by key or id', async () => {
  const page = await data('/v1/interests/ai?lang=ar');
  assert.deepEqual(page, {
    id: interest.ai.id, key: 'ai', name: 'ذكاء اصطناعي', icon: null, imageUrl: null,
    eventCount: 1, communityCount: 2,
    relatedCommunity: { id: community.id, name: 'الذكاء الاصطناعي في المنطقة', imageUrl: null, memberCount: 12400, official: true, isMember: false },
    isMine: false,
  }, 'the hidden / draft events and the archived community are not counted');
  assert.equal((await data(`/v1/interests/${interest.ai.id}?lang=en`)).name, 'AI');
  assert.equal((await data('/v1/interests/AI')).key, 'ai', 'keys are case-insensitive');

  const saras = await data('/v1/interests/ai', sara.auth);
  assert.deepEqual([saras.isMine, saras.relatedCommunity.isMember], [true, false]);
  const joined = await api().post(`/v1/communities/${community.id}/join`).set(sara.auth);
  assert.ok([200, 201].includes(joined.status), JSON.stringify(joined.body));
  assert.equal((await data('/v1/interests/ai', sara.auth)).relatedCommunity.isMember, true);
  assert.equal((await data('/v1/interests/ai', omar.auth)).isMine, false);

  const lonely = await data('/v1/interests/design');
  assert.deepEqual([lonely.eventCount, lonely.communityCount, lonely.relatedCommunity], [1, 0, null]);
  for (const missing of ['nope', 'retired', uid()]) assert.equal((await get(`/v1/interests/${missing}`)).status, 404, missing);
  // the list next to it still works
  assert.equal((await data('/v1/interests')).length, 3);
  assert.deepEqual(ids((await explore('interest=ai')).data), [aiWeek.id]);
});

// ── 03 · Organizer profile ──────────────────────────────────
test('M-08e: the owner edits the public profile; «جهة منظّمة موثّقة» is set by the platform admin only', async () => {
  const orgUrl = `/v1/organizations/${orgA.organization.id}`;
  let res = await api().patch(orgUrl).set(orgA.owner.auth).send({
    about: { ar: 'مؤسسة غير ربحية تنظّم فعاليات مجتمعية منذ 2015.', en: 'A non-profit running community events since 2015.' },
    logoUrl: 'https://cdn.test/nile.png', city: 'Cairo', foundedYear: 2015, verified: true,
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual([res.body.data.city, res.body.data.foundedYear, res.body.data.logoUrl, res.body.data.verified], ['Cairo', 2015, 'https://cdn.test/nile.png', false], 'the owner cannot verify herself');
  assert.equal((await models.Organization.findByPk(orgA.organization.id)).verified, false);
  assert.equal((await api().patch(orgUrl).set(orgA.owner.auth).send({ foundedYear: 1200 })).status, 422);
  assert.equal((await api().patch(orgUrl).set(orgA.owner.auth).send({ logoUrl: 'javascript:alert(1)' })).status, 422);
  assert.equal((await api().patch(orgUrl).set(orgB.owner.auth).send({ city: 'Hacked' })).status, 404, 'another tenant');
  assert.equal((await api().patch(`/v1/platform/organizations/${orgA.organization.id}`).set(orgA.owner.auth).send({ verified: true })).status, 403);

  res = await api().patch(`/v1/platform/organizations/${orgA.organization.id}`).set(admin.auth).send({ verified: true });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.verified, true);
  const log = await models.AuditEvent.findOne({ where: { action: 'organization.updated', objectId: orgA.organization.id }, order: [['createdAt', 'DESC']] });
  assert.deepEqual([log.before.verified, log.after.verified], [false, true]);
  // a later owner edit does not reset the badge
  res = await api().patch(orgUrl).set(orgA.owner.auth).send({ city: 'Cairo' });
  assert.equal(res.body.data.verified, true);
});

test('M-08e: the organizer profile — badge, about, stats, open volunteer opportunities, upcoming events; nothing hidden leaks', async () => {
  const p = await data(`/v1/organizers/${orgA.organization.id}?lang=ar`);
  assert.deepEqual({ ...p, volunteering: undefined, upcomingEvents: undefined }, {
    id: orgA.organization.id, name: 'مؤسسة النيل للتنمية', logoUrl: 'https://cdn.test/nile.png', verified: true, city: 'Cairo',
    about: 'مؤسسة غير ربحية تنظّم فعاليات مجتمعية منذ 2015.', foundedYear: 2015,
    stats: { attendees: 6, volunteerOpportunities: 1, eventsOrganized: 3 },
    volunteering: undefined, upcomingEvents: undefined,
  }, 'attendees = valid tickets of its visible events (expo 2 + summit 3 + live 1); the draft is not an organized event');
  assert.deepEqual(p.volunteering.map((o) => [o.id, o.organizer.verified]), [[opportunity.id, true]]);
  assert.deepEqual(ids(p.upcomingEvents), [live.id, summit.id, expo.id]);
  assert.ok(p.upcomingEvents.every((e) => e.organizer.id === orgA.organization.id && e.isBooked === null));
  const raw = JSON.stringify(p);
  assert.ok(!raw.includes(draft.id) && !raw.includes('مسودة سرية') && !raw.includes('owner.a@disc.test') && !raw.includes('defaults'));
  assert.equal((await data(`/v1/organizers/${orgA.organization.id}?lang=en`)).name, 'Nile Development Foundation');
  const saras = await data(`/v1/organizers/${orgA.organization.id}`, sara.auth);
  assert.deepEqual(saras.upcomingEvents.map((e) => e.isBooked), [true, true, false]);

  // past events count as organized but are not «upcoming»
  await models.Event.update({ startsAt: new Date(Date.now() - 3 * DAY), endsAt: new Date(Date.now() - 2 * DAY) }, { where: { id: live.id } });
  const later = await data(`/v1/organizers/${orgA.organization.id}`);
  assert.deepEqual([ids(later.upcomingEvents), later.stats.eventsOrganized], [[summit.id, expo.id], 3]);

  // Org B: its hidden event is neither listed nor counted
  const b = await data(`/v1/organizers/${orgB.organization.id}`);
  assert.deepEqual([ids(b.upcomingEvents), b.stats, b.verified, b.about, b.volunteering], [[aiWeek.id, far.id], { attendees: 0, volunteerOpportunities: 0, eventsOrganized: 2 }, false, null, []]);

  // not an organizer for the app: only a draft · unknown · malformed · disabled
  for (const id of [orgC.organization.id, uid(), 'nope']) assert.equal((await get(`/v1/organizers/${id}`)).status, 404, id);
  const disabled = await api().patch(`/v1/platform/organizations/${orgB.organization.id}`).set(admin.auth).send({ status: 'disabled' });
  assert.equal(disabled.status, 200, JSON.stringify(disabled.body));
  assert.equal((await get(`/v1/organizers/${orgB.organization.id}`)).status, 404);
});
