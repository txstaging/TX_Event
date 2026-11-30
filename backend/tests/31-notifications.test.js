'use strict';

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const h = require('./helpers');
const delivery = require('../src/modules/notifications/delivery.service');
const listeners = require('../src/modules/notifications/listeners');
const mailer = require('../src/shared/services/mailer');
const bus = require('../src/shared/bus');

const { models } = h;
let admin; let orgA; let orgB; let event; let eventB; let manager; let gate; let passA; let passB;
const users = {};
let seq = 0;

async function mkUser(key, { marketing = false, networking = false, token = false, passType = passA, tickets = 1, ticketStatus = 'active' } = {}) {
  const user = await models.User.create({ email: `${key}@mail.test`, fullName: `User ${key}`, status: 'active' });
  const order = await models.Order.create({ eventId: event.id, orderNumber: 70000 + (seq += 1), buyerUserId: user.id, status: 'paid' });
  for (let i = 0; i < tickets; i += 1) {
    await models.Ticket.create({ eventId: event.id, orderId: order.id, passTypeId: passType.id, holderUserId: user.id, holderName: user.fullName, publicCode: `N-${crypto.randomBytes(5).toString('hex')}`, qrToken: crypto.randomBytes(20).toString('hex'), status: ticketStatus });
  }
  if (marketing !== null) await models.ConsentRecord.create({ userId: user.id, eventId: event.id, purpose: 'marketing', granted: marketing, isCurrent: true });
  if (networking) await models.ConsentRecord.create({ userId: user.id, eventId: event.id, purpose: 'networking', granted: true, isCurrent: true });
  if (token) await models.PushToken.create({ userId: user.id, token: `tok-${key}-${crypto.randomBytes(4).toString('hex')}`, platform: 'ios' });
  users[key] = user;
  return user;
}

const url = (path = '') => `/v1/admin/events/${event.id}/notifications${path}`;
const content = { title: { en: 'Doors open at 9', ar: 'تفتح الأبواب في التاسعة' }, body: { en: 'Welcome!', ar: 'أهلا بكم' } };
const compose = (extra = {}) => h.api().post(url()).set(orgA.owner.auth).send({ ...content, channels: ['push'], audience: { all: true }, ...extra });

before(async () => {
  await h.resetDb();
  await h.createPlatformAdmin();
  admin = await h.staffLogin('root@tx.test');
  orgA = await h.createOrgWithOwner(admin.auth, { name: 'Org A', ownerEmail: 'owner.a@test.dev' });
  orgB = await h.createOrgWithOwner(admin.auth, { name: 'Org B', ownerEmail: 'owner.b@test.dev' });
  event = await h.createEvent(orgA.owner.auth);
  eventB = await h.createEvent(orgB.owner.auth);
  manager = await h.addTeamMember(orgA.owner.auth, event.id, { fullName: 'Mgr', email: 'mgr@test.dev', role: 'event_manager' });
  gate = await h.addTeamMember(orgA.owner.auth, event.id, { fullName: 'Gate', email: 'gate@test.dev', role: 'gate_staff' });
  passA = await models.PassType.create({ eventId: event.id, key: 'standard', name: { en: 'Standard' } });
  passB = await models.PassType.create({ eventId: event.id, key: 'business', name: { en: 'Business' } });

  await mkUser('ana', { marketing: true, token: true });
  await mkUser('ben', { marketing: false, token: true }); // no marketing consent
  await mkUser('cai', { marketing: true, tickets: 2 }); // two tickets (duplicate), no push token
  await mkUser('dee', { marketing: true, token: true, ticketStatus: 'revoked' }); // not an active ticket holder
  await mkUser('eli', { marketing: true, networking: true, token: true, passType: passB });
});

test('NT-02: validation shows "1 error · Arabic title missing"; drafts can be incomplete but not sent', async () => {
  const v = await h.api().post(url('/validate')).set(orgA.owner.auth).send({ title: { en: 'Hello' }, body: content.body, channels: ['push'] });
  assert.equal(v.status, 200);
  assert.equal(v.body.data.valid, false);
  assert.equal(v.body.data.errorCount, 1);
  assert.equal(v.body.data.summary, '1 error · Arabic title missing');
  assert.equal(v.body.data.errors[0].field, 'title.ar');

  const draft = await compose({ title: { en: 'Hello' } });
  assert.equal(draft.status, 201);
  assert.equal(draft.body.data.status, 'draft');
  assert.equal(draft.body.data.validation.errorCount, 1);
  const send = await h.api().post(url(`/${draft.body.data.id}/send`)).set(orgA.owner.auth);
  assert.equal(send.status, 422);
  assert.equal(send.body.error.details[0].field, 'title.ar');

  const fixed = await h.api().patch(url(`/${draft.body.data.id}`)).set(orgA.owner.auth).send({ title: content.title });
  assert.equal(fixed.body.data.validation.valid, true);
  assert.equal((await h.api().post(url('')).set(orgA.owner.auth).send({ ...content, channels: ['pigeon'] })).status, 422);
});

test('NT-02a: preview counts matching, no-consent, duplicates and will-receive', async () => {
  const res = await h.api().post(url('/preview-recipients')).set(orgA.owner.auth).send({ audience: { all: true }, channels: ['push', 'email'] });
  assert.equal(res.status, 200);
  const d = res.body.data;
  assert.equal(d.matching, 5); // ana, ben, cai x2, eli (dee is revoked)
  assert.equal(d.uniqueUsers, 4);
  assert.equal(d.duplicatesRemoved, 1);
  assert.equal(d.withoutConsent, 1);
  assert.equal(d.willReceive, 3);
  assert.equal(d.byChannel.push.willReceive, 2); // cai has no token
  assert.equal(d.byChannel.email.willReceive, 3);
  assert.equal(d.users, undefined);

  const biz = await h.api().post(url('/preview-recipients')).set(orgA.owner.auth).send({ audience: { passTypeIds: [passB.id] }, channels: ['push'] });
  assert.equal(biz.body.data.willReceive, 1);
  const seg = await h.api().post(url('/preview-recipients')).set(orgA.owner.auth).send({ audience: { segment: 'networking_consent' }, channels: ['push'] });
  assert.equal(seg.body.data.willReceive, 1);
  const operational = await h.api().post(url('/preview-recipients')).set(orgA.owner.auth).send({ audience: { operational: true }, channels: ['push'] });
  assert.equal(operational.body.data.willReceive, 4); // consent not required for operational messages
  assert.equal(operational.body.data.withoutConsent, 0);

  const foreign = await h.api().post(url('/preview-recipients')).set(orgA.owner.auth).send({ audience: { passTypeIds: [crypto.randomUUID()] }, channels: ['push'] });
  assert.equal(foreign.status, 422);
});

test('OP-002/OP-003: send now fans out with consent + token suppression and a delivery status per channel', async () => {
  const created = await compose({ channels: ['push', 'email'] });
  const id = created.body.data.id;
  const sent = await h.api().post(url(`/${id}/send`)).set(orgA.owner.auth);
  assert.equal(sent.status, 200);
  assert.equal(sent.body.data.status, 'sent');
  assert.ok(sent.body.data.sentAt);
  const push = sent.body.data.perChannel.push;
  assert.deepEqual([push.delivered, push.suppressed], [2, 2]); // ana + eli delivered; ben (consent) + cai (no token) suppressed
  const email = sent.body.data.perChannel.email;
  assert.deepEqual([email.delivered, email.suppressed], [3, 1]); // ben suppressed (consent)
  assert.equal(sent.body.data.suppressedReasons.consent, 2);
  assert.equal(sent.body.data.suppressedReasons.no_token, 1);
  assert.equal(sent.body.data.deliveredPct, 100);

  const suppressed = await h.api().get(url(`/${id}/deliveries?status=suppressed&channel=push`)).set(orgA.owner.auth);
  assert.deepEqual(suppressed.body.data.map((r) => r.suppressedReason).sort(), ['consent', 'no_token']);

  // dedupe: fanning out again creates nothing new
  const before = await models.NotificationDelivery.count({ where: { messageId: id } });
  const message = await models.NotificationMessage.findByPk(id);
  await delivery.fanOut(event, message);
  assert.equal(await models.NotificationDelivery.count({ where: { messageId: id } }), before);
  // a sent message cannot be sent, edited or cancelled again
  assert.equal((await h.api().post(url(`/${id}/send`)).set(orgA.owner.auth)).status, 409);
  assert.equal((await h.api().post(url(`/${id}/cancel`)).set(orgA.owner.auth)).status, 409);
  assert.equal((await h.api().patch(url(`/${id}`)).set(orgA.owner.auth).send({ deepLink: '/x' })).status, 409);

  const list = await h.api().get(url('?channel=email&status=sent')).set(orgA.owner.auth);
  assert.ok(list.body.data.some((m) => m.id === id && m.deliveredPct === 100));
  assert.equal((await h.api().get(url('?status=cancelled')).set(orgA.owner.auth)).body.data.length, 0);
  assert.ok(await models.AuditEvent.findOne({ where: { eventId: event.id, action: 'notification.sent', objectId: id } }));
});

test('attendee inbox: unread count, language, mark read, isolation', async () => {
  const ana = await h.attendeeLogin('ana@mail.test');
  const inbox = await h.api().get('/v1/me/notifications').set(ana.auth);
  assert.equal(inbox.status, 200);
  assert.equal(inbox.body.unreadCount, 1);
  assert.equal(inbox.body.data.length, 1); // push + email deliveries collapse to one message
  assert.equal(inbox.body.data[0].title, 'Doors open at 9');
  assert.equal(inbox.body.data[0].read, false);
  const ar = await h.api().get('/v1/me/notifications?lang=ar').set(ana.auth);
  assert.equal(ar.body.data[0].title, content.title.ar);

  const eli = await h.attendeeLogin('eli@mail.test');
  assert.equal((await h.api().post(`/v1/me/notifications/${inbox.body.data[0].id}/read`).set(eli.auth)).status, 404);
  assert.equal((await h.api().post(`/v1/me/notifications/${inbox.body.data[0].id}/read`).set(ana.auth)).status, 200);
  const after = await h.api().get('/v1/me/notifications').set(ana.auth);
  assert.equal(after.body.unreadCount, 0);
  assert.equal(after.body.data[0].read, true);

  const ben = await h.attendeeLogin('ben@mail.test'); // suppressed for lack of consent: nothing in his inbox
  assert.equal((await h.api().get('/v1/me/notifications').set(ben.auth)).body.data.length, 0);
  assert.equal((await h.api().get('/v1/me/notifications')).status, 401);
});

test('OP-003: e-mail failures retry with backoff, then fail after 3 attempts', async () => {
  const original = mailer.send;
  let calls = 0;
  mailer.send = async () => { calls += 1; throw new Error('smtp down'); };
  try {
    const m = (await compose({ channels: ['email'], audience: { passTypeIds: [passB.id] } })).body.data;
    const sent = await h.api().post(url(`/${m.id}/send`)).set(orgA.owner.auth);
    assert.equal(sent.body.data.status, 'sending');
    assert.equal(sent.body.data.perChannel.email.queued, 1);
    assert.equal(calls, 1);

    // backoff: nothing happens before nextAttemptAt
    assert.equal(await delivery.processQueue({ messageId: m.id }), 0);
    assert.equal(calls, 1);

    const second = await delivery.processQueue({ messageId: m.id, now: new Date(Date.now() + 3600e3) });
    assert.equal(second, 1);
    assert.equal(calls, 2);
    const third = await delivery.processQueue({ messageId: m.id, now: new Date(Date.now() + 7200e3) });
    assert.equal(third, 1);
    assert.equal(calls, 3);

    const row = await models.NotificationDelivery.findOne({ where: { messageId: m.id } });
    assert.equal(row.status, 'failed');
    assert.equal(row.attempts, 3);
    assert.match(row.lastError, /smtp down/);
    const detail = await h.api().get(url(`/${m.id}`)).set(orgA.owner.auth);
    assert.equal(detail.body.data.status, 'failed');
    assert.equal(await delivery.processQueue({ now: new Date(Date.now() + 9e6) }), 0); // never retried again

    // transient failure then success
    mailer.send = async () => { calls += 1; if (calls % 2 === 0) throw new Error('blip'); return { id: 'ok-1' }; };
    const m2 = (await compose({ channels: ['email'], audience: { passTypeIds: [passB.id] } })).body.data;
    calls = 1;
    await h.api().post(url(`/${m2.id}/send`)).set(orgA.owner.auth);
    await delivery.processQueue({ messageId: m2.id, now: new Date(Date.now() + 3600e3) });
    const ok = await models.NotificationDelivery.findOne({ where: { messageId: m2.id } });
    assert.equal(ok.status, 'delivered');
    assert.equal(ok.attempts, 2);
  } finally {
    mailer.send = original;
  }
});

test('OP-003: per-channel batch rate limit spreads big sends over several passes', async () => {
  const m = (await compose({ channels: ['push'], audience: { operational: true } })).body.data;
  await models.NotificationMessage.update({ status: 'scheduled', scheduledAt: new Date() }, { where: { id: m.id } });
  await delivery.startSending(event, m.id);
  assert.equal(await delivery.processQueue({ limits: { push: 1 }, messageId: m.id }), 1);
  assert.equal((await models.NotificationMessage.findByPk(m.id)).status, 'sending');
  await delivery.processQueue({ messageId: m.id });
  assert.equal((await models.NotificationMessage.findByPk(m.id)).status, 'sent');
});

test('schedule, cancel before sent, due-message job', async () => {
  const past = await h.api().post(url(`/${(await compose()).body.data.id}/schedule`)).set(orgA.owner.auth).send({ scheduledAt: new Date(Date.now() - 1000).toISOString() });
  assert.equal(past.status, 422);

  const a = (await compose()).body.data;
  const when = new Date(Date.now() + 3600e3);
  const sched = await h.api().post(url(`/${a.id}/schedule`)).set(orgA.owner.auth).send({ scheduledAt: when.toISOString() });
  assert.equal(sched.status, 200);
  assert.equal(sched.body.data.status, 'scheduled');
  assert.equal(await delivery.dispatchDue(new Date()), 0); // not due yet
  assert.equal((await models.NotificationMessage.findByPk(a.id)).status, 'scheduled');

  await delivery.dispatchDue(new Date(when.getTime() + 1000));
  assert.equal((await models.NotificationMessage.findByPk(a.id)).status, 'sent');
  assert.ok(await models.NotificationDelivery.count({ where: { messageId: a.id } }) > 0);

  const b = (await compose()).body.data;
  await h.api().post(url(`/${b.id}/schedule`)).set(orgA.owner.auth).send({ scheduledAt: when.toISOString() });
  const cancelled = await h.api().post(url(`/${b.id}/cancel`)).set(orgA.owner.auth);
  assert.equal(cancelled.body.data.status, 'cancelled');
  await delivery.dispatchDue(new Date(when.getTime() + 1000));
  assert.equal(await models.NotificationDelivery.count({ where: { messageId: b.id } }), 0);
  assert.equal((await h.api().post(url(`/${b.id}/send`)).set(orgA.owner.auth)).status, 409);
});

test('permissions and tenant isolation', async () => {
  const m = (await compose()).body.data;
  assert.equal((await h.api().get(url()).set(manager.auth)).status, 200);
  assert.equal((await h.api().post(url()).set(gate.auth).send(content)).status, 403);
  assert.equal((await h.api().get(url()).set(gate.auth)).status, 403);
  assert.equal((await h.api().get(url()).set(orgB.owner.auth)).status, 404);
  assert.equal((await h.api().post(`/v1/admin/events/${eventB.id}/notifications/${m.id}/send`).set(orgB.owner.auth)).status, 404);
  assert.equal((await h.api().get(`/v1/admin/events/${eventB.id}/notifications/${m.id}`).set(orgB.owner.auth)).status, 404);
  assert.equal((await h.api().get(url(`/${m.id}/deliveries`)).set(orgB.owner.auth)).status, 404);
});

test('OP-001 listeners: system messages for ticket, session, event, meeting and urgent news (never to the wrong people)', async () => {
  const ana = users.ana; const ben = users.ben; const eli = users.eli;
  const ticket = await models.Ticket.findOne({ where: { holderUserId: ana.id } });

  await listeners.onTicketIssued({ event, ticket, order: null });
  await listeners.onTicketIssued({ event, ticket, order: null }); // duplicate emit: still a single receipt
  const receipts = await models.NotificationMessage.findAll({ where: { eventId: event.id, trigger: 'ticket_issued' } });
  assert.equal(receipts.length, 1);
  assert.equal(receipts[0].kind, 'system');
  assert.equal(receipts[0].status, 'sent');
  const receiptRows = await models.NotificationDelivery.findAll({ where: { messageId: receipts[0].id } });
  assert.deepEqual([...new Set(receiptRows.map((r) => r.userId))], [ana.id]);

  // session change: only ben (saved) and eli (booked) - ana is not notified
  const session = await models.Session.create({ eventId: event.id, title: { en: 'Keynote', ar: 'الكلمة الرئيسية' }, startsAt: new Date(), endsAt: new Date(Date.now() + 3600e3), status: 'published' });
  await models.SavedSession.create({ userId: ben.id, eventId: event.id, sessionId: session.id });
  await models.SessionBooking.create({ userId: eli.id, eventId: event.id, sessionId: session.id, status: 'confirmed' });
  await listeners.onSessionChanged({ event, session, changeType: 'moved' });
  const agenda = await models.NotificationMessage.findOne({ where: { eventId: event.id, trigger: 'agenda_change' } });
  const agendaUsers = (await models.NotificationDelivery.findAll({ where: { messageId: agenda.id } })).map((r) => r.userId).sort();
  assert.deepEqual(agendaUsers, [ben.id, eli.id].sort());
  // ben has no marketing consent but system messages are operational: delivered
  assert.equal((await models.NotificationDelivery.findOne({ where: { messageId: agenda.id, userId: ben.id } })).status, 'delivered');

  // nothing saved -> no message at all
  const lonely = await models.Session.create({ eventId: event.id, title: { en: 'Lonely' }, startsAt: new Date(), endsAt: new Date(Date.now() + 3600e3), status: 'published' });
  await listeners.onSessionChanged({ event, session: lonely, changeType: 'cancelled' });
  assert.equal(await models.NotificationMessage.count({ where: { eventId: event.id, deepLink: `/sessions/${lonely.id}` } }), 0);

  // event.updated: only live fields; goes to all active ticket holders
  await listeners.onEventUpdated({ event, changes: ['description'] });
  assert.equal(await models.NotificationMessage.count({ where: { eventId: event.id, trigger: 'event_update' } }), 0);
  await listeners.onEventUpdated({ event, changes: ['startsAt'] });
  const upd = await models.NotificationMessage.findOne({ where: { eventId: event.id, trigger: 'event_update' } });
  assert.equal(await models.NotificationDelivery.count({ where: { messageId: upd.id } }), 4);

  const peer = await mkUser('fay', { marketing: false, token: true });
  const meeting = { id: crypto.randomUUID(), requesterId: ana.id, recipientId: peer.id, status: 'requested' };
  await listeners.onMeetingUpdated({ event, meeting, status: 'requested' });
  const mt = await models.NotificationMessage.findOne({ where: { eventId: event.id, trigger: 'meeting_update' } });
  assert.deepEqual((await models.NotificationDelivery.findAll({ where: { messageId: mt.id } })).map((r) => r.userId), [peer.id]);

  // urgent news only
  await listeners.onNewsPublished({ event, item: { id: crypto.randomUUID(), isUrgent: false, title: { en: 'Soft news' } } });
  assert.equal(await models.NotificationMessage.count({ where: { eventId: event.id, trigger: 'urgent_news' } }), 0);
  await listeners.onNewsPublished({ event, item: { id: crypto.randomUUID(), isUrgent: true, title: { en: 'Gate B closed', ar: 'البوابة ب مغلقة' }, excerpt: {} } });
  const urgent = await models.NotificationMessage.findOne({ where: { eventId: event.id, trigger: 'urgent_news' } });
  assert.ok(await models.NotificationDelivery.count({ where: { messageId: urgent.id, status: 'delivered' } }) >= 4);

  // through the real bus: handlers run asynchronously and failures never reach the emitter
  bus.emit('news.published', { event, item: { id: crypto.randomUUID(), isUrgent: true, title: { en: 'Via bus', ar: 'عبر الناقل' } } });
  for (let i = 0; i < 40 && !(await models.NotificationMessage.count({ where: { eventId: event.id, trigger: 'urgent_news' }, distinct: true }) > 1); i += 1) await new Promise((r) => setTimeout(r, 100));
  assert.equal(await models.NotificationMessage.count({ where: { eventId: event.id, trigger: 'urgent_news' } }), 2);
  assert.doesNotThrow(() => bus.emit('ticket.issued', { event, ticket: null, order: null }));
});
