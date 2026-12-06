'use strict';

/**
 * Mobile v3 · section 06 «مساحة الفعالية» — screens M-11a … M-11h (docs/MOBILE_APP.md).
 * The event is live: it started 24 h ago, so "now", "next" and the day counter are real.
 */
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const h = require('./helpers');
const { localDate } = require('../src/modules/agenda/schedule');

const { models } = h;
const H = 3_600_000;
const TZ = 'Africa/Cairo';

let admin; let org; let other; let owner;
let event; let eventB; let eventPast;
let business; let standard; let passB;
let venue; let mainStage; let room4; let room2;
let keynoteType; let workshopType; let track;
let live; let liveOther; let nextUp; let clashA; let clashB; let dayThree; let draft;
let karim; let laila;
let interests;
let me; let rana; let youssef; let nadine; let ahmed; let hidden; let noConsent; let refunded; let outsider; let stranger;
let seq = 0;

const T0 = Date.now();
const at = (hours) => new Date(T0 + hours * H);
const pub = (path, ev = event) => `/v1/events/${ev.id}${path}`;
const adm = (path, ev = event) => `/v1/admin/events/${ev.id}${path}`;
const get = (u, path, ev = event) => h.api().get(pub(path, ev)).set(u.auth);

/** An attendee account; `ticket` = status of their ticket (null = none), `consent` = attendee_list consent (null = never asked). */
async function person(fullName, { ev = event, pass = business, ticket = 'active', consent = true, visible = true, headline = null, company = null, picks = [], bio = null } = {}) {
  seq += 1;
  const email = `p${seq}@space.test`;
  const login = await h.attendeeLogin(email);
  const user = await models.User.findOne({ where: { email } });
  await user.update({ fullName, headline, company, bio, phone: `+20100000${seq}`, attendeeListVisible: visible });
  const p = { id: user.id, fullName, email, auth: login.auth };
  if (ticket) await giveTicket(p, ev, pass, ticket);
  if (consent !== null) await setConsent(p, ev, consent);
  for (const key of picks) await models.UserInterest.create({ userId: user.id, interestId: interests[key].id });
  return p;
}

async function giveTicket(p, ev, pass, status = 'active') {
  seq += 1;
  const order = await models.Order.create({ eventId: ev.id, orderNumber: 20000 + seq, buyerUserId: p.id, status: 'paid' });
  return models.Ticket.create({ eventId: ev.id, orderId: order.id, passTypeId: pass.id, holderUserId: p.id, publicCode: `TKT-SP${seq}`, qrToken: crypto.randomBytes(24).toString('hex'), status });
}

async function setConsent(p, ev, granted) {
  await models.ConsentRecord.update({ isCurrent: false }, { where: { userId: p.id, eventId: ev.id, purpose: 'attendee_list' } });
  await models.ConsentRecord.create({ userId: p.id, eventId: ev.id, purpose: 'attendee_list', granted, isCurrent: true });
}

const session = (title, fromH, toH, extra = {}) => models.Session.create({
  eventId: event.id, title: { en: title, ar: `${title} (ع)` }, description: { en: `About ${title}` }, startsAt: at(fromH), endsAt: at(toH),
  status: 'published', publishedAt: new Date(), accessGroup: 'all', ...extra,
});

const speaker = (en, title, company, ev = event, status = 'published') => models.Speaker.create({ eventId: ev.id, fullName: { en, ar: `${en} ع` }, title: { en: title }, company, email: `${en.split(' ')[0].toLowerCase()}@speakers.test`, photoUrl: `https://cdn.test/${en.split(' ')[0]}.jpg`, status });

before(async () => {
  await h.resetDb();
  await h.createPlatformAdmin();
  admin = await h.staffLogin('root@tx.test');
  org = await h.createOrgWithOwner(admin.auth, { name: 'Space Org', ownerEmail: 'owner@space.test' });
  other = await h.createOrgWithOwner(admin.auth, { name: 'Other Org', ownerEmail: 'owner2@space.test' });
  owner = org.owner;

  event = await h.createEvent(owner.auth, { name: { en: 'Future Founders Summit 2026', ar: 'قمة رواد المستقبل 2026' }, timezone: TZ });
  eventB = await h.createEvent(other.owner.auth, { name: { en: 'Other Expo', ar: 'معرض آخر' } });
  eventPast = await h.createEvent(owner.auth, { name: { en: 'Cairo AI Week 2025', ar: 'أسبوع القاهرة للذكاء الاصطناعي 2025' }, city: 'Cairo' });
  await models.Event.update({ status: 'open', startsAt: at(-24), endsAt: at(48) }, { where: { id: event.id } });
  await models.Event.update({ status: 'open' }, { where: { id: eventB.id } });
  await models.Event.update({ status: 'closed', startsAt: at(-24 * 200), endsAt: at(-24 * 198) }, { where: { id: eventPast.id } });
  event = await models.Event.findByPk(event.id);
  eventB = await models.Event.findByPk(eventB.id);

  business = await models.PassType.create({ eventId: event.id, key: 'business', name: { en: 'Business', ar: 'أعمال' }, status: 'on_sale', ...(models.PassType.rawAttributes.gate ? { gate: 'A' } : {}) });
  standard = await models.PassType.create({ eventId: event.id, key: 'standard', name: { en: 'Standard', ar: 'عادية' }, status: 'on_sale' });
  passB = await models.PassType.create({ eventId: eventB.id, key: 'business', name: { en: 'Business' }, status: 'on_sale' });
  const pastPass = await models.PassType.create({ eventId: eventPast.id, key: 'visitor', name: { en: 'Visitor' }, status: 'on_sale' });
  for (const p of [business, standard]) await models.EntitlementRule.create({ eventId: event.id, passTypeId: p.id, subjectType: 'session_group', subjectKey: 'all', access: 'included' });

  // venue with gates + rooms with walking times, through the organizer API (EV-001 + the M-11f additions)
  const vRes = await h.api().post(adm('/venues')).set(owner.auth).send({
    name: { en: 'Egypt International Exhibition Center', ar: 'مركز مصر للمعارض الدولية' }, status: 'published', floors: 2,
    gates: [{ code: 'A', name: { en: 'Gate A', ar: 'البوابة A' }, floorLabel: 'Ground' }, { code: 'B', name: { en: 'Gate B', ar: 'البوابة B' }, floorLabel: 'Ground' }],
  });
  assert.equal(vRes.status, 201, JSON.stringify(vRes.body));
  venue = vRes.body.data;
  const zone = await models.VenueZone.create({ eventId: event.id, venueId: venue.id, code: 'Z1', name: { en: 'Hall 1', ar: 'الصالة 1' }, floor: 'Ground' });
  const mkRoom = async (body) => {
    const res = await h.api().post(adm('/rooms')).set(owner.auth).send({ venueId: venue.id, ...body });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.data;
  };
  mainStage = await mkRoom({ name: { en: 'Main Stage', ar: 'المسرح الرئيسي' }, zoneId: zone.id, capacity: 800, walkingMinutesFromGate: { A: 2, B: 5 } });
  room4 = await mkRoom({ name: { en: 'Room 4', ar: 'القاعة 4' }, floorLabel: 'Ground', capacity: 60, walkingMinutesFromGate: { A: 3, B: 1 } });
  room2 = await mkRoom({ name: { en: 'Room 2', ar: 'القاعة 2' }, floorLabel: 'Level 1', capacity: 40 });
  // a draft venue and another event's venue must never show up
  const draftVenue = await models.Venue.create({ eventId: event.id, name: { en: 'Draft Annex' }, status: 'draft' });
  await models.Room.create({ eventId: event.id, venueId: draftVenue.id, name: { en: 'Hidden room' } });
  const venueB = await models.Venue.create({ eventId: eventB.id, name: { en: 'B Center' }, status: 'published', gates: [{ code: 'X', name: { en: 'Gate X' } }] });
  await models.Room.create({ eventId: eventB.id, venueId: venueB.id, name: { en: 'B Room' } });

  keynoteType = await models.SessionType.findOne({ where: { eventId: event.id, key: 'keynote' } }) || await models.SessionType.create({ eventId: event.id, key: 'keynote', name: { en: 'Keynote', ar: 'كلمة' } });
  workshopType = await models.SessionType.findOne({ where: { eventId: event.id, key: 'workshop' } }) || await models.SessionType.create({ eventId: event.id, key: 'workshop', name: { en: 'Workshop', ar: 'ورشة' } });
  track = await models.Track.create({ eventId: event.id, name: { en: 'Funding', ar: 'تمويل' } });

  karim = await speaker('Karim Hassan', 'Startup founder', 'Nile Ventures');
  laila = await speaker('Laila Samy', 'Product manager', 'Cairo Tech Hub');
  await speaker('Draft Dan', 'Ghost', 'Nile Ventures', event, 'draft');
  await speaker('Bea Other', 'CEO', 'Nile Ventures', eventB);

  live = await session('Summit opening', -0.5, 0.5, { roomId: mainStage.id, sessionTypeId: keynoteType.id });
  liveOther = await session('Parallel live talk', -0.75, 0.25, { roomId: room2.id });
  nextUp = await session('Get ready for a funding round', 1, 2, { roomId: room4.id, sessionTypeId: workshopType.id, trackId: track.id });
  clashA = await session('Investors speak frankly', 3, 4, { roomId: mainStage.id });
  clashB = await session('Building your first team', 3, 3.75, { roomId: room2.id, sessionTypeId: workshopType.id });
  dayThree = await session('Closing day workshop', 40, 41, { roomId: room4.id, sessionTypeId: workshopType.id });
  draft = await session('Unannounced', 5, 6, { status: 'draft', publishedAt: null });
  const cancelled = await session('Cancelled talk', 6, 7, { status: 'cancelled', cancelReason: 'Speaker ill' });
  const link = (s, sp, sortOrder = 0) => models.SessionSpeaker.create({ sessionId: s.id, speakerId: sp.id, sortOrder });
  await link(live, karim);
  await link(nextUp, karim);
  await link(nextUp, laila, 1);
  await link(draft, laila);
  await link(cancelled, laila);

  interests = {};
  for (const [key, en, ar] of [['education', 'Education', 'تعليم'], ['entrepreneurship', 'Entrepreneurship', 'ريادة أعمال'], ['marketing', 'Marketing', 'تسويق'], ['ai', 'AI', 'ذكاء اصطناعي'], ['investment', 'Investment', 'استثمار']]) {
    interests[key] = await models.Interest.create({ key, name: { en, ar } });
  }

  me = await person('Mona Adel', { headline: 'Growth lead', company: 'Delta Capital', picks: ['entrepreneurship', 'marketing', 'ai', 'investment'] });
  rana = await person('Rana Magdy', { headline: 'Digital marketing', company: 'Delta Expo', picks: ['entrepreneurship', 'marketing', 'ai'], pass: standard });
  youssef = await person('Youssef Kamal', { headline: 'Partner', company: 'Transformix', picks: ['marketing', 'education'] });
  nadine = await person('Nadine Fouad', { headline: 'Founder & CEO', company: 'Future Labs', bio: 'Building a learning platform for kids.', picks: ['education', 'entrepreneurship', 'marketing', 'ai', 'investment'] });
  ahmed = await person('Ahmed Samir', { headline: 'growth lead ', company: 'Cairo Tech Hub', ticket: 'checked_in' });
  hidden = await person('Hala Hidden', { visible: false, picks: ['marketing', 'ai'] });
  noConsent = await person('Nour Noconsent', { consent: false, picks: ['marketing', 'ai'] });
  await person('Nabil Neverasked', { consent: null });
  refunded = await person('Rami Refunded', { ticket: 'refunded', picks: ['marketing', 'ai'] });
  outsider = await person('Omar Outsider', { ev: eventB, pass: passB, headline: 'Growth lead', picks: ['marketing', 'ai', 'investment'] });
  stranger = await person('Sara Stranger', { ticket: null, consent: null });

  // Nadine attended an older public event; her ticket for a hidden event must not leak
  await giveTicket(nadine, eventPast, pastPass, 'checked_in');
  await giveTicket(nadine, eventB, passB, 'active'); // booked but not attended → not listed
});

// ── M-11a ───────────────────────────────────────────────────
test('M-11a: the event space is locked without an active ticket (403 EVENT_SPACE_LOCKED)', async () => {
  assert.equal((await h.api().get(pub('/space'))).status, 401);
  for (const u of [stranger, refunded, outsider]) {
    const res = await get(u, '/space');
    assert.equal(res.status, 403, u.fullName);
    assert.equal(res.body.error.code, 'EVENT_SPACE_LOCKED');
  }
  const pending = await person('Pia Pending', { ticket: 'pending', consent: null });
  assert.equal((await get(pending, '/space')).body.error.code, 'EVENT_SPACE_LOCKED');
  // the attendee endpoints share the same lock
  for (const path of ['/attendees', '/attendees/suggested', `/attendees/${rana.id}`]) assert.equal((await get(stranger, path)).body.error.code, 'EVENT_SPACE_LOCKED', path);
  // unknown / draft events stay 404
  assert.equal((await h.api().get('/v1/events/00000000-0000-4000-8000-000000000000/space').set(me.auth)).status, 404);
  assert.equal((await get(me, '/space')).status, 200);
  assert.equal((await get(ahmed, '/space')).status, 200); // checked-in ticket
});

test('M-11a: an accepted volunteer enters without a ticket and carries isVolunteer', { skip: !models.VolunteerApplication && 'volunteering module not present' }, async () => {
  const vol = await person('Tarek Mansour', { ticket: null, headline: 'Angel investor', company: 'Alex Angels Network' });
  assert.equal((await get(vol, '/space')).status, 403);
  const opp = await models.VolunteerOpportunity.create({ eventId: event.id, organizationId: event.organizationId, title: { en: 'Volunteers' }, status: 'open', shiftStartsAt: at(-1), shiftEndsAt: at(8), applicationDeadline: at(-30) });
  const role = await models.VolunteerRole.create({ eventId: event.id, opportunityId: opp.id, name: { en: 'Registration desk' }, capacity: 5 });
  const application = await models.VolunteerApplication.create({ eventId: event.id, opportunityId: opp.id, roleId: role.id, userId: vol.id, status: 'submitted' });
  assert.equal((await get(vol, '/space')).status, 403, 'a submitted application does not open the space');
  await application.update({ status: 'accepted' });

  const res = await get(vol, '/space');
  assert.equal(res.status, 200);
  assert.equal(res.body.data.isVolunteer, true);
  assert.equal(res.body.data.myTicket, null);
  assert.equal(res.body.data.ticketShortcut, null);

  const list = await get(me, '/attendees?q=tarek');
  assert.equal(list.body.data.length, 1);
  assert.equal(list.body.data[0].isVolunteer, true);
  assert.equal((await get(me, `/attendees/${vol.id}`)).body.data.isVolunteer, true);
  assert.equal((await get(me, '/attendees?q=rana')).body.data[0].isVolunteer, false);
});

test('M-11a: overview — ticket, day counter, now / next in my agenda, tiles', async () => {
  for (const s of [nextUp, dayThree]) assert.equal((await h.api().post('/v1/me/agenda').set(me.auth).send({ sessionId: s.id })).status, 201);

  const res = await get(me, '/space?lang=ar');
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const d = res.body.data;
  assert.deepEqual(d.event, { id: event.id, name: 'قمة رواد المستقبل 2026', venueName: 'مركز مصر للمعارض الدولية', city: 'Cairo', coverImageUrl: null, startsAt: event.startsAt.toISOString(), endsAt: event.endsAt.toISOString(), timezone: TZ });
  const ticket = await models.Ticket.findOne({ where: { holderUserId: me.id, eventId: event.id } });
  const gate = models.PassType.rawAttributes.gate ? 'A' : null;
  assert.deepEqual(d.myTicket, { ticketId: ticket.id, passName: 'أعمال', gate });
  assert.deepEqual(d.ticketShortcut, { ticketId: ticket.id, gate });
  assert.equal(d.isVolunteer, false);
  assert.ok(!JSON.stringify(res.body).includes(ticket.qrToken), 'the QR token is never part of the overview');

  // «اليوم 2 من 4» — computed here independently, in the event timezone
  const dayNumber = (iso) => Date.parse(`${localDate(iso, TZ)}T00:00:00Z`) / 86_400_000;
  assert.deepEqual(d.day, { index: dayNumber(new Date()) - dayNumber(event.startsAt) + 1, total: dayNumber(event.endsAt) - dayNumber(event.startsAt) + 1, phase: 'live' });
  assert.ok(d.day.index >= 2);

  // nothing of mine is running, so the earliest running session is shown
  assert.equal(d.now.id, liveOther.id);
  assert.equal(d.now.inMyAgenda, false);
  assert.equal(d.now.isLive, true);
  assert.equal(d.nextInMyAgenda.id, nextUp.id);
  assert.equal(d.nextInMyAgenda.title, 'Get ready for a funding round (ع)');
  assert.equal(d.nextInMyAgenda.room.name, 'القاعة 4');
  assert.equal(d.nextInMyAgenda.type.name, workshopType.name.ar);

  const listed = await get(me, '/attendees');
  assert.deepEqual(d.tiles, { speakers: 2, myAgendaSessions: 2, sessions: 6, groupUnread: d.tiles.groupUnread, attendees: listed.body.total, rooms: 3 });
  assert.equal(typeof d.tiles.groupUnread, 'number');
  assert.ok(d.groupId === null || typeof d.groupId === 'string');

  // a running session from my agenda wins «الآن», with its room and end time
  await models.SavedSession.create({ userId: me.id, eventId: event.id, sessionId: live.id });
  const mine = (await get(me, '/space')).body.data;
  assert.equal(mine.now.id, live.id);
  assert.equal(mine.now.inMyAgenda, true);
  assert.equal(mine.now.room.name, 'Main Stage');
  assert.equal(mine.now.room.floor, 'Ground');
  assert.equal(mine.now.endsAt, live.endsAt.toISOString());
  assert.equal(mine.nextInMyAgenda.id, nextUp.id);
  assert.equal(mine.tiles.myAgendaSessions, 3);

  // someone with an empty agenda
  const empty = (await get(rana, '/space')).body.data;
  assert.equal(empty.nextInMyAgenda, null);
  assert.equal(empty.myTicket.passName, 'Standard');
  assert.equal(empty.myTicket.gate, null);
  assert.equal(empty.tiles.myAgendaSessions, 0);
});

test('M-11a: day counter before and after the event', async () => {
  const { dayInfo } = require('../src/modules/agenda/space.service');
  const ev = { startsAt: new Date('2026-03-12T07:00:00Z'), endsAt: new Date('2026-03-14T16:00:00Z'), timezone: TZ };
  assert.deepEqual(dayInfo(ev, new Date('2026-03-11T20:00:00Z')), { index: 0, total: 3, phase: 'before' });
  assert.deepEqual(dayInfo(ev, new Date('2026-03-12T08:00:00Z')), { index: 1, total: 3, phase: 'live' });
  assert.deepEqual(dayInfo(ev, new Date('2026-03-13T23:30:00Z')), { index: 3, total: 3, phase: 'live' }); // already 14 March in Cairo
  assert.deepEqual(dayInfo(ev, new Date('2026-03-15T08:00:00Z')), { index: 3, total: 3, phase: 'after' });
});

// ── M-11b ───────────────────────────────────────────────────
test('M-11b: agenda — live flag, my-agenda flag, day / track / type filters, speaker avatars, ETag kept', async () => {
  const all = await get(me, '/agenda');
  assert.equal(all.status, 200);
  assert.ok(all.headers.etag);
  assert.equal((await get(me, '/agenda').set('If-None-Match', all.headers.etag)).status, 304);
  const by = (id) => all.body.data.find((s) => s.id === id);
  assert.ok(!by(draft.id), 'drafts are never listed');
  assert.equal(by(live.id).isLive, true);
  assert.equal(by(nextUp.id).isLive, false);
  assert.equal(by(nextUp.id).inMyAgenda, true);
  assert.equal(by(clashA.id).inMyAgenda, false);
  assert.equal(by(nextUp.id).type.name, workshopType.name.en);
  assert.equal(by(nextUp.id).room.name, 'Room 4');
  assert.equal(by(nextUp.id).startsAt, nextUp.startsAt.toISOString());
  assert.equal(by(nextUp.id).endsAt, nextUp.endsAt.toISOString());
  assert.deepEqual(by(nextUp.id).speakers.map((s) => [s.id, s.fullName, s.photoUrl]), [[karim.id, 'Karim Hassan', 'https://cdn.test/Karim.jpg'], [laila.id, 'Laila Samy', 'https://cdn.test/Laila.jpg']]);

  // day chips (1-based, event timezone)
  const dayOf = (s) => (Date.parse(`${localDate(s.startsAt, TZ)}T00:00:00Z`) - Date.parse(`${localDate(event.startsAt, TZ)}T00:00:00Z`)) / 86_400_000 + 1;
  const days = new Map();
  for (const s of all.body.data) days.set(dayOf(s), [...(days.get(dayOf(s)) || []), s.id]);
  for (const [day, ids] of days) assert.deepEqual((await get(me, `/agenda?day=${day}`)).body.data.map((s) => s.id), ids, `day ${day}`);
  assert.ok(days.size >= 2);
  assert.deepEqual((await get(me, '/agenda?day=30')).body.data, []);
  assert.equal((await get(me, '/agenda?day=0')).status, 422);

  assert.deepEqual((await get(me, `/agenda?typeId=${workshopType.id}`)).body.data.map((s) => s.id).sort(), [nextUp.id, clashB.id, dayThree.id].sort());
  assert.deepEqual((await get(me, `/agenda?trackId=${track.id}`)).body.data.map((s) => s.id), [nextUp.id]);
  assert.deepEqual((await get(me, `/agenda?typeId=${workshopType.id}&day=${dayOf(dayThree)}`)).body.data.map((s) => s.id).filter((id) => id === dayThree.id), [dayThree.id]);

  // still public: a guest sees the agenda without personal flags
  const guest = await h.api().get(pub('/agenda'));
  assert.equal(guest.status, 200);
  assert.equal(guest.body.data.find((s) => s.id === nextUp.id).inMyAgenda, false);
  assert.equal(guest.body.data.find((s) => s.id === live.id).isLive, true);
});

// ── M-11c ───────────────────────────────────────────────────
test('M-11c: my agenda — saving a clashing session is allowed and both are flagged «تعارض»', async () => {
  const first = await h.api().post('/v1/me/agenda').set(me.auth).send({ sessionId: clashA.id });
  assert.equal(first.status, 201);
  assert.deepEqual(first.body.data.conflictsWith, []);
  const second = await h.api().post('/v1/me/agenda').set(me.auth).send({ sessionId: clashB.id });
  assert.equal(second.status, 201, 'a conflict never blocks saving');
  assert.deepEqual(second.body.data.conflictsWith, [clashA.id]);

  const res = await h.api().get(`/v1/me/agenda?eventId=${event.id}`).set(me.auth);
  assert.equal(res.status, 200);
  const items = res.body.data.items;
  const item = (id) => items.find((i) => i.sessionId === id);
  assert.equal(item(clashA.id).hasConflict, true);
  assert.equal(item(clashB.id).hasConflict, true);
  assert.equal(item(nextUp.id).hasConflict, false);
  assert.equal(item(dayThree.id).hasConflict, false);
  assert.deepEqual(res.body.data.conflicts, [{ startsAt: clashA.startsAt.toISOString(), sessionIds: [clashA.id, clashB.id] }]);
  // card fields of the screen
  assert.equal(item(nextUp.id).sessionType.name, workshopType.name.en);
  assert.equal(item(nextUp.id).room, 'Room 4');
  assert.deepEqual(item(nextUp.id).speakers.map((s) => s.fullName), ['Karim Hassan', 'Laila Samy']);
  assert.equal(item(live.id).isLive, true);

  // removing one clears the warning
  assert.equal((await h.api().delete(`/v1/me/agenda/${clashB.id}`).set(me.auth)).status, 204);
  const after = (await h.api().get(`/v1/me/agenda?eventId=${event.id}`).set(me.auth)).body.data;
  assert.deepEqual(after.conflicts, []);
  assert.equal(after.items.find((i) => i.sessionId === clashA.id).hasConflict, false);
  // another person's agenda is untouched
  assert.deepEqual((await h.api().get(`/v1/me/agenda?eventId=${event.id}`).set(rana.auth)).body.data.items, []);
});

// ── M-11d ───────────────────────────────────────────────────
test('M-11d: session details — date, time, room + floor, speakers, description, my-agenda flag, map target', async () => {
  const res = await get(me, `/sessions/${nextUp.id}`);
  assert.equal(res.status, 200);
  const s = res.body.data;
  assert.equal(s.title, 'Get ready for a funding round');
  assert.equal(s.description, 'About Get ready for a funding round');
  assert.equal(s.date, localDate(nextUp.startsAt, TZ));
  assert.equal(s.startsAt, nextUp.startsAt.toISOString());
  assert.equal(s.endsAt, nextUp.endsAt.toISOString());
  assert.equal(s.type.name, workshopType.name.en);
  assert.equal(s.room.name, 'Room 4');
  assert.equal(s.room.floor, 'Ground');
  assert.deepEqual(s.mapTarget, { venueId: venue.id, roomId: room4.id });
  assert.equal(s.inMyAgenda, true);
  assert.deepEqual(s.speakers.map((x) => ({ fullName: x.fullName, title: x.title, company: x.company, photoUrl: x.photoUrl })), [
    { fullName: 'Karim Hassan', title: 'Startup founder', company: 'Nile Ventures', photoUrl: 'https://cdn.test/Karim.jpg' },
    { fullName: 'Laila Samy', title: 'Product manager', company: 'Cairo Tech Hub', photoUrl: 'https://cdn.test/Laila.jpg' },
  ]);
  assert.ok(!JSON.stringify(res.body).includes('speakers.test'), 'speaker e-mails stay private');

  // the main stage takes its floor from the zone
  assert.equal((await get(me, `/sessions/${live.id}`)).body.data.room.floor, 'Ground');
  const guest = await h.api().get(pub(`/sessions/${nextUp.id}`));
  assert.equal(guest.status, 200);
  assert.equal(guest.body.data.inMyAgenda, false);
  assert.equal((await get(me, `/sessions/${draft.id}`)).status, 404);
  // tenant isolation: a real session id under another event is a 404
  assert.equal((await get(outsider, `/sessions/${nextUp.id}`, eventB)).status, 404);
});

// ── M-11e ───────────────────────────────────────────────────
test('M-11e: speakers — published session count and search by name or company', async () => {
  const res = await h.api().get(pub('/speakers'));
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.data.map((s) => [s.fullName, s.title, s.company, s.sessionCount]), [['Karim Hassan', 'Startup founder', 'Nile Ventures', 2], ['Laila Samy', 'Product manager', 'Cairo Tech Hub', 1]]);
  // Laila is also on a draft and a cancelled session — neither counts
  assert.deepEqual((await h.api().get(pub('/speakers?q=laila'))).body.data.map((s) => s.id), [laila.id]);
  assert.deepEqual((await h.api().get(pub('/speakers?q=NILE'))).body.data.map((s) => s.id), [karim.id], 'company search skips the draft speaker and the other event');
  assert.deepEqual((await h.api().get(pub(`/speakers?q=${encodeURIComponent('Laila Samy ع')}`))).body.data.map((s) => s.id), [laila.id], 'Arabic name');
  assert.deepEqual((await h.api().get(pub('/speakers?q=100%25'))).body.data, []);
  assert.ok(!JSON.stringify(res.body).includes('speakers.test'));
  assert.deepEqual((await h.api().get(pub('/speakers', eventB))).body.data.map((s) => [s.fullName, s.sessionCount]), [['Bea Other', 0]]);
});

// ── M-11f ───────────────────────────────────────────────────
test('M-11f: map — venues, floors, rooms, gates and my next session with the walk from my gate', async () => {
  const res = await get(me, '/map?lang=ar');
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const d = res.body.data;
  assert.equal(d.venues.length, 1, 'draft venues and other events are not on the map');
  const v = d.venues[0];
  assert.equal(v.id, venue.id);
  assert.equal(v.name, 'مركز مصر للمعارض الدولية');
  assert.equal(v.floors, 2);
  assert.deepEqual(v.gates, [{ code: 'A', name: 'البوابة A', floorLabel: 'Ground' }, { code: 'B', name: 'البوابة B', floorLabel: 'Ground' }]);
  assert.deepEqual(v.zones.map((z) => [z.code, z.name, z.floor]), [['Z1', 'الصالة 1', 'Ground']]);
  assert.deepEqual(v.rooms.map((r) => ({ ...r, id: undefined })).map((r) => [r.name, r.floorLabel, r.zoneCode, r.capacity]), [['المسرح الرئيسي', 'Ground', 'Z1', 800], ['القاعة 4', 'Ground', null, 60], ['القاعة 2', 'Level 1', null, 40]]);
  assert.deepEqual(d.floors, ['Ground', 'Level 1']);

  // «جلستك التالية … القاعة 4 · الطابق الأرضي … 3 دقائق سيرًا من البوابة A» — my ticket says gate A although B is nearer
  assert.equal(d.nextSession.id, nextUp.id);
  assert.equal(d.nextSession.room.id, room4.id);
  assert.equal(d.nextSession.room.name, 'القاعة 4');
  assert.equal(d.nextSession.floorLabel, 'Ground');
  if (models.PassType.rawAttributes.gate) {
    assert.equal(d.nextSession.walkingMinutes, 3);
    assert.deepEqual(d.nextSession.fromGate, { code: 'A', name: 'البوابة A' });
  }

  // a ticket without a gate → the nearest gate
  await models.SavedSession.create({ userId: rana.id, eventId: event.id, sessionId: nextUp.id });
  const near = (await get(rana, '/map')).body.data.nextSession;
  assert.equal(near.walkingMinutes, 1);
  assert.deepEqual(near.fromGate, { code: 'B', name: 'Gate B' });
  await models.SavedSession.destroy({ where: { userId: rana.id } });

  // floor chips
  const upstairs = (await get(me, `/map?floor=${encodeURIComponent('Level 1')}`)).body.data;
  assert.deepEqual(upstairs.venues[0].rooms.map((r) => r.name), ['Room 2']);
  assert.deepEqual(upstairs.venues[0].gates, []);
  assert.deepEqual(upstairs.floors, ['Ground', 'Level 1']);
  assert.equal(upstairs.nextSession.id, nextUp.id);

  // readable without a session / with an empty agenda: no personal part
  const guest = await h.api().get(pub('/map'));
  assert.equal(guest.status, 200);
  assert.equal(guest.body.data.nextSession, null);
  assert.equal((await get(youssef, '/map')).body.data.nextSession, null);
  // tenant isolation
  const b = (await get(outsider, '/map', eventB)).body.data;
  assert.deepEqual(b.venues.map((x) => x.name), ['B Center']);
  assert.deepEqual(b.venues[0].gates.map((g) => g.code), ['X']);
});

test('M-11f: gates and walking times are validated on the organizer endpoints', async () => {
  const dup = await h.api().patch(adm(`/venues/${venue.id}`)).set(owner.auth).send({ gates: [{ code: 'A', name: { en: 'A' } }, { code: 'a', name: { en: 'again' } }] });
  assert.equal(dup.status, 422);
  assert.equal((await h.api().patch(adm(`/rooms/${room2.id}`)).set(owner.auth).send({ walkingMinutesFromGate: { A: -1 } })).status, 422);
  const okRes = await h.api().patch(adm(`/rooms/${room2.id}`)).set(owner.auth).send({ walkingMinutesFromGate: { A: 6, B: 4 } });
  assert.equal(okRes.status, 200);
  assert.deepEqual(okRes.body.data.walkingMinutesFromGate, { A: 6, B: 4 });
  assert.equal((await h.api().get(adm(`/venues/${venue.id}`)).set(owner.auth)).body.data.gates.length, 2);
  // another organization cannot touch them
  assert.equal((await h.api().patch(adm(`/venues/${venue.id}`)).set(other.owner.auth).send({ gates: [] })).status, 404);
});

// ── M-11g ───────────────────────────────────────────────────
test('M-11g: attendee list honours the master switch AND the per-event consent AND event access', async () => {
  const res = await get(me, '/attendees?pageSize=100');
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const names = res.body.data.map((p) => p.fullName);
  for (const u of [me, rana, youssef, nadine, ahmed]) assert.ok(names.includes(u.fullName), u.fullName);
  for (const n of ['Hala Hidden', 'Nour Noconsent', 'Nabil Neverasked', 'Rami Refunded', 'Omar Outsider', 'Sara Stranger', 'Pia Pending']) assert.ok(!names.includes(n), n);
  assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b)));
  assert.equal(res.body.total, names.length);
  assert.equal(res.body.meta.total, names.length);
  assert.deepEqual(res.body.me, { visible: true });
  assert.deepEqual(res.body.data.find((p) => p.id === rana.id), { id: rana.id, fullName: 'Rana Magdy', jobTitle: 'Digital marketing', company: 'Delta Expo', avatarUrl: null, isVolunteer: false, isMe: false });
  assert.equal(res.body.data.find((p) => p.id === me.id).isMe, true);
  // never e-mail, phone or tickets of other people
  const raw = JSON.stringify(res.body);
  assert.ok(!raw.includes('@space.test') && !raw.includes('+20100000') && !raw.includes('TKT-'));

  // search + paging; `total` stays the size of the whole list («788 حاضرًا»)
  const search = await get(me, '/attendees?q=delta');
  assert.deepEqual(search.body.data.map((p) => p.fullName), ['Mona Adel', 'Rana Magdy']);
  assert.equal(search.body.meta.total, 2);
  assert.equal(search.body.total, names.length);
  assert.deepEqual((await get(me, '/attendees?q=founder')).body.data.map((p) => p.id), [nadine.id]);
  assert.deepEqual((await get(me, '/attendees?q=hala')).body.data, []);
  const page2 = await get(me, '/attendees?pageSize=2&page=2');
  assert.deepEqual(page2.body.data.map((p) => p.fullName), names.slice(2, 4));
  assert.deepEqual(page2.body.meta, { page: 2, pageSize: 2, total: names.length, totalPages: Math.ceil(names.length / 2) });

  // a hidden person can still browse, and is told they are hidden
  const asHidden = await get(hidden, '/attendees');
  assert.equal(asHidden.status, 200);
  assert.deepEqual(asHidden.body.me, { visible: false });
  assert.deepEqual((await get(noConsent, '/attendees')).body.me, { visible: false });

  // flipping either switch takes effect immediately, both ways
  await models.User.update({ attendeeListVisible: true }, { where: { id: hidden.id } });
  assert.equal((await get(me, '/attendees?q=hala')).body.data.length, 1);
  await setConsent(hidden, event, false);
  assert.equal((await get(me, '/attendees?q=hala')).body.data.length, 0);
  await setConsent(hidden, event, true);
  await models.User.update({ attendeeListVisible: false }, { where: { id: hidden.id } });
  assert.equal((await get(me, '/attendees?q=hala')).body.data.length, 0);

  // disabled and deleted accounts disappear
  const gone = await person('Dina Deleted');
  const off = await person('Dalia Disabled');
  assert.equal((await get(me, '/attendees?q=d')).body.data.filter((p) => [gone.id, off.id].includes(p.id)).length, 2);
  await models.User.update({ deletedAt: new Date() }, { where: { id: gone.id } });
  await models.User.update({ status: 'disabled' }, { where: { id: off.id } });
  assert.equal((await get(me, '/attendees?q=d')).body.data.filter((p) => [gone.id, off.id].includes(p.id)).length, 0);
  assert.equal((await get(me, `/attendees/${gone.id}`)).status, 404);
});

test('M-11g: suggestions — shared interests first, then same field; never the caller, hidden or outside people', async () => {
  const res = await get(me, '/attendees/suggested?lang=ar');
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.data.map((p) => [p.fullName, p.reason.type, p.reason.count ?? null, p.reason.label]), [
    ['Nadine Fouad', 'shared_interests', 4, '4 اهتمامات مشتركة'],
    ['Rana Magdy', 'shared_interests', 3, '3 اهتمامات مشتركة'],
    ['Youssef Kamal', 'same_field', 1, 'مجال تسويق'],
    ['Ahmed Samir', 'same_field', null, 'مجال growth lead'],
  ]);
  assert.deepEqual(Object.keys(res.body.data[0]).sort(), ['avatarUrl', 'company', 'fullName', 'id', 'isVolunteer', 'jobTitle', 'reason']);

  const en = await get(me, '/attendees/suggested?limit=3&lang=en');
  assert.deepEqual(en.body.data.map((p) => p.reason.label), ['4 shared interests', '3 shared interests', 'Same field: Marketing']);
  assert.equal((await get(me, '/attendees/suggested?limit=0')).status, 422);
  // two shared interests in Arabic use the dual
  assert.equal((await get(youssef, '/attendees/suggested?lang=ar')).body.data.find((p) => p.id === nadine.id).reason.label, 'اهتمامان مشتركان');
  // nothing in common → no suggestions
  const loner = await person('Lina Loner', { headline: 'Astronaut' });
  assert.deepEqual((await get(loner, '/attendees/suggested')).body.data, []);
});

// ── M-11h ───────────────────────────────────────────────────
test('M-11h: profile sheet — bio, interests with the shared ones marked, events attended, no private messages', async () => {
  const res = await get(me, `/attendees/${nadine.id}?lang=ar`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const d = res.body.data;
  assert.equal(d.fullName, 'Nadine Fouad');
  assert.equal(d.jobTitle, 'Founder & CEO');
  assert.equal(d.company, 'Future Labs');
  assert.equal(d.bio, 'Building a learning platform for kids.');
  assert.equal(d.avatarUrl, null);
  assert.equal(d.isVolunteer, false);
  assert.equal(d.canMessage, false);
  assert.deepEqual(d.interests.map((i) => [i.name, i.shared]).sort(), [['استثمار', true], ['تسويق', true], ['تعليم', false], ['ذكاء اصطناعي', true], ['ريادة أعمال', true]].sort());
  assert.ok(d.interests.every((i) => i.id));
  assert.equal(d.sharedInterestsCount, 4);
  // only the public event she was checked in at — not this event, not the one she merely booked
  assert.deepEqual(d.eventsAttended, [{ id: eventPast.id, name: 'أسبوع القاهرة للذكاء الاصطناعي 2025', city: 'Cairo' }]);
  const raw = JSON.stringify(res.body);
  assert.ok(!raw.includes('@space.test') && !raw.includes('+20100000') && !raw.includes('TKT-'));

  // a hidden event never leaks through «فعاليات حضرتها»
  await models.Event.update({ hiddenByPlatform: true }, { where: { id: eventPast.id } });
  assert.deepEqual((await get(me, `/attendees/${nadine.id}`)).body.data.eventsAttended, []);
  await models.Event.update({ hiddenByPlatform: false }, { where: { id: eventPast.id } });

  // 404 for anyone who is not listed in THIS event
  for (const u of [hidden, noConsent, refunded, outsider, stranger]) assert.equal((await get(me, `/attendees/${u.id}`)).status, 404, u.fullName);
  assert.equal((await get(me, '/attendees/not-a-uuid')).status, 404);
  assert.equal((await get(me, '/attendees/00000000-0000-4000-8000-000000000000')).status, 404);
  // my own sheet opens even when I am hidden, with nothing marked as shared
  const self = await get(hidden, `/attendees/${hidden.id}`);
  assert.equal(self.status, 200);
  assert.equal(self.body.data.isMe, true);
  assert.equal(self.body.data.sharedInterestsCount, 0);
});

test('M-11g/h: blocked people are hidden from each other in the list, the suggestions and the sheet', async () => {
  const block = await h.api().post('/v1/me/blocks').set(me.auth).send({ userId: rana.id });
  assert.equal(block.status, 201);
  const before = (await get(youssef, '/attendees')).body.total;
  for (const [viewer, target] of [[me, rana], [rana, me]]) {
    const list = await get(viewer, '/attendees?pageSize=100');
    assert.ok(!list.body.data.some((p) => p.id === target.id));
    assert.equal(list.body.total, before - 1);
    assert.ok(!(await get(viewer, '/attendees/suggested')).body.data.some((p) => p.id === target.id));
    assert.equal((await get(viewer, `/attendees/${target.id}`)).status, 404);
    assert.deepEqual((await get(viewer, `/attendees?q=${encodeURIComponent(target.fullName)}`)).body.data, []);
  }
  // third parties still see both
  assert.equal((await get(youssef, `/attendees/${rana.id}`)).status, 200);
  assert.equal((await h.api().delete(`/v1/me/blocks/${rana.id}`).set(me.auth)).status, 204);
  assert.equal((await get(me, `/attendees/${rana.id}`)).status, 200);
});

test('tenant isolation: another event never shows this event’s people, and its ticket opens only its own space', async () => {
  // Omar holds a ticket for event B only
  assert.equal((await get(outsider, '/attendees')).status, 403);
  const listB = await get(outsider, '/attendees', eventB);
  assert.equal(listB.status, 200);
  assert.deepEqual(listB.body.data.map((p) => p.fullName), ['Omar Outsider']); // Nadine has a ticket for B but gave no consent there
  assert.equal(listB.body.total, 1);
  assert.equal((await get(outsider, `/attendees/${rana.id}`, eventB)).status, 404);
  assert.deepEqual((await get(outsider, '/attendees/suggested', eventB)).body.data, []);

  // consent is per event: Nadine is listed in A, not in B, until she agrees there too
  await setConsent(nadine, eventB, true);
  assert.deepEqual((await get(outsider, '/attendees', eventB)).body.data.map((p) => p.fullName), ['Nadine Fouad', 'Omar Outsider']);
  // me (ticket for A only) cannot open B at all
  assert.equal((await get(me, '/space', eventB)).body.error.code, 'EVENT_SPACE_LOCKED');
  assert.equal((await get(me, `/attendees/${outsider.id}`, eventB)).status, 403);

  const spaceB = (await get(outsider, '/space', eventB)).body.data;
  assert.equal(spaceB.event.id, eventB.id);
  assert.deepEqual([spaceB.tiles.speakers, spaceB.tiles.sessions, spaceB.tiles.myAgendaSessions, spaceB.tiles.rooms, spaceB.tiles.attendees], [1, 0, 0, 1, 2]);
  assert.equal(spaceB.now, null);
  assert.equal(spaceB.nextInMyAgenda, null);
  // saved sessions of event A do not appear in event B's agenda
  assert.deepEqual((await h.api().get(`/v1/me/agenda?eventId=${eventB.id}`).set(me.auth)).body.data.items, []);
});

test('M-11a: event group id and unread chat messages', { skip: !(models.Community && models.CommunityMember && models.CommunityMessage) && 'community module not present' }, async () => {
  const [group] = await models.Community.findOrCreate({ where: { kind: 'event', eventId: event.id }, defaults: { name: { en: 'Summit group' } } });
  const groupB = (await models.Community.findOrCreate({ where: { kind: 'event', eventId: eventB.id }, defaults: { name: { en: 'B group' } } }))[0];
  await models.CommunityMember.destroy({ where: { communityId: group.id, userId: [me.id, youssef.id] } });
  await models.CommunityMessage.destroy({ where: { communityId: [group.id, groupB.id] } });
  const say = (who, body, communityId = group.id, minutesAgo = 0) => models.CommunityMessage.create({ communityId, userId: who.id, body, createdAt: new Date(Date.now() - minutesAgo * 60_000) });
  await say(rana, 'old', group.id, 30);
  await say(rana, 'new 1');
  await say(nadine, 'new 2');
  await say(me, 'my own message');
  await say(outsider, 'other event', groupB.id);

  // not a member yet → the id is known, nothing counts as unread
  const notMember = (await get(me, '/space')).body.data;
  assert.equal(notMember.groupId, group.id);
  assert.equal(notMember.tiles.groupUnread, 0);

  const member = await models.CommunityMember.create({ communityId: group.id, userId: me.id, lastReadAt: new Date(Date.now() - 10 * 60_000) });
  assert.equal((await get(me, '/space')).body.data.tiles.groupUnread, 2, 'messages of others after my last read');
  await member.update({ lastReadAt: null });
  assert.equal((await get(me, '/space')).body.data.tiles.groupUnread, 3, 'never read → every message of the others');
  await member.update({ lastReadAt: new Date(Date.now() + 1000) });
  assert.equal((await get(me, '/space')).body.data.tiles.groupUnread, 0);
  assert.equal((await get(outsider, '/space', eventB)).body.data.groupId, groupB.id);
});
