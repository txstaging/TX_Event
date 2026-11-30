'use strict';

/**
 * Mobile app v3 — booking (docs/MOBILE_APP.md §04) and «My tickets & orders» (§05). Tests are named by screen id:
 *   M-09a passes + quote   M-09b holders   M-09c coupon / attendee-list consent   M-09d confirmed   M-09e pay later
 *   M-09f-h pay / processing / failed   M-08b my orders + gifts   M-10a order details + resend   M-10b ticket QR
 *   M-10c cancel & refund   M-15e ticket sent to another e-mail   M-15f auto-cancelled
 */
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const h = require('./helpers');
const { api, models } = h;
const bus = require('../src/shared/bus');
const mailer = require('../src/shared/services/mailer');
const { clearCaches } = require('../src/shared/middleware/auth');
const { sha256 } = require('../src/shared/crypto');
const orderService = require('../src/modules/commerce/order.service');
const jobs = require('../src/modules/commerce/jobs');

const HOUR = 3_600_000;
const uid = () => crypto.randomUUID();
const tick = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms));

// Outgoing e-mails and domain events are captured instead of delivered. Only the ticket e-mails (the ones carrying an
// open link) are kept: other modules' listeners (inbox notifications) also send mail on the same events.
const mails = [];
mailer.send = async (message) => { if (String(message.text || '').includes('/tickets/open/')) mails.push(message); return { provider: 'test', id: null }; };
const tokenIn = (mail) => /tickets\/open\/([\w-]+)/.exec(mail.text)[1];
const lastMailTo = (email) => [...mails].reverse().find((m) => m.to === email);
const seen = { claimed: [], issued: [], reminders: [], autoCancelled: [] };
bus.on('ticket.claimed', (p) => seen.claimed.push(p));
bus.on('ticket.issued', (p) => seen.issued.push(p));
bus.on('order.payment_reminder', (p) => seen.reminders.push(p));
bus.on('order.auto_cancelled', (p) => seen.autoCancelled.push(p));

let admin; let org; let other; let event; let soonEvent; let manager;
let passBiz; let passStd; let passFree; let passSoon;
let sara; let mona; let karim; let ahmed;
let order; // the paid three-holder order (TX-…), reused by the «my tickets & orders» tests
const adm = (path, e = event) => `/v1/admin/events/${e.id}${path}`;
const pass = (id) => models.PassType.findByPk(id);
const coupon = (code) => models.Coupon.findOne({ where: { eventId: event.id, code } });

async function createPass(body, e = event, auth = org.owner.auth) {
  const res = await api().post(adm('/passes', e)).set(auth).send({ status: 'on_sale', quota: 100, ...body });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data;
}
async function createCoupon(body) {
  const res = await api().post(adm('/coupons')).set(org.owner.auth).send(body);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data;
}
async function login(email, fullName) {
  const session = await h.attendeeLogin(email);
  await models.User.update({ fullName }, { where: { email } });
  clearCaches();
  return session;
}
const postOrder = (auth, body) => api().post('/v1/orders').set(auth).set('Idempotency-Key', uid()).send(body);
const getOrder = async (auth, id) => (await api().get(`/v1/orders/${id}`).set(auth)).body.data;
const simulate = (auth, orderId, body = {}) => api().post(`/v1/dev/payments/${orderId}/simulate`).set(auth).send(body);
const basket = () => [
  { passTypeId: passBiz.id, quantity: 1, holders: [{ name: 'Sara Ahmed', email: 'sara@test.dev', isSelf: true }] },
  { passTypeId: passStd.id, quantity: 2, holders: [{ name: 'Karim Hassan', email: 'Karim@NileVentures.test' }, { name: 'Mona Adel', email: 'mona.adel@test.dev' }] },
];

before(async () => {
  await h.resetDb();
  await h.createPlatformAdmin();
  admin = await h.staffLogin('root@tx.test');
  org = await h.createOrgWithOwner(admin.auth, { name: 'Org A', ownerEmail: 'owner.a@test.dev', ownerName: 'Owner A' });
  other = await h.createOrgWithOwner(admin.auth, { name: 'Org B', ownerEmail: 'owner.b@test.dev', ownerName: 'Owner B' });
  event = await h.createEvent(org.owner.auth);
  soonEvent = await h.createEvent(org.owner.auth, { name: { en: 'Tomorrow Meetup', ar: 'لقاء الغد' }, startsAt: h.inHours(24), endsAt: h.inHours(30) });
  await models.Event.update({ status: 'open', venueSummary: 'Egypt Expo Center' }, { where: { id: [event.id, soonEvent.id] } });
  manager = await h.addTeamMember(org.owner.auth, event.id, { fullName: 'Mo Manager', email: 'mgr@test.dev', role: 'event_manager' });
  passBiz = await createPass({ key: 'business', name: { en: 'Business', ar: 'أعمال' }, priceMinor: 240000, quota: 200, gate: 'A' });
  passStd = await createPass({ key: 'standard', name: { en: 'Standard', ar: 'قياسي' }, priceMinor: 45000, quota: 800, maxPerOrder: 6 });
  passFree = await createPass({ key: 'visitor', name: { en: 'Visitor', ar: 'زائر' }, priceMinor: 0, quota: null });
  passSoon = await createPass({ key: 'standard', name: { en: 'Standard' }, priceMinor: 10000 }, soonEvent);
  sara = await login('sara@test.dev', 'Sara Ahmed');
  mona = await login('mona.adel@test.dev', 'Mona Adel'); // has an account before the booking; Karim does not
  ahmed = await login('ahmed@test.dev', 'Ahmed Samir');
});

// ── 04 · Booking ────────────────────────────────────────────
test('M-09a: the ticket picker shows remaining seats (null = unlimited), maxPerOrder and the gate', async () => {
  const patched = await api().patch(adm(`/passes/${passStd.id}`)).set(org.owner.auth).send({ gate: 'B' });
  assert.equal(patched.status, 200, JSON.stringify(patched.body));
  assert.equal(patched.body.data.gate, 'B');
  const res = await api().get(`/v1/events/${event.id}/passes?lang=ar`);
  assert.equal(res.status, 200);
  const by = Object.fromEntries(res.body.data.map((p) => [p.key, p]));
  assert.equal(by.business.remaining, 200);
  assert.equal(by.business.gate, 'A');
  assert.equal(by.standard.remaining, 800);
  assert.equal(by.standard.maxPerOrder, 6);
  assert.equal(by.standard.gate, 'B');
  assert.equal(by.visitor.remaining, null, 'unlimited');
  assert.equal(by.visitor.gate, null);
  assert.equal(by.standard.seatsLeft, 800, 'the old field is still there');
});

test('Discount codes: organizer CRUD is event-scoped, case-insensitive, permission-guarded and audited', async () => {
  const created = await createCoupon({ code: 'early10', percentOff: 10, maxRedemptions: 100, description: 'Early birds' });
  assert.equal(created.code, 'EARLY10');
  assert.equal(created.redeemedCount, 0);
  assert.equal(created.remaining, 100);
  assert.equal(created.status, 'active');
  const dup = await api().post(adm('/coupons')).set(org.owner.auth).send({ code: 'Early10', percentOff: 5 });
  assert.equal(dup.status, 409);
  assert.equal(dup.body.error.code, 'COUPON_CODE_TAKEN');
  assert.equal((await api().post(adm('/coupons')).set(org.owner.auth).send({ code: 'BOTH', percentOff: 5, amountOffMinor: 100 })).status, 422);
  assert.equal((await api().post(adm('/coupons')).set(org.owner.auth).send({ code: 'NONE' })).status, 422);
  assert.equal((await api().post(adm('/coupons')).set(manager.auth).send({ code: 'MGR', percentOff: 5 })).status, 403, 'event managers read passes but do not price them');
  assert.equal((await api().get(adm('/coupons')).set(manager.auth)).status, 200);
  assert.equal((await api().get(adm(`/coupons/${created.id}`)).set(other.owner.auth)).status, 404, 'another organization');
  assert.equal((await api().get(adm(`/coupons/${created.id}`, soonEvent)).set(org.owner.auth)).status, 404, 'another event');

  const list = await api().get(adm('/coupons')).set(org.owner.auth);
  assert.equal(list.body.meta.total, 1);
  const patched = await api().patch(adm(`/coupons/${created.id}`)).set(org.owner.auth).send({ maxRedemptions: 50 });
  assert.equal(patched.body.data.maxRedemptions, 50);
  const flat = await createCoupon({ code: 'FLAT50', amountOffMinor: 5000 });
  assert.equal((await api().delete(adm(`/coupons/${flat.id}`)).set(org.owner.auth)).status, 204);
  assert.ok(await models.AuditEvent.findOne({ where: { eventId: event.id, action: 'coupon.created', objectId: created.id } }));
});

test('M-09a/M-09c: quote prices the basket, applies «EARLY10» and says whether pay later is available', async () => {
  assert.equal((await api().post('/v1/orders/quote').send({ items: [{ passTypeId: passBiz.id, quantity: 1 }] })).status, 401, 'booking needs a session');
  const items = [{ passTypeId: passBiz.id, quantity: 1 }, { passTypeId: passStd.id, quantity: 2 }];
  const plain = await api().post('/v1/orders/quote?lang=ar').set(sara.auth).send({ items });
  assert.equal(plain.status, 200, JSON.stringify(plain.body));
  assert.equal(plain.body.data.subtotalMinor, 330000);
  assert.equal(plain.body.data.discount, null);
  assert.equal(plain.body.data.totalMinor, 330000);

  const res = await api().post('/v1/orders/quote?lang=ar').set(sara.auth).send({ items, couponCode: 'early10' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const q = res.body.data;
  assert.deepEqual(q.lines.map((l) => [l.passName, l.unitPriceMinor, l.quantity, l.totalMinor]), [['أعمال', 240000, 1, 240000], ['قياسي', 45000, 2, 90000]]);
  assert.equal(q.subtotalMinor, 330000);
  assert.deepEqual(q.discount, { code: 'EARLY10', percentOff: 10, amountMinor: 33000 });
  assert.equal(q.totalMinor, 297000);
  assert.equal(q.currency, 'EGP');
  assert.equal(q.ticketCount, 3);
  assert.equal(q.payLater.available, true);
  assert.equal(new Date(q.payLater.paymentDueAt).getTime(), new Date(event.startsAt).getTime() - 48 * HOUR);
  assert.equal((await coupon('EARLY10')).redeemedCount, 0, 'a quote redeems nothing');
  assert.equal((await pass(passStd.id)).reservedCount, 0, 'a quote reserves nothing');

  await createCoupon({ code: 'OLD', percentOff: 20, endsAt: new Date(Date.now() - HOUR).toISOString() });
  await createCoupon({ code: 'OFF', percentOff: 20, status: 'disabled' });
  const used = await createCoupon({ code: 'ONCE', percentOff: 20, maxRedemptions: 1 });
  await models.Coupon.update({ redeemedCount: 1 }, { where: { id: used.id } });
  const codeOf = async (couponCode) => (await api().post('/v1/orders/quote').set(sara.auth).send({ items, couponCode })).body.error.code;
  assert.equal(await codeOf('NOPE'), 'COUPON_INVALID');
  assert.equal(await codeOf('OFF'), 'COUPON_INVALID');
  assert.equal(await codeOf('OLD'), 'COUPON_EXPIRED');
  assert.equal(await codeOf('ONCE'), 'COUPON_EXHAUSTED');
  const soon = await api().post('/v1/orders/quote').set(sara.auth).send({ items: [{ passTypeId: passSoon.id, quantity: 1 }] });
  assert.deepEqual(soon.body.data.payLater, { available: false, paymentDueAt: null }, 'the event starts in less than 48 h');
});

test('M-09b/M-09c/M-09d: order with three holders, coupon and attendee-list consent; every holder is e-mailed their own ticket', async () => {
  mails.length = 0;
  const created = await postOrder(sara.auth, { items: basket(), couponCode: 'EARLY10', showInAttendeeList: true, paymentMode: 'pay_now' });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const o = created.body.data;
  assert.match(o.number, /^TX-\d+$/);
  assert.equal(o.number, `TX-${o.orderNumber}`);
  assert.equal(o.status, 'pending');
  assert.equal(o.subtotalMinor, 330000);
  assert.equal(o.discountMinor, 33000);
  assert.equal(o.totalMinor, 297000);
  assert.deepEqual(o.discount, { code: 'EARLY10', percentOff: 10, amountMinor: 33000 });
  assert.equal(o.paymentMode, 'pay_now');
  assert.equal(o.ticketCount, 3);
  assert.equal(o.tickets.length, 0, 'tickets and QR codes are issued after payment');
  assert.equal(o.showInAttendeeList, true);
  assert.equal((await coupon('EARLY10')).redeemedCount, 1, 'redemption is counted when the order is created');
  const saraUser = await models.User.findOne({ where: { email: 'sara@test.dev' } });
  const consent = await models.ConsentRecord.findOne({ where: { userId: saraUser.id, eventId: event.id, purpose: 'attendee_list', isCurrent: true } });
  assert.equal(consent.granted, true);
  assert.equal(mails.length, 0, 'nothing is sent before payment');

  const pay = await api().post(`/v1/orders/${o.id}/pay`).set(sara.auth).send({ method: 'card' });
  assert.equal(pay.status, 200, JSON.stringify(pay.body));
  assert.equal(pay.body.data.method, 'card');
  assert.equal((await simulate(sara.auth, o.id, { method: 'card', last4: '4417' })).body.data.outcome, 'settled');
  await tick();

  order = await getOrder(sara.auth, o.id);
  assert.equal(order.status, 'paid');
  assert.deepEqual(order.payment, { method: 'card', last4: '4417', paidMinor: 297000 });
  assert.deepEqual(order.tickets.map((t) => [t.holderName, t.passName, t.isMine, t.paidMinor]), [
    ['Sara Ahmed', 'Business', true, 216000], ['Karim Hassan', 'Standard', false, 40500], ['Mona Adel', 'Standard', false, 40500],
  ], 'each ticket carries what was really paid for it after the 10 % coupon');
  assert.ok(order.tickets.every((t) => t.status === 'active' && t.delivery.status === 'sent' && t.delivery.sentAt && t.delivery.openedAt === null));
  assert.deepEqual(order.tickets.map((t) => t.holderEmailMasked), ['sa***@test.dev', 'ka***@nileventures.test', 'mo***@test.dev']);
  assert.equal(order.joinedEventGroup, true, 'the buyer holds a ticket');
  assert.equal(order.showInAttendeeList, true);
  assert.equal(order.canCancel, true);
  assert.equal(new Date(order.refundableUntil).getTime(), new Date(event.startsAt).getTime() - 48 * HOUR);
  assert.equal(order.cancelReason, null);

  // Only the holder ever gets a QR: the buyer's order shows neither the tokens nor the codes of the other two.
  const rows = await models.Ticket.findAll({ where: { orderId: o.id } });
  const raw = JSON.stringify(order);
  rows.forEach((t) => assert.ok(!raw.includes(t.qrToken), 'no QR token in the order payload'));
  assert.match(order.tickets[0].publicCode, /^TKT-/);
  assert.equal(order.tickets[1].publicCode, null);

  assert.deepEqual(mails.map((m) => m.to).sort(), ['karim@nileventures.test', 'mona.adel@test.dev', 'sara@test.dev']);
  const monaRow = rows.find((t) => t.holderEmail === 'mona.adel@test.dev');
  const karimRow = rows.find((t) => t.holderEmail === 'karim@nileventures.test');
  assert.equal(monaRow.openTokenHash, sha256(tokenIn(lastMailTo('mona.adel@test.dev'))), 'only the hash of the link token is stored');
  assert.ok(monaRow.holderUserId, 'an existing account with that e-mail is linked at once');
  assert.equal(karimRow.holderUserId, null, 'Karim has no account yet');
  assert.equal(seen.issued.filter((p) => p.order && p.order.id === o.id).length, 3);
  assert.equal((await pass(passStd.id)).soldCount, 2);
  assert.equal((await pass(passStd.id)).reservedCount, 0);
});

// ── 05 · My tickets & orders ────────────────────────────────
test('M-10b: a holder who signs in later finds the ticket in their account (ticket.claimed) — and only they get the QR', async () => {
  seen.claimed.length = 0;
  karim = await login('karim@nileventures.test', 'Karim Hassan');
  const list = await api().get(`/v1/me/tickets?eventId=${event.id}&lang=ar`).set(karim.auth);
  assert.equal(list.status, 200, JSON.stringify(list.body));
  assert.equal(list.body.data.length, 1);
  const t = list.body.data[0];
  assert.equal(t.status, 'active');
  assert.ok(t.qr_payload.length >= 40);
  assert.match(t.code, /^TKT-/);
  assert.equal(t.code, t.public_code);
  assert.equal(t.gate, 'B');
  assert.equal(t.holder_name, 'Karim Hassan');
  assert.equal(t.pass_name, 'قياسي');
  assert.deepEqual(t.booked_by, { name: 'Sara Ahmed' });
  assert.equal(t.event.name, 'قمة رواد المستقبل');
  assert.equal(t.event.venue_summary, 'Egypt Expo Center');
  assert.ok(t.event.starts_at && t.event.ends_at && t.event.timezone);
  await tick();
  const karimUser = await models.User.findOne({ where: { email: 'karim@nileventures.test' } });
  assert.equal(seen.claimed.length, 1);
  assert.equal(seen.claimed[0].userId, karimUser.id);
  assert.equal(seen.claimed[0].ticket.id, t.ticket_id);
  assert.equal(seen.claimed[0].event.id, event.id);
  await api().get('/v1/me/tickets').set(karim.auth);
  await tick();
  assert.equal(seen.claimed.length, 1, 'claimed once');

  // The buyer sees only her own ticket in «my tickets», and cannot open Karim's.
  const saras = await api().get(`/v1/me/tickets?eventId=${event.id}`).set(sara.auth);
  assert.deepEqual(saras.body.data.map((x) => x.holder_name), ['Sara Ahmed']);
  assert.equal(saras.body.data[0].gate, 'A');
  assert.equal(saras.body.data[0].booked_by, null);
  assert.equal((await api().get(`/v1/me/tickets/${t.ticket_id}`).set(sara.auth)).status, 404);

  // Opening the ticket flips the buyer's delivery line from «أُرسلت» to «فُتحت».
  assert.equal((await getOrder(sara.auth, order.id)).tickets[1].delivery.status, 'sent');
  const one = await api().get(`/v1/me/tickets/${t.ticket_id}`).set(karim.auth);
  assert.equal(one.status, 200);
  assert.equal(one.body.data.qr_payload, t.qr_payload);
  const after = (await getOrder(sara.auth, order.id)).tickets[1];
  assert.equal(after.delivery.status, 'opened');
  assert.ok(after.delivery.openedAt);
  assert.equal(after.canResend, false);
});

test('M-08b: my orders are an array in `data` (upcoming / past) and tickets booked for me come as `gifts`', async () => {
  const mine = await api().get('/v1/me/orders?when=upcoming&lang=ar').set(sara.auth);
  assert.equal(mine.status, 200, JSON.stringify(mine.body));
  assert.ok(Array.isArray(mine.body.data));
  assert.deepEqual(mine.body.gifts, []);
  const card = mine.body.data.find((o) => o.id === order.id);
  assert.equal(card.number, order.number);
  assert.equal(card.status, 'paid');
  assert.equal(card.ticketCount, 3);
  assert.equal(card.totalMinor, 297000);
  assert.equal(card.currency, 'EGP');
  assert.equal(card.paymentMode, 'pay_now');
  assert.equal(card.canPay, false);
  assert.deepEqual(Object.keys(card.event).sort(), ['city', 'coverImageUrl', 'endsAt', 'id', 'name', 'startsAt', 'timezone', 'venueSummary']);
  assert.equal(card.event.name, 'قمة رواد المستقبل');
  assert.equal(card.event.venueSummary, 'Egypt Expo Center');
  assert.equal(card.event.city, 'Cairo');
  assert.equal((await api().get('/v1/me/orders?when=past').set(sara.auth)).body.data.length, 0);
  assert.equal((await api().get(`/v1/me/orders?eventId=${soonEvent.id}`).set(sara.auth)).body.data.length, 0);
  assert.equal((await api().get('/v1/me/orders?when=sometime').set(sara.auth)).status, 422);

  const monas = await api().get('/v1/me/orders?when=upcoming').set(mona.auth);
  assert.deepEqual(monas.body.data, [], 'Mona bought nothing');
  assert.equal(monas.body.gifts.length, 1);
  const gift = monas.body.gifts[0];
  assert.equal(gift.ticketId, order.tickets[2].id);
  assert.equal(gift.passName, 'Standard');
  assert.deepEqual(gift.bookedBy, { name: 'Sara Ahmed' });
  assert.equal(gift.event.id, event.id);
  assert.equal((await api().get(`/v1/orders/${order.id}`).set(mona.auth)).status, 404, 'a holder is not the buyer');
});

test('M-10a: the buyer can resend an unopened ticket (rate-limited per ticket), never an opened one', async () => {
  const [, karimTicket, monaTicket] = order.tickets;
  const firstToken = tokenIn(lastMailTo('mona.adel@test.dev'));
  mails.length = 0;
  assert.equal((await api().post(`/v1/orders/${order.id}/tickets/${monaTicket.id}/resend`).set(mona.auth)).status, 404, 'buyer only');
  assert.equal((await api().post(`/v1/orders/${order.id}/tickets/${uid()}/resend`).set(sara.auth)).status, 404);

  const res = await api().post(`/v1/orders/${order.id}/tickets/${monaTicket.id}/resend`).set(sara.auth);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.resentCount, 1);
  assert.equal(res.body.data.delivery.status, 'sent');
  assert.equal(res.body.data.holderEmailMasked, 'mo***@test.dev');
  assert.equal(mails.length, 1);
  assert.equal(mails[0].to, 'mona.adel@test.dev');
  assert.notEqual(tokenIn(mails[0]), firstToken, 'a new link is sent');
  assert.equal((await api().get(`/v1/tickets/open/${firstToken}`).set(mona.auth)).status, 404, 'the old link stops working');

  const again = await api().post(`/v1/orders/${order.id}/tickets/${monaTicket.id}/resend`).set(sara.auth);
  assert.equal(again.status, 429);
  assert.equal(again.body.error.code, 'RESEND_TOO_SOON');
  assert.ok(again.body.error.details.retryAfterSeconds > 0);
  assert.equal(mails.length, 1);

  const opened = await api().post(`/v1/orders/${order.id}/tickets/${karimTicket.id}/resend`).set(sara.auth);
  assert.equal(opened.status, 409);
  assert.equal(opened.body.error.code, 'TICKET_ALREADY_OPENED');
});

test('M-15e: a ticket link opened with another e-mail is refused with the masked address; the holder opens it', async () => {
  const token = tokenIn(lastMailTo('mona.adel@test.dev'));
  assert.equal((await api().get(`/v1/tickets/open/${token}`)).status, 401);
  const wrong = await api().get(`/v1/tickets/open/${token}`).set(ahmed.auth);
  assert.equal(wrong.status, 403);
  assert.equal(wrong.body.error.code, 'TICKET_EMAIL_MISMATCH');
  assert.deepEqual(wrong.body.error.details, { sentToMasked: 'mo***@test.dev', signedInAs: 'ahmed@test.dev' });
  assert.ok(!JSON.stringify(wrong.body).includes('mona.adel'), 'the full address is never disclosed');
  assert.ok(await models.AuditEvent.findOne({ where: { action: 'ticket.open_denied', result: 'denied', eventId: event.id } }));
  assert.equal((await api().get(`/v1/tickets/open/${'x'.repeat(32)}`).set(mona.auth)).status, 404);

  const ok = await api().get(`/v1/tickets/open/${token}`).set(mona.auth);
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.data.ticket_id, order.tickets[2].id);
  assert.ok(ok.body.data.qr_payload.length >= 40);
  assert.deepEqual(ok.body.data.booked_by, { name: 'Sara Ahmed' });
  assert.equal((await getOrder(sara.auth, order.id)).tickets[2].delivery.status, 'opened');
  const row = await models.Ticket.findByPk(order.tickets[2].id);
  assert.ok(!Object.values(row.toJSON()).includes(token), 'the token itself is not stored');
});

test('M-09e/M-15f: a pay-later order is held until 48 h before the event, reminded once, then auto-cancelled', async () => {
  const bizBefore = (await pass(passBiz.id)).reservedCount;
  const usedBefore = (await coupon('EARLY10')).redeemedCount;
  const created = await postOrder(sara.auth, { items: [{ passTypeId: passBiz.id, quantity: 2, holders: [{ isSelf: true }, { name: 'Karim Hassan', email: 'karim@nileventures.test' }] }], couponCode: 'EARLY10', paymentMode: 'pay_later' });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const o = created.body.data;
  const dueAt = new Date(event.startsAt).getTime() - 48 * HOUR;
  assert.equal(o.status, 'pending');
  assert.equal(o.paymentMode, 'pay_later');
  assert.equal(new Date(o.paymentDueAt).getTime(), dueAt);
  assert.equal(new Date(o.expiresAt).getTime(), dueAt, 'seats are held until the deadline, not for 15 minutes');
  assert.equal(o.canPay, true);
  assert.equal(o.tickets.length, 0);
  assert.equal((await pass(passBiz.id)).reservedCount, bizBefore + 2);
  assert.equal((await coupon('EARLY10')).redeemedCount, usedBefore + 1);
  const pendingCard = (await api().get('/v1/me/orders?when=upcoming').set(sara.auth)).body.data.find((x) => x.id === o.id);
  assert.equal(pendingCard.status, 'pending');
  assert.equal(new Date(pendingCard.paymentDueAt).getTime(), dueAt);
  assert.equal(pendingCard.canPay, true);

  // Nothing happens while the deadline is far away — not even the 15-minute checkout expiry.
  seen.reminders.length = 0; seen.autoCancelled.length = 0;
  assert.equal(await orderService.expirePendingOrders(new Date(Date.now() + 20 * 60_000)), 0);
  const job = jobs.find((j) => j.name === 'commerce.cancel-unpaid-orders');
  assert.ok(job, 'job is registered');
  assert.deepEqual(await job.run(), { reminded: 0, cancelled: 0 });

  // ~24 h before the deadline: one reminder event, remembered.
  await models.Order.update({ paymentDueAt: new Date(Date.now() + 23 * HOUR), expiresAt: new Date(Date.now() + 23 * HOUR) }, { where: { id: o.id } });
  assert.deepEqual(await job.run(), { reminded: 1, cancelled: 0 });
  assert.deepEqual(await job.run(), { reminded: 0, cancelled: 0 });
  await tick();
  assert.equal(seen.reminders.length, 1);
  assert.equal(seen.reminders[0].order.id, o.id);
  assert.equal(seen.reminders[0].event.id, event.id);
  assert.ok((await models.Order.findByPk(o.id)).paymentReminderSentAt);

  // Deadline passed: cancelled, seats and the coupon redemption are free again.
  await models.Order.update({ paymentDueAt: new Date(Date.now() - 1000), expiresAt: new Date(Date.now() - 1000) }, { where: { id: o.id } });
  assert.deepEqual(await job.run(), { reminded: 0, cancelled: 1 });
  assert.deepEqual(await job.run(), { reminded: 0, cancelled: 0 });
  await tick();
  assert.equal(seen.autoCancelled.length, 1);
  assert.equal(seen.autoCancelled[0].order.id, o.id);
  assert.equal(seen.autoCancelled[0].event.id, event.id);
  const after = await getOrder(sara.auth, o.id);
  assert.equal(after.status, 'cancelled');
  assert.equal(after.cancelReason, 'unpaid');
  assert.equal(after.canPay, false);
  assert.equal(after.payment.paidMinor, 0);
  assert.equal((await pass(passBiz.id)).reservedCount, bizBefore);
  assert.equal((await coupon('EARLY10')).redeemedCount, usedBefore);
  assert.equal((await models.Ticket.count({ where: { orderId: o.id } })), 0);
  const a = await models.AuditEvent.findOne({ where: { action: 'order.auto_cancelled', objectId: o.id } });
  assert.equal(a.actorLabel, 'System');
  const pay = await api().post(`/v1/orders/${o.id}/pay`).set(sara.auth).send({ method: 'card' });
  assert.equal(pay.status, 409);
  assert.ok(!(await api().get('/v1/me/orders?when=upcoming').set(sara.auth)).body.data.some((x) => x.id === o.id), 'gone from «my events»');
});

test('M-09e: pay later is refused once the event is less than 48 h away (PAY_LATER_UNAVAILABLE)', async () => {
  const before = (await pass(passSoon.id)).reservedCount;
  const res = await postOrder(sara.auth, { items: [{ passTypeId: passSoon.id, quantity: 1 }], paymentMode: 'pay_later' });
  assert.equal(res.status, 422);
  assert.equal(res.body.error.code, 'PAY_LATER_UNAVAILABLE');
  assert.equal((await pass(passSoon.id)).reservedCount, before, 'nothing was reserved');
  assert.equal((await postOrder(sara.auth, { items: [{ passTypeId: passSoon.id, quantity: 1 }], paymentMode: 'pay_now' })).status, 201);
});

test('M-09f/M-09g/M-09h: a failed payment keeps a pay-later reservation; the buyer retries with another method', async () => {
  const stdBefore = (await pass(passStd.id)).reservedCount;
  const created = await postOrder(sara.auth, { items: [{ passTypeId: passStd.id, quantity: 2, holders: [{ isSelf: true }, { name: 'Mona Adel', email: 'mona.adel@test.dev' }] }], paymentMode: 'pay_later' });
  const o = created.body.data;
  const status = async () => (await api().get(`/v1/orders/${o.id}/payment`).set(sara.auth)).body.data;
  assert.equal((await api().get(`/v1/orders/${o.id}/payment`).set(mona.auth)).status, 404);
  let s = await status();
  assert.equal(s.status, 'not_started');
  assert.equal(s.failure, null);
  assert.equal(s.canRetry, true);
  assert.equal(s.amountMinor, 90000);
  assert.equal(s.currency, 'EGP');
  assert.equal(new Date(s.paymentDueAt).getTime(), new Date(o.paymentDueAt).getTime());

  assert.equal((await api().post(`/v1/orders/${o.id}/pay`).set(sara.auth).send({ method: 'cash' })).status, 422);
  assert.equal((await api().post(`/v1/orders/${o.id}/pay`).set(sara.auth).send({ method: 'card' })).status, 200);
  assert.equal((await status()).status, 'processing');

  const failed = await simulate(sara.auth, o.id, { outcome: 'failed', method: 'card', last4: '4417', failureCode: 'card_declined', failureMessage: 'The bank declined the transaction' });
  assert.equal(failed.body.data.outcome, 'failed_reservation_kept');
  s = await status();
  assert.equal(s.status, 'failed');
  assert.deepEqual(s.failure, { code: 'card_declined', message: 'The bank declined the transaction' });
  assert.equal(s.canRetry, true);
  assert.equal(s.reservationHeld, true);
  const held = await models.Order.findByPk(o.id);
  assert.equal(held.status, 'pending', '«حجزك محفوظ»');
  assert.equal((await pass(passStd.id)).reservedCount, stdBefore + 2);
  assert.equal(await models.Ticket.count({ where: { orderId: o.id } }), 0);
  const attempt = await models.PaymentAttempt.findOne({ where: { orderId: o.id, status: 'failed' } });
  assert.equal(attempt.method, 'card');
  assert.equal(attempt.failureCode, 'card_declined');

  // «تغيير طريقة الدفع» → wallet
  const retry = await api().post(`/v1/orders/${o.id}/pay`).set(sara.auth).send({ method: 'wallet' });
  assert.equal(retry.status, 200, JSON.stringify(retry.body));
  assert.equal((await status()).status, 'processing');
  assert.equal((await simulate(sara.auth, o.id, { method: 'wallet' })).body.data.outcome, 'settled');
  s = await status();
  assert.equal(s.status, 'succeeded');
  assert.equal(s.canRetry, false);
  assert.equal(s.failure, null);
  const paid = await getOrder(sara.auth, o.id);
  assert.equal(paid.status, 'paid');
  assert.deepEqual(paid.payment, { method: 'wallet', last4: null, paidMinor: 90000 });
  assert.equal(paid.tickets.length, 2);
  assert.equal((await pass(passStd.id)).reservedCount, stdBefore);
});

test('M-10c: refund quote per ticket; cancelling a paid order asks the organizer (tickets stay valid until approved); idempotent', async () => {
  const [saraTicket, karimTicket, monaTicket] = order.tickets;
  assert.equal((await api().post(`/v1/orders/${order.id}/refund-quote`).set(mona.auth).send({ ticketIds: [monaTicket.id] })).status, 404, 'buyer only');
  assert.equal((await api().post(`/v1/orders/${order.id}/cancel`).set(mona.auth).send({ ticketIds: [monaTicket.id] })).status, 404, 'buyer only');

  const all = await api().post(`/v1/orders/${order.id}/refund-quote`).set(sara.auth).send({});
  assert.equal(all.status, 200, JSON.stringify(all.body));
  assert.deepEqual(all.body.data.tickets.map((t) => [t.holderName, t.refundMinor]), [['Sara Ahmed', 216000], ['Karim Hassan', 40500], ['Mona Adel', 40500]]);
  assert.equal(all.body.data.totalRefundMinor, 297000);
  assert.equal(new Date(all.body.data.refundableUntil).getTime(), new Date(event.startsAt).getTime() - 48 * HOUR);
  const one = await api().post(`/v1/orders/${order.id}/refund-quote`).set(sara.auth).send({ ticketIds: [monaTicket.id] });
  assert.equal(one.body.data.totalRefundMinor, 40500);
  const foreign = await api().post(`/v1/orders/${order.id}/refund-quote`).set(sara.auth).send({ ticketIds: [uid()] });
  assert.equal(foreign.status, 422);
  assert.equal(foreign.body.error.code, 'TICKET_NOT_IN_ORDER');

  const stdSold = (await pass(passStd.id)).soldCount;
  const res = await api().post(`/v1/orders/${order.id}/cancel`).set(sara.auth).send({ ticketIds: [monaTicket.id], reason: 'Mona cannot attend' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.outcome, 'refund_requested');
  assert.equal(res.body.data.refund.status, 'awaiting_approval');
  assert.equal(res.body.data.refund.amountMinor, 40500);
  assert.deepEqual(res.body.data.refund.ticketIds, [monaTicket.id]);
  assert.equal(res.body.data.order.status, 'paid');
  assert.equal(res.body.data.order.tickets[2].status, 'active', 'still valid until the organizer approves');
  assert.equal(res.body.data.order.tickets[2].refundRequested, true);
  assert.equal(res.body.data.order.tickets[0].refundRequested, false);
  assert.ok(await models.AuditEvent.findOne({ where: { action: 'refund.requested', objectId: res.body.data.refund.id, eventId: event.id } }));

  const again = await api().post(`/v1/orders/${order.id}/cancel`).set(sara.auth).send({ ticketIds: [monaTicket.id] });
  assert.equal(again.status, 200);
  assert.equal(again.body.data.refund.id, res.body.data.refund.id);
  assert.equal(await models.Refund.count({ where: { orderId: order.id } }), 1, 'the same request is not created twice');
  const requote = await api().post(`/v1/orders/${order.id}/refund-quote`).set(sara.auth).send({});
  assert.equal(requote.body.data.totalRefundMinor, 256500, 'Mona\'s ticket is already being refunded');
  assert.equal(requote.body.data.tickets[2].alreadyRequested, true);

  // The organizer approves through the existing refund flow: only now Mona's ticket stops working.
  const approved = await api().post(adm(`/refunds/${res.body.data.refund.id}/approve`)).set(org.owner.auth);
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  assert.equal(approved.body.data.status, 'refunded');
  const after = await getOrder(sara.auth, order.id);
  assert.equal(after.status, 'partially_refunded');
  assert.equal(after.refundedMinor, 40500);
  assert.deepEqual(after.tickets.map((t) => t.status), ['active', 'active', 'refunded']);
  assert.equal((await pass(passStd.id)).soldCount, stdSold - 1);
  assert.equal((await api().get(`/v1/me/tickets/${monaTicket.id}`).set(mona.auth)).body.data.qr_payload, null, 'the refunded ticket has no working QR');
  const dead = await api().post(`/v1/orders/${order.id}/cancel`).set(sara.auth).send({ ticketIds: [monaTicket.id] });
  assert.equal(dead.status, 409);
  assert.equal(dead.body.error.code, 'TICKET_NOT_REFUNDABLE');
  assert.ok(saraTicket.id && karimTicket.id);
});

test('M-10c: cancellation closes 48 h before the event (REFUND_WINDOW_CLOSED)', async () => {
  const startsAt = (await models.Event.findByPk(event.id)).startsAt;
  await models.Event.update({ startsAt: new Date(Date.now() + 47 * HOUR) }, { where: { id: event.id } });
  try {
    const quote = await api().post(`/v1/orders/${order.id}/refund-quote`).set(sara.auth).send({});
    assert.equal(quote.status, 422);
    assert.equal(quote.body.error.code, 'REFUND_WINDOW_CLOSED');
    const cancel = await api().post(`/v1/orders/${order.id}/cancel`).set(sara.auth).send({});
    assert.equal(cancel.status, 422);
    assert.equal(cancel.body.error.code, 'REFUND_WINDOW_CLOSED');
    assert.equal((await getOrder(sara.auth, order.id)).canCancel, false);
    assert.equal(await models.Refund.count({ where: { orderId: order.id } }), 1, 'no new request');
  } finally {
    await models.Event.update({ startsAt }, { where: { id: event.id } });
  }
  assert.equal((await getOrder(sara.auth, order.id)).canCancel, true);
});

test('M-10c: cancelling an unpaid order releases the seats at once; free tickets are cancelled without a refund request', async () => {
  const before = (await pass(passBiz.id)).reservedCount;
  const pending = (await postOrder(sara.auth, { items: [{ passTypeId: passBiz.id, quantity: 1 }], paymentMode: 'pay_later' })).body.data;
  assert.equal((await pass(passBiz.id)).reservedCount, before + 1);
  const partial = await api().post(`/v1/orders/${pending.id}/cancel`).set(sara.auth).send({ ticketIds: [uid()] });
  assert.equal(partial.status, 422);
  const res = await api().post(`/v1/orders/${pending.id}/cancel`).set(sara.auth).send({ reason: 'changed my mind' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.outcome, 'cancelled');
  assert.equal(res.body.data.refund, null);
  assert.equal(res.body.data.order.status, 'cancelled');
  assert.equal(res.body.data.order.cancelReason, 'buyer');
  assert.equal((await pass(passBiz.id)).reservedCount, before);
  const again = await api().post(`/v1/orders/${pending.id}/cancel`).set(sara.auth).send({});
  assert.equal(again.status, 200, 'idempotent');
  assert.equal(again.body.data.order.status, 'cancelled');
  assert.equal((await pass(passBiz.id)).reservedCount, before, 'released once');
  const a = await models.AuditEvent.findOne({ where: { action: 'order.cancelled', objectId: pending.id } });
  assert.equal(a.actorLabel, 'Sara Ahmed');

  const free = (await postOrder(ahmed.auth, { items: [{ passTypeId: passFree.id, quantity: 1 }] })).body.data;
  assert.equal(free.status, 'paid');
  const sold = (await pass(passFree.id)).soldCount;
  const gone = await api().post(`/v1/orders/${free.id}/cancel`).set(ahmed.auth).send({});
  assert.equal(gone.status, 200, JSON.stringify(gone.body));
  assert.equal(gone.body.data.outcome, 'cancelled');
  assert.equal(gone.body.data.order.status, 'cancelled');
  assert.equal(gone.body.data.order.tickets[0].status, 'revoked');
  assert.equal((await pass(passFree.id)).soldCount, sold - 1);
  assert.equal(await models.Refund.count({ where: { orderId: free.id } }), 0);
});

test('Backward compatibility: an old POST /orders body (no holders, coupon or payment mode) and a body-less /pay still work', async () => {
  mails.length = 0;
  const res = await postOrder(ahmed.auth, { items: [{ passTypeId: passStd.id, quantity: 2 }] });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const o = res.body.data;
  assert.equal(o.status, 'pending');
  assert.ok(o.orderNumber >= 10001, 'the numeric field is kept');
  assert.equal(o.number, `TX-${o.orderNumber}`);
  assert.equal(o.paymentMode, 'pay_now');
  assert.equal(o.paymentDueAt, null);
  assert.equal(o.discountMinor, 0);
  assert.equal(o.discount, null);
  assert.equal(o.totalMinor, 90000);
  const mins = (new Date(o.expiresAt) - Date.now()) / 60000;
  assert.ok(mins > 14 && mins <= 15.1, 'short checkout reservation as before');
  assert.equal(o.items[0].passName, 'Standard');

  const pay = await api().post(`/v1/orders/${o.id}/pay`).set(ahmed.auth);
  assert.equal(pay.status, 200, JSON.stringify(pay.body));
  assert.ok(pay.body.data.checkoutUrl && pay.body.data.providerRef && pay.body.data.attemptId);
  assert.equal((await simulate(ahmed.auth, o.id)).body.data.outcome, 'settled');
  const rows = await models.Ticket.findAll({ where: { orderId: o.id } });
  const ahmedUser = await models.User.findOne({ where: { email: 'ahmed@test.dev' } });
  assert.equal(rows.length, 2);
  assert.ok(rows.every((t) => t.holderUserId === ahmedUser.id && t.holderEmail === 'ahmed@test.dev' && t.paidMinor === 45000), 'missing holders default to the buyer');
  const paid = await getOrder(ahmed.auth, o.id);
  assert.deepEqual(paid.payment, { method: null, last4: null, paidMinor: 90000 });
  assert.ok(paid.tickets.every((t) => t.isMine && /^TKT-/.test(t.publicCode)));

  const list = await api().get('/v1/me/orders').set(ahmed.auth);
  assert.ok(Array.isArray(list.body.data), '`data` is still the array of orders');
  assert.equal(list.body.data.length, await models.Order.count({ where: { buyerUserId: ahmedUser.id } }), 'without ?when every order is listed');
  assert.ok(list.body.data.every((x) => x.items.length > 0 && Array.isArray(x.tickets)));
  const mine = await api().get(`/v1/me/tickets?eventId=${event.id}`).set(ahmed.auth);
  assert.equal(mine.body.data.filter((t) => t.order_id === o.id).length, 2);
  assert.ok(mine.body.data.every((t) => t.ticket_id && t.public_code && 'qr_payload' in t && 'rights' in t), 'snake_case ticket object is intact');
});
