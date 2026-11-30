'use strict';

/**
 * Community (mobile section 07) and event groups (M-11i posts, M-11j chat). Tests are named by screen id.
 * Ticket holders are created through the real purchase flow (order → pay → simulated gateway callback) so the
 * `ticket.issued` listener that joins the buyer to the event's group runs for real.
 */
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const h = require('./helpers');
const bus = require('../src/shared/bus');
const { clearCaches } = require('../src/shared/middleware/auth');
const community = require('../src/modules/community/community.service');

const { api, models } = h;
const uid = () => crypto.randomUUID();

let admin; let org; let org2; let eventA; let eventB; let passA; let passB;
let nadine; let ahmed; let sara; let gate;
let groupA; let groupB;
let interests = {};
const replies = [];

/** Bus listeners are asynchronous — poll until `fn` returns something truthy. */
async function waitFor(fn, label = 'condition', timeoutMs = 4000) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > until) throw new Error(`timed out waiting for ${label}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}
const pause = (ms = 15) => new Promise((r) => setTimeout(r, ms));

async function person(email, profile) {
  const login = await h.attendeeLogin(email);
  const user = await models.User.findOne({ where: { email } });
  await user.update(profile);
  clearCaches();
  return { id: user.id, email, auth: login.auth };
}

/** The purchase flow of the app: order → start payment → gateway callback (simulated). */
async function book(user, pass) {
  const order = await api().post('/v1/orders').set(user.auth).set('Idempotency-Key', uid()).send({ items: [{ passTypeId: pass.id, quantity: 1 }] });
  assert.equal(order.status, 201, JSON.stringify(order.body));
  if (order.body.data.status !== 'paid') {
    const pay = await api().post(`/v1/orders/${order.body.data.id}/pay`).set(user.auth);
    assert.equal(pay.status, 200, JSON.stringify(pay.body));
    const paid = await api().post(`/v1/dev/payments/${order.body.data.id}/simulate`).set(user.auth).send({ outcome: 'succeeded' });
    assert.equal(paid.status, 200, JSON.stringify(paid.body));
  }
  return order.body.data;
}

const memberOf = (groupId, user) => models.CommunityMember.findOne({ where: { communityId: groupId, userId: user.id } });
const groupOf = (event) => models.Community.findOne({ where: { eventId: event.id } });
const get = (user, path) => api().get(`/v1${path}`).set(user.auth);
const post = (user, path, body = {}) => api().post(`/v1${path}`).set(user.auth).send(body);
const del = (user, path) => api().delete(`/v1${path}`).set(user.auth);
const newPost = async (user, communityId, body, extra = {}) => {
  const res = await post(user, `/communities/${communityId}/posts`, { body, ...extra });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data;
};
const say = async (user, communityId, body) => {
  const res = await post(user, `/communities/${communityId}/messages`, { body });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  await pause(); // distinct timestamps keep the expected order obvious
  return res.body.data;
};
const createTx = async (body) => {
  const res = await api().post('/v1/platform/communities').set(admin.auth).send(body);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data;
};

before(async () => {
  await h.resetDb();
  bus.loadListeners();
  bus.on('community.reply', (p) => replies.push(p));
  await h.createPlatformAdmin();
  admin = await h.staffLogin('root@tx.test');
  org = await h.createOrgWithOwner(admin.auth, { name: 'Future Org', ownerEmail: 'owner@cm.test' });
  org2 = await h.createOrgWithOwner(admin.auth, { name: 'Other Org', ownerEmail: 'owner2@cm.test' });
  eventA = await h.createEvent(org.owner.auth);
  eventB = await h.createEvent(org2.owner.auth, { name: { en: 'Cairo AI Week', ar: 'أسبوع القاهرة للذكاء الاصطناعي' } });
  await models.Event.update({ status: 'open' }, { where: { id: [eventA.id, eventB.id] } });
  eventA = await models.Event.findByPk(eventA.id);
  eventB = await models.Event.findByPk(eventB.id);
  const pass = (event) => models.PassType.create({ eventId: event.id, key: 'standard', name: { en: 'Standard', ar: 'عادية' }, status: 'on_sale', priceMinor: 10000 });
  passA = await pass(eventA);
  passB = await pass(eventB);
  gate = await h.addTeamMember(org.owner.auth, eventA.id, { fullName: 'Gus Gate', email: 'gate@cm.test', role: 'gate_staff' });

  for (const key of ['ai', 'startups', 'marketing']) interests[key] = await models.Interest.create({ key, name: { en: key, ar: `${key}-ar` } });
  nadine = await person('nadine@cm.test', { fullName: 'Nadine Fouad', firstName: 'Nadine', lastName: 'Fouad', headline: 'Founder', company: 'Future Labs' });
  ahmed = await person('ahmed@cm.test', { fullName: 'Ahmed Samir', firstName: 'Ahmed', lastName: 'Samir', headline: 'Software developer', company: 'Cairo Tech Hub' });
  sara = await person('sara@cm.test', { fullName: 'Sara Adel', firstName: 'Sara', headline: 'founder', company: 'Delta' });
  await models.UserInterest.bulkCreate([
    { userId: nadine.id, interestId: interests.ai.id }, { userId: nadine.id, interestId: interests.startups.id },
    { userId: ahmed.id, interestId: interests.ai.id },
  ]);
  await models.EventInterest.create({ eventId: eventB.id, interestId: interests.ai.id });
});

// ── Event groups ────────────────────────────────────────────
test('M-09d → M-12a: booking an event joins its group automatically (ticket.issued)', async () => {
  const empty = await get(nadine, '/communities?scope=mine');
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.body.data, { eventGroups: [], communities: [] }); // M-12d empty state

  await book(nadine, passA);
  groupA = await waitFor(() => groupOf(eventA), 'event group');
  await waitFor(() => memberOf(groupA.id, nadine), 'auto-join');

  const mine = await get(nadine, '/communities?scope=mine&lang=ar');
  assert.equal(mine.status, 200);
  assert.equal(mine.body.data.communities.length, 0);
  assert.equal(mine.body.data.eventGroups.length, 1);
  const item = mine.body.data.eventGroups[0];
  assert.equal(item.id, groupA.id);
  assert.equal(item.kind, 'event');
  assert.equal(item.name, 'قمة رواد المستقبل');
  assert.equal(item.memberCount, 1);
  assert.equal(item.official, false);
  assert.equal(item.unreadCount, 0);
  assert.equal(item.lastActivity, null);
  assert.equal(item.event.id, eventA.id);
  assert.equal(item.event.phase, 'upcoming');

  assert.equal((await api().get('/v1/communities?scope=mine')).status, 401, 'guests must sign in');
});

test('M-11i: the event group is locked without a ticket and cannot be joined or left by hand', async () => {
  for (const res of [
    await get(sara, `/events/${eventA.id}/group`),
    await get(sara, `/communities/${groupA.id}`),
    await get(sara, `/communities/${groupA.id}/posts`),
    await get(sara, `/communities/${groupA.id}/messages`),
    await post(sara, `/communities/${groupA.id}/posts`, { body: 'let me in' }),
    await post(sara, `/communities/${groupA.id}/messages`, { body: 'let me in' }),
    await post(sara, `/communities/${groupA.id}/read`),
  ]) {
    assert.equal(res.status, 403, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'EVENT_SPACE_LOCKED');
  }
  assert.equal(await memberOf(groupA.id, sara), null);

  const join = await post(sara, `/communities/${groupA.id}/join`);
  assert.equal(join.status, 409);
  assert.equal(join.body.error.code, 'EVENT_GROUP_AUTO_MEMBERSHIP');
  const leave = await del(nadine, `/communities/${groupA.id}/membership`);
  assert.equal(leave.status, 409);
  assert.equal(leave.body.error.code, 'EVENT_GROUP_AUTO_MEMBERSHIP');
  assert.ok(await memberOf(groupA.id, nadine));

  assert.equal((await api().get(`/v1/events/${eventA.id}/group`)).status, 401);
  assert.equal((await get(nadine, `/events/${uid()}/group`)).status, 404);
  assert.equal((await get(nadine, `/communities/${uid()}`)).status, 404);
  assert.equal((await get(nadine, '/communities/not-a-uuid')).status, 404);
});

test('M-11i: GET /events/:eventId/group creates the group on first use and repairs a missing membership', async () => {
  // a ticket that exists without the listener having run (e.g. issued before this module shipped)
  const order = await models.Order.create({ eventId: eventB.id, orderNumber: 90001, buyerUserId: ahmed.id, status: 'paid' });
  await models.Ticket.create({ eventId: eventB.id, orderId: order.id, passTypeId: passB.id, holderUserId: ahmed.id, publicCode: 'TKT-CM-B1', qrToken: crypto.randomBytes(24).toString('hex'), status: 'active' });
  assert.equal(await groupOf(eventB), null);

  const res = await get(ahmed, `/events/${eventB.id}/group?lang=en`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  groupB = await groupOf(eventB);
  assert.equal(res.body.data.id, groupB.id);
  assert.equal(res.body.data.kind, 'event');
  assert.equal(res.body.data.name, 'Cairo AI Week');
  assert.equal(res.body.data.visibility, 'event');
  assert.equal(res.body.data.isMember, true);
  assert.equal(res.body.data.canJoin, false);
  assert.equal(res.body.data.canLeave, false);
  assert.equal(res.body.data.memberCount, 1);
  assert.equal(res.body.data.event.id, eventB.id);

  // the exported contract other modules call is idempotent
  const again = await community.ensureEventGroup(eventB);
  assert.equal(again.id, groupB.id);
  assert.equal(await models.Community.count({ where: { eventId: eventB.id } }), 1);
});

// ── Posts ───────────────────────────────────────────────────
let question; let ahmedPost;

test('M-12g / M-12e: create posts (type, linked event) and read the feed with the type filter', async () => {
  await book(ahmed, passA);
  await waitFor(() => memberOf(groupA.id, ahmed), 'ahmed auto-join');

  question = await newPost(nadine, groupA.id, '  Who is into AI and education? Let us meet after session 11.  ', { type: 'question' });
  assert.equal(question.type, 'question');
  assert.equal(question.body, 'Who is into AI and education? Let us meet after session 11.');
  assert.deepEqual(question.author, { id: nadine.id, fullName: 'Nadine Fouad', jobTitle: 'Founder', company: 'Future Labs', avatarUrl: null });
  assert.equal(question.isMine, true);
  assert.equal(question.likeCount, 0);
  assert.equal(question.commentCount, 0);
  assert.equal(question.pinned, false);
  assert.equal(question.fromOrganizer, false);
  assert.ok(!Number.isNaN(Date.parse(question.createdAt)), 'ISO time, relative time is the client’s job');
  await pause();

  ahmedPost = await newPost(ahmed, groupA.id, 'Are the opening slides available?', { linkedEventId: eventB.id, imageUrl: 'https://cdn.tx.test/p.png' });
  assert.equal(ahmedPost.type, 'post');
  assert.equal(ahmedPost.linkedEvent.id, eventB.id);
  assert.equal(ahmedPost.imageUrl, 'https://cdn.tx.test/p.png');

  const bad = [
    await post(nadine, `/communities/${groupA.id}/posts`, { body: 'x'.repeat(1001) }),
    await post(nadine, `/communities/${groupA.id}/posts`, { body: '   ' }),
    await post(nadine, `/communities/${groupA.id}/posts`, { body: 'hi', type: 'announcement' }), // organizer only
    await post(nadine, `/communities/${groupA.id}/posts`, { body: 'hi', type: 'rant' }),
  ];
  for (const res of bad) assert.equal(res.status, 422, JSON.stringify(res.body));
  const draft = await h.createEvent(org.owner.auth, { name: { en: 'Draft event' } });
  const linkDraft = await post(nadine, `/communities/${groupA.id}/posts`, { body: 'hi', linkedEventId: draft.id });
  assert.equal(linkDraft.status, 422);
  assert.equal(linkDraft.body.error.code, 'LINKED_EVENT_NOT_FOUND');

  const feed = await get(ahmed, `/communities/${groupA.id}/posts`);
  assert.equal(feed.status, 200);
  assert.deepEqual(feed.body.data.map((p) => p.id), [ahmedPost.id, question.id], 'newest first');
  assert.equal(feed.body.meta.total, 2);
  assert.equal(feed.body.data[1].isMine, false);
  assert.equal(feed.body.data[0].isMine, true);

  const questions = await get(ahmed, `/communities/${groupA.id}/posts?type=question`);
  assert.deepEqual(questions.body.data.map((p) => p.id), [question.id]);
  assert.equal((await get(ahmed, `/communities/${groupA.id}/posts?type=nope`)).status, 422);
  assert.equal((await models.Community.findByPk(groupA.id)).postCount, 2);
});

let c1; let r1; let r2;

test('M-12f: comments, one level of replies, likes and counts; community.reply is emitted (never to yourself)', async () => {
  let res = await post(ahmed, `/posts/${question.id}/comments`, { body: 'I asked: who decides when we disagree?' });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  c1 = res.body.data;
  assert.equal(c1.parentId, null);
  assert.equal(c1.isPostAuthor, false);
  assert.equal(c1.isMine, true);
  await pause();

  res = await post(nadine, `/posts/${question.id}/comments`, { body: 'Great question, what did you decide?', parentId: c1.id });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  r1 = res.body.data;
  assert.equal(r1.parentId, c1.id);
  assert.equal(r1.isPostAuthor, true, '«الكاتب»');
  await pause();

  res = await post(ahmed, `/posts/${question.id}/comments`, { body: 'We wrote the roles down first.', parentId: r1.id });
  assert.equal(res.status, 201);
  r2 = res.body.data;
  assert.equal(r2.parentId, c1.id, 'a reply to a reply stays on the same top-level comment');
  await pause();

  res = await post(nadine, `/posts/${question.id}/comments`, { body: 'Thanks all!' }); // on her own post — nobody to notify
  assert.equal(res.status, 201);
  const c2 = res.body.data;

  assert.equal((await post(ahmed, `/posts/${question.id}/comments`, { body: 'x'.repeat(501) })).status, 422);
  const orphan = await post(ahmed, `/posts/${question.id}/comments`, { body: 'hi', parentId: uid() });
  assert.equal(orphan.status, 422);
  assert.equal(orphan.body.error.code, 'PARENT_COMMENT_NOT_FOUND');

  // likes are idempotent and counted
  assert.deepEqual((await post(ahmed, `/posts/${question.id}/like`)).body.data, { id: question.id, liked: true, likeCount: 1 });
  assert.equal((await post(ahmed, `/posts/${question.id}/like`)).body.data.likeCount, 1);
  assert.equal((await post(nadine, `/posts/${question.id}/like`)).body.data.likeCount, 2);
  assert.deepEqual((await del(nadine, `/posts/${question.id}/like`)).body.data, { id: question.id, liked: false, likeCount: 1 });
  assert.equal((await post(nadine, `/comments/${c1.id}/like`)).body.data.likeCount, 1);
  assert.equal((await post(ahmed, `/comments/${c1.id}/like`)).body.data.likeCount, 2);
  assert.equal((await del(ahmed, `/comments/${c1.id}/like`)).body.data.likeCount, 1);

  const detail = await get(ahmed, `/posts/${question.id}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.data.commentCount, 4);
  assert.equal(detail.body.data.likeCount, 1);
  assert.equal(detail.body.data.likedByMe, true);
  assert.equal(detail.body.data.community.id, groupA.id);
  assert.equal((await get(nadine, `/posts/${question.id}`)).body.data.likedByMe, false);

  const list = await get(nadine, `/posts/${question.id}/comments`);
  assert.equal(list.status, 200);
  assert.deepEqual(list.body.data.map((c) => c.id), [c1.id, c2.id], 'top-level, oldest first');
  assert.equal(list.body.meta.total, 2);
  assert.equal(list.body.commentCount, 4);
  assert.deepEqual(list.body.data[0].replies.map((c) => c.id), [r1.id, r2.id]);
  assert.equal(list.body.data[0].replyCount, 2);
  assert.equal(list.body.data[0].likedByMe, true);
  assert.equal(list.body.data[0].likeCount, 1);
  assert.equal(list.body.data[0].author.fullName, 'Ahmed Samir');
  assert.equal(list.body.data[0].replies[0].isPostAuthor, true);

  // notifications: comment on my post → me; reply to my comment → me; nothing for my own actions
  await waitFor(() => replies.length >= 2, 'community.reply events');
  await pause(100);
  const seen = replies.map((p) => ({ to: p.toUserId, actor: p.actorId, comment: p.comment.id, kind: p.kind }));
  assert.deepEqual(seen, [
    { to: nadine.id, actor: ahmed.id, comment: c1.id, kind: 'comment' },
    { to: ahmed.id, actor: nadine.id, comment: r1.id, kind: 'reply' },
    { to: nadine.id, actor: ahmed.id, comment: r2.id, kind: 'reply' },
  ]);
  assert.ok(replies.every((p) => p.toUserId !== p.actorId && p.post.id === question.id && p.community.id === groupA.id));
});

test('M-12f: authors delete their own posts and comments — nobody else can', async () => {
  let res = await del(ahmed, `/posts/${question.id}`);
  assert.equal(res.status, 403);
  assert.equal(res.body.error.code, 'NOT_AUTHOR');
  res = await del(nadine, `/comments/${c1.id}`);
  assert.equal(res.status, 403);
  assert.equal(res.body.error.code, 'NOT_AUTHOR');

  assert.equal((await del(ahmed, `/comments/${r2.id}`)).status, 204);
  assert.equal((await get(ahmed, `/posts/${question.id}`)).body.data.commentCount, 3);
  assert.equal((await del(ahmed, `/comments/${r2.id}`)).status, 404);
  assert.equal((await post(nadine, `/comments/${r2.id}/like`)).status, 404);

  // deleting a top-level comment takes its replies out of the thread and the count
  assert.equal((await del(ahmed, `/comments/${c1.id}`)).status, 204);
  assert.equal((await get(ahmed, `/posts/${question.id}`)).body.data.commentCount, 1);
  const list = await get(nadine, `/posts/${question.id}/comments`);
  assert.equal(list.body.data.length, 1);
  assert.equal((await post(ahmed, `/comments/${r1.id}/like`)).status, 404, 'a reply of a deleted comment is gone too');

  const temp = await newPost(nadine, groupA.id, 'delete me');
  assert.equal((await models.Community.findByPk(groupA.id)).postCount, 3);
  assert.equal((await del(nadine, `/posts/${temp.id}`)).status, 204);
  assert.equal((await get(nadine, `/posts/${temp.id}`)).status, 404);
  assert.equal((await get(nadine, `/posts/${temp.id}/comments`)).status, 404);
  assert.equal((await models.Community.findByPk(groupA.id)).postCount, 2);
  assert.equal((await models.CommunityPost.findByPk(temp.id)).status, 'deleted', 'the row is kept');
});

// ── Chat ────────────────────────────────────────────────────
const chatIds = [];

test('M-11j: group chat — newest page, before/after cursors, validation, «متصل الآن»', async () => {
  for (let i = 1; i <= 5; i += 1) chatIds.push((await say(i % 2 ? nadine : ahmed, groupA.id, `message ${i}`)).id);

  const latest = await get(nadine, `/communities/${groupA.id}/messages?limit=2`);
  assert.equal(latest.status, 200, JSON.stringify(latest.body));
  assert.deepEqual(latest.body.data.map((m) => m.body), ['message 4', 'message 5'], 'chronological');
  assert.equal(latest.body.meta.hasMore, true);
  assert.equal(latest.body.meta.oldestId, chatIds[3]);
  assert.equal(latest.body.meta.newestId, chatIds[4]);
  assert.equal(latest.body.meta.memberCount, 2);
  assert.equal(latest.body.data[0].isMine, false);
  assert.equal(latest.body.data[1].isMine, true);
  assert.deepEqual(latest.body.data[0].author, { id: ahmed.id, fullName: 'Ahmed Samir', jobTitle: 'Software developer', company: 'Cairo Tech Hub', avatarUrl: null });

  const older = await get(nadine, `/communities/${groupA.id}/messages?limit=2&before=${latest.body.meta.oldestId}`);
  assert.deepEqual(older.body.data.map((m) => m.body), ['message 2', 'message 3']);
  assert.equal(older.body.meta.hasMore, true);
  const oldest = await get(nadine, `/communities/${groupA.id}/messages?limit=2&before=${older.body.meta.oldestId}`);
  assert.deepEqual(oldest.body.data.map((m) => m.body), ['message 1']);
  assert.equal(oldest.body.meta.hasMore, false);

  // polling for what is new
  const none = await get(nadine, `/communities/${groupA.id}/messages?after=${chatIds[4]}`);
  assert.deepEqual(none.body.data, []);
  assert.equal(none.body.meta.hasMore, false);
  const newer = await get(nadine, `/communities/${groupA.id}/messages?after=${chatIds[1]}&limit=2`);
  assert.deepEqual(newer.body.data.map((m) => m.body), ['message 3', 'message 4']);
  assert.equal(newer.body.meta.hasMore, true);
  const third = await models.CommunityMessage.findByPk(chatIds[2]);
  const byTime = await get(nadine, `/communities/${groupA.id}/messages?after=${encodeURIComponent(third.createdAt.toISOString())}`);
  assert.deepEqual(byTime.body.data.map((m) => m.body), ['message 4', 'message 5']);
  const beforeTime = await get(nadine, `/communities/${groupA.id}/messages?before=${encodeURIComponent(third.createdAt.toISOString())}`);
  assert.deepEqual(beforeTime.body.data.map((m) => m.body), ['message 1', 'message 2']);

  assert.equal((await get(nadine, `/communities/${groupA.id}/messages?before=${chatIds[0]}&after=${chatIds[1]}`)).status, 422);
  assert.equal((await get(nadine, `/communities/${groupA.id}/messages?after=yesterday-ish`)).status, 422);
  const unknown = await get(nadine, `/communities/${groupA.id}/messages?after=${uid()}`);
  assert.equal(unknown.status, 422);
  assert.equal(unknown.body.error.code, 'INVALID_CURSOR');
  assert.equal((await post(nadine, `/communities/${groupA.id}/messages`, { body: 'x'.repeat(1001) })).status, 422);
  assert.equal((await post(nadine, `/communities/${groupA.id}/messages`, { body: '' })).status, 422);

  // both were active just now; someone last seen 10 minutes ago is no longer «متصل»
  assert.equal(latest.body.meta.onlineCount, 2);
  await models.CommunityMember.update({ lastSeenAt: new Date(Date.now() - 10 * 60_000) }, { where: { communityId: groupA.id, userId: ahmed.id } });
  assert.equal((await get(nadine, `/communities/${groupA.id}/messages?limit=1`)).body.meta.onlineCount, 1);
  assert.equal((await get(nadine, `/communities/${groupA.id}`)).body.data.onlineCount, 1);
  await get(ahmed, `/communities/${groupA.id}/posts`); // any community call marks him present again
  assert.equal((await get(nadine, `/communities/${groupA.id}`)).body.data.onlineCount, 2);
});

test('M-12a: my groups show unread (other people’s posts + messages since I last read) and the last activity', async () => {
  const read = await post(nadine, `/communities/${groupA.id}/read`);
  assert.equal(read.status, 200);
  assert.equal(read.body.data.unreadCount, 0);
  assert.ok(read.body.data.lastReadAt);
  await pause();

  await say(nadine, groupA.id, 'my own message is not unread for me');
  await newPost(ahmed, groupA.id, 'Coffee after the workshop?', { type: 'tip' });
  await pause();
  await say(ahmed, groupA.id, '  See you   at the business lounge  ');

  const mine = await get(nadine, '/communities?scope=mine');
  const item = mine.body.data.eventGroups.find((g) => g.id === groupA.id);
  assert.equal(item.unreadCount, 2);
  assert.equal(item.memberCount, 2);
  assert.equal(item.lastActivity.kind, 'message');
  assert.equal(item.lastActivity.preview, 'See you at the business lounge');
  assert.equal(item.lastActivity.authorName, 'Ahmed');
  assert.ok(!Number.isNaN(Date.parse(item.lastActivity.at)));
  assert.equal((await get(nadine, `/communities/${groupA.id}`)).body.data.unreadCount, 2);

  // Ahmed sees Nadine's message as unread, not his own things
  const his = (await get(ahmed, '/communities?scope=mine')).body.data.eventGroups.find((g) => g.id === groupA.id);
  assert.ok(his.unreadCount >= 1);

  await post(nadine, `/communities/${groupA.id}/read`);
  const after = (await get(nadine, '/communities?scope=mine')).body.data.eventGroups.find((g) => g.id === groupA.id);
  assert.equal(after.unreadCount, 0);

  // capped at 99
  await models.CommunityMessage.bulkCreate(Array.from({ length: 120 }, (_, i) => ({ communityId: groupA.id, userId: ahmed.id, body: `bulk ${i}` })));
  assert.equal((await get(nadine, '/communities?scope=mine')).body.data.eventGroups.find((g) => g.id === groupA.id).unreadCount, 99);
  await models.CommunityMessage.destroy({ where: { communityId: groupA.id, body: { [h.sequelize.Sequelize.Op.like]: 'bulk %' } } });
});

// ── Organizer ───────────────────────────────────────────────
test('M-11i «مثبّت · من المنظّم»: the organizer posts announcements, pins and hides in the event’s own group', async () => {
  const base = `/v1/admin/events/${eventA.id}/group/posts`;
  const createdRes = await api().post(base).set(org.owner.auth).send({ body: 'The investors session moved to the main stage. Same time, 1:30 pm.', pinned: true });
  assert.equal(createdRes.status, 201, JSON.stringify(createdRes.body));
  const pinned = createdRes.body.data;
  assert.equal(pinned.type, 'announcement');
  assert.equal(pinned.pinned, true);
  assert.equal(pinned.fromOrganizer, true);

  const feed = await get(nadine, `/communities/${groupA.id}/posts?lang=en`);
  assert.equal(feed.body.data[0].id, pinned.id, 'pinned first');
  assert.equal(feed.body.data[0].pinned, true);
  assert.equal(feed.body.data[0].fromOrganizer, true);
  assert.equal(feed.body.data[0].isMine, false);
  assert.equal(feed.body.data[0].author.fullName, 'Future Org', 'attendees see the organizer, not the staff account');
  assert.equal(feed.body.data[0].author.isOrganizer, true);
  assert.equal(feed.body.data[0].author.id, null);
  const mine = (await get(nadine, '/communities?scope=mine')).body.data.eventGroups.find((g) => g.id === groupA.id);
  assert.equal(mine.lastActivity.fromOrganizer, true);
  assert.equal(mine.lastActivity.authorName, 'Future Org');
  assert.equal(mine.lastActivity.postType, 'announcement');

  // an attendee cannot delete or impersonate the organizer post; commenting on it notifies nobody
  assert.equal((await del(nadine, `/posts/${pinned.id}`)).status, 403);
  const before = replies.length;
  assert.equal((await post(nadine, `/posts/${pinned.id}/comments`, { body: 'Thanks!' })).status, 201);
  await pause(100);
  assert.equal(replies.length, before);

  // pin a member's post, then unpin
  let res = await api().patch(`${base}/${question.id}`).set(org.owner.auth).send({ pinned: true });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.pinned, true);
  assert.equal(res.body.data.author.fullName, 'Nadine Fouad');
  assert.equal((await get(ahmed, `/posts/${question.id}`)).body.data.pinned, true);
  res = await api().patch(`${base}/${question.id}`).set(org.owner.auth).send({ pinned: false });
  assert.equal(res.body.data.pinned, false);

  // members' posts cannot be rewritten or deleted by the organizer — only hidden
  res = await api().patch(`${base}/${question.id}`).set(org.owner.auth).send({ body: 'edited by staff' });
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, 'NOT_ORGANIZER_POST');
  res = await api().delete(`${base}/${question.id}`).set(org.owner.auth);
  assert.equal(res.status, 409);

  const spam = await newPost(ahmed, groupA.id, 'Buy my course!!!');
  res = await api().patch(`${base}/${spam.id}`).set(org.owner.auth).send({ hidden: true });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.status, 'hidden');
  assert.equal(res.body.data.hiddenReason, 'organizer');
  assert.equal((await get(ahmed, `/posts/${spam.id}`)).status, 404, 'hidden for everyone, including its author');
  assert.ok(!(await get(nadine, `/communities/${groupA.id}/posts`)).body.data.some((p) => p.id === spam.id));
  res = await api().patch(`${base}/${spam.id}`).set(org.owner.auth).send({ pinned: true });
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, 'POST_HIDDEN');

  // organizer list shows hidden rows too and can filter
  const list = await api().get(base).set(org.owner.auth);
  assert.equal(list.status, 200);
  assert.ok(list.body.data.some((p) => p.id === spam.id && p.status === 'hidden'));
  assert.equal(list.body.group.id, groupA.id);
  const hiddenOnly = await api().get(`${base}?status=hidden`).set(org.owner.auth);
  assert.deepEqual(hiddenOnly.body.data.map((p) => p.id), [spam.id]);
  const organizerOnly = await api().get(`${base}?fromOrganizer=true`).set(org.owner.auth);
  assert.deepEqual(organizerOnly.body.data.map((p) => p.id), [pinned.id]);

  // edit + delete own announcement
  res = await api().patch(`${base}/${pinned.id}`).set(org.owner.auth).send({ body: 'Updated: main stage, 1:30 pm.', pinned: false });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.body, 'Updated: main stage, 1:30 pm.');
  assert.equal((await api().delete(`${base}/${pinned.id}`).set(org.owner.auth)).status, 204);
  assert.equal((await get(nadine, `/posts/${pinned.id}`)).status, 404);
  assert.equal((await api().get(`${base}/${pinned.id}`).set(org.owner.auth)).status, 404);

  // permissions & tenancy
  assert.equal((await api().post(base).set(gate.auth).send({ body: 'hi' })).status, 403, 'gate staff cannot post');
  assert.equal((await api().get(base).set(gate.auth)).status, 403);
  assert.equal((await api().get(base).set(org2.owner.auth)).status, 404, 'another organization');
  assert.equal((await api().post(base).set(nadine.auth).send({ body: 'hi' })).status, 404, 'attendees have no role on the event');
  assert.equal((await api().get(base)).status, 401);

  const actions = (await models.AuditEvent.findAll({ where: { eventId: eventA.id, objectType: 'community_post' } })).map((a) => a.action);
  for (const action of ['community.post.created', 'community.post.updated', 'community.post.hidden', 'community.post.deleted']) assert.ok(actions.includes(action), `audited: ${action}`);
});

// ── TX communities ──────────────────────────────────────────
let ai; let marketing; let makers; let draftCommunity;

test('platform: CRUD of TX communities (platform team only, validated, audited)', async () => {
  ai = await createTx({
    name: { en: 'AI in the region', ar: 'الذكاء الاصطناعي في المنطقة' },
    tagline: { en: 'News and experiences', ar: 'أخبار وتجارب' },
    description: { en: 'A space to share AI news in the Middle East.', ar: 'مساحة لتبادل الأخبار والتجارب حول الذكاء الاصطناعي.' },
    rules: [{ en: 'Respect everyone', ar: 'احترم الجميع' }, { en: 'No ads', ar: 'لا إعلانات' }, { en: 'No personal data of others', ar: 'لا تشارك بيانات شخصية لغيرك' }],
    imageUrl: 'https://cdn.tx.test/ai.png',
    interestIds: [interests.ai.id, interests.startups.id],
    featured: true,
  });
  assert.equal(ai.kind, 'tx');
  assert.equal(ai.official, true, '«من فريق TX»');
  assert.equal(ai.status, 'active');
  assert.deepEqual([...ai.interestIds].sort(), [interests.ai.id, interests.startups.id].sort());
  marketing = await createTx({ name: { en: 'Digital marketing', ar: 'التسويق الرقمي' }, interestIds: [interests.marketing.id] });
  makers = await createTx({ name: { en: 'Event makers', ar: 'صنّاع الفعاليات' }, tagline: { ar: 'للمنظمين ومديري الفعاليات', en: 'For organizers' } });
  draftCommunity = await createTx({ name: { en: 'Not ready' }, status: 'draft', interestIds: [interests.ai.id] });

  let res = await api().post('/v1/platform/communities').set(admin.auth).send({ name: { en: 'X' }, interestIds: [uid()] });
  assert.equal(res.status, 422);
  assert.equal(res.body.error.code, 'INTEREST_NOT_FOUND');
  assert.equal((await api().post('/v1/platform/communities').set(admin.auth).send({ name: {} })).status, 422);
  for (const auth of [org.owner.auth, nadine.auth]) {
    assert.equal((await api().post('/v1/platform/communities').set(auth).send({ name: { en: 'Mine' } })).status, 403, 'users cannot create communities');
    assert.equal((await api().get('/v1/platform/communities').set(auth)).status, 403);
  }

  res = await api().patch(`/v1/platform/communities/${marketing.id}`).set(admin.auth).send({ tagline: { en: 'Campaigns and tools' }, interestIds: [interests.marketing.id, interests.startups.id] });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.tagline.en, 'Campaigns and tools');
  assert.equal(res.body.data.interestIds.length, 2);
  res = await api().patch(`/v1/platform/communities/${marketing.id}`).set(admin.auth).send({ interestIds: [interests.marketing.id] });
  assert.deepEqual(res.body.data.interestIds, [interests.marketing.id]);

  const list = await api().get('/v1/platform/communities').set(admin.auth);
  assert.equal(list.status, 200);
  assert.equal(list.body.meta.total, 4, 'TX communities only — event groups are not listed');
  assert.equal(list.body.data[0].id, ai.id, 'featured first');
  assert.equal((await api().get('/v1/platform/communities?q=marketing').set(admin.auth)).body.data.length, 1);
  assert.equal((await api().get('/v1/platform/communities?status=draft').set(admin.auth)).body.data[0].id, draftCommunity.id);
  assert.equal((await api().get(`/v1/platform/communities/${ai.id}`).set(admin.auth)).body.data.rules.length, 3);
  assert.equal((await api().get(`/v1/platform/communities/${groupA.id}`).set(admin.auth)).status, 404);

  const gone = await createTx({ name: { en: 'Old one' } });
  assert.equal((await api().delete(`/v1/platform/communities/${gone.id}`).set(admin.auth)).status, 204);
  assert.equal((await models.Community.findByPk(gone.id)).status, 'archived');
  assert.equal((await get(nadine, `/communities/${gone.id}`)).status, 404);

  const actions = (await models.AuditEvent.findAll({ where: { objectType: 'community' } })).map((a) => a.action);
  for (const action of ['community.created', 'community.updated', 'community.archived']) assert.ok(actions.includes(action), `audited: ${action}`);
});

test('M-12b / Home: discover — featured, «يطابق N من اهتماماتك», search, interest chip, suggestions', async () => {
  const res = await get(nadine, '/communities?scope=discover&lang=ar');
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.featured.id, ai.id);
  assert.equal(res.body.featured.name, 'الذكاء الاصطناعي في المنطقة');
  assert.equal(res.body.featured.matchedInterests, 2);
  assert.equal(res.body.featured.official, true);
  assert.equal(res.body.featured.postsThisWeek, 0);
  assert.equal(res.body.featured.memberCount, 0);
  assert.deepEqual(res.body.data.map((c) => c.id).sort(), [marketing.id, makers.id].sort(), 'no drafts, no archived, no event groups, featured not repeated');
  assert.equal(res.body.meta.total, 2);
  assert.equal(res.body.data.find((c) => c.id === makers.id).tagline, 'للمنظمين ومديري الفعاليات');
  assert.ok(res.body.data.every((c) => c.matchedInterests === 0 && c.isMember === false && c.kind === 'tx'));

  // Ahmed only shares «ai»
  assert.equal((await get(ahmed, '/communities?scope=discover')).body.featured.matchedInterests, 1);

  const search = await get(nadine, `/communities?scope=discover&q=${encodeURIComponent('التسويق')}`);
  assert.equal(search.body.featured, null);
  assert.deepEqual(search.body.data.map((c) => c.id), [marketing.id]);
  const chip = await get(nadine, '/communities?scope=discover&interest=marketing');
  assert.deepEqual(chip.body.data.map((c) => c.id), [marketing.id]);
  const chipById = await get(nadine, `/communities?scope=discover&interest=${interests.ai.id}`);
  assert.equal(chipById.body.featured.id, ai.id);
  assert.deepEqual(chipById.body.data, []);
  assert.deepEqual((await get(nadine, '/communities?scope=discover&interest=unknown-key')).body.data, []);
  const paged = await get(nadine, '/communities?scope=discover&pageSize=1&page=2');
  assert.equal(paged.body.data.length, 1);
  assert.equal(paged.body.meta.totalPages, 2);
  assert.equal((await get(nadine, '/communities?scope=elsewhere')).status, 422);

  const suggested = await get(nadine, '/communities/suggested?limit=2&lang=en');
  assert.equal(suggested.status, 200, JSON.stringify(suggested.body));
  assert.equal(suggested.body.data.length, 2);
  assert.equal(suggested.body.data[0].id, ai.id, 'best interest match first');
  assert.equal(suggested.body.data[0].name, 'AI in the region');
  assert.equal(suggested.body.data[0].matchedInterests, 2);
  // the exported contract the Home screen calls returns the same cards
  const user = await models.User.findByPk(nadine.id);
  assert.deepEqual(JSON.parse(JSON.stringify(await community.suggestedFor(user, { limit: 2, lang: 'en' }))), suggested.body.data);
  assert.equal((await community.suggestedFor(null, { limit: 10 })).length, 3, 'signed-out Home gets the public list');
});

test('M-12c: a non-member reads About (stats, rules) but must join to see posts and chat; join / leave', async () => {
  const about = await get(nadine, `/communities/${ai.id}?lang=ar`);
  assert.equal(about.status, 200, JSON.stringify(about.body));
  const a = about.body.data;
  assert.equal(a.isMember, false);
  assert.equal(a.canJoin, true);
  assert.equal(a.visibility, 'public');
  assert.equal(a.official, true);
  assert.equal(a.memberCount, 0);
  assert.equal(a.description, 'مساحة لتبادل الأخبار والتجارب حول الذكاء الاصطناعي.');
  assert.deepEqual(a.rules, ['احترم الجميع', 'لا إعلانات', 'لا تشارك بيانات شخصية لغيرك']);
  assert.deepEqual(a.stats, { relatedEvents: 1, membersInYourField: 0, postsThisWeek: 0 });
  assert.deepEqual(a.interests.map((i) => i.key).sort(), ['ai', 'startups']);
  assert.equal(a.event, null);

  for (const res of [
    await get(nadine, `/communities/${ai.id}/posts`),
    await get(nadine, `/communities/${ai.id}/messages`),
    await post(nadine, `/communities/${ai.id}/posts`, { body: 'hello' }),
    await post(nadine, `/communities/${ai.id}/messages`, { body: 'hello' }),
    await post(nadine, `/communities/${ai.id}/read`),
  ]) {
    assert.equal(res.status, 403, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'COMMUNITY_JOIN_REQUIRED');
  }
  assert.equal((await get(nadine, `/communities/${draftCommunity.id}`)).status, 404);
  assert.equal((await post(nadine, `/communities/${draftCommunity.id}/join`)).status, 404);

  let res = await post(nadine, `/communities/${ai.id}/join`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.data, { id: ai.id, isMember: true, memberCount: 1 });
  assert.equal((await post(nadine, `/communities/${ai.id}/join`)).body.data.memberCount, 1, 'joining twice changes nothing');
  assert.equal((await get(nadine, `/communities/${ai.id}/posts`)).status, 200);
  assert.equal((await get(nadine, `/communities/${ai.id}/messages`)).status, 200);

  // others in my field: Sara has the same job title (case-insensitive), Ahmed shares an interest
  await post(sara, `/communities/${ai.id}/join`);
  await post(ahmed, `/communities/${ai.id}/join`);
  const joined = (await get(nadine, `/communities/${ai.id}`)).body.data;
  assert.equal(joined.isMember, true);
  assert.equal(joined.canJoin, false);
  assert.equal(joined.canLeave, true);
  assert.equal(joined.memberCount, 3);
  assert.equal(joined.stats.membersInYourField, 2);
  assert.equal((await get(sara, `/communities/${ai.id}`)).body.data.stats.membersInYourField, 1, 'Sara: same title as Nadine, nothing in common with Ahmed');

  // my groups: TX communities are listed apart from event groups; discover no longer offers it
  const mine = (await get(nadine, '/communities?scope=mine&lang=en')).body.data;
  assert.deepEqual(mine.communities.map((c) => c.id), [ai.id]);
  assert.equal(mine.communities[0].official, true);
  assert.equal(mine.communities[0].kind, 'tx');
  assert.equal(mine.communities[0].event, null);
  assert.deepEqual(mine.eventGroups.map((c) => c.id), [groupA.id]);
  const discover = await get(nadine, '/communities?scope=discover');
  assert.equal(discover.body.featured, null);
  assert.ok(!discover.body.data.some((c) => c.id === ai.id));

  res = await del(sara, `/communities/${ai.id}/membership`);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.data, { id: ai.id, isMember: false, memberCount: 2 });
  assert.equal((await get(sara, `/communities/${ai.id}/posts`)).status, 403);
  assert.equal((await del(sara, `/communities/${ai.id}/membership`)).body.data.memberCount, 2, 'leaving twice changes nothing');
});

// ── Reports & moderation ────────────────────────────────────
test('M-12h: report → the platform team hides or dismisses; hidden content disappears for everyone', async () => {
  const bad = await newPost(ahmed, ai.id, 'Join my pyramid scheme', { type: 'tip' });
  const fine = await newPost(ahmed, ai.id, 'Which tools measure campaigns best?', { type: 'question' });
  const comment = (await post(ahmed, `/posts/${fine.id}/comments`, { body: 'Honest opinions only' })).body.data;
  assert.equal((await get(nadine, `/communities/${ai.id}`)).body.data.stats.postsThisWeek, 2);

  let res = await post(nadine, `/posts/${bad.id}/report`, { reason: 'spam', note: 'obvious scam' });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.equal(res.body.data.reported, true);
  res = await post(nadine, `/posts/${bad.id}/report`, { reason: 'abuse' });
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, 'ALREADY_REPORTED');
  res = await post(ahmed, `/posts/${bad.id}/report`, { reason: 'spam' });
  assert.equal(res.status, 422);
  assert.equal(res.body.error.code, 'CANNOT_REPORT_OWN');
  assert.equal((await post(nadine, `/posts/${bad.id}/report`, { reason: 'boring' })).status, 422);
  assert.equal((await post(sara, `/posts/${bad.id}/report`, { reason: 'spam' })).status, 403, 'not a member — cannot even see it');
  res = await post(nadine, `/comments/${comment.id}/report`, { reason: 'other' });
  assert.equal(res.status, 201, JSON.stringify(res.body));

  // the author learns nothing about the report
  const seenByAuthor = JSON.stringify((await get(ahmed, `/posts/${bad.id}`)).body.data);
  assert.ok(!seenByAuthor.includes('report') && !seenByAuthor.includes(nadine.id));

  assert.equal((await api().get('/v1/platform/moderation/reports').set(nadine.auth)).status, 403);
  assert.equal((await api().get('/v1/platform/moderation/reports').set(org.owner.auth)).status, 403);
  const queue = await api().get('/v1/platform/moderation/reports').set(admin.auth);
  assert.equal(queue.status, 200, JSON.stringify(queue.body));
  assert.equal(queue.body.meta.total, 2);
  const postReport = queue.body.data.find((r) => r.target.type === 'post');
  const commentReport = queue.body.data.find((r) => r.target.type === 'comment');
  assert.equal(postReport.reason, 'spam');
  assert.equal(postReport.note, 'obvious scam');
  assert.equal(postReport.status, 'open');
  assert.equal(postReport.target.body, 'Join my pyramid scheme');
  assert.equal(postReport.target.author.id, ahmed.id);
  assert.equal(postReport.reporter.id, nadine.id);
  assert.equal(postReport.community.id, ai.id);
  assert.equal(postReport.reportCount, 1);
  assert.equal(commentReport.target.postId, fine.id);
  assert.equal((await api().get('/v1/platform/moderation/reports?targetType=comment').set(admin.auth)).body.data.length, 1);

  // hide
  res = await api().post(`/v1/platform/moderation/reports/${postReport.id}/resolve`).set(admin.auth).send({ action: 'hide', note: 'scam' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.status, 'resolved');
  assert.equal(res.body.data.resolution, 'hide');
  assert.equal(res.body.data.target.status, 'hidden');
  for (const viewer of [ahmed, nadine]) {
    assert.equal((await get(viewer, `/posts/${bad.id}`)).status, 404);
    assert.deepEqual((await get(viewer, `/communities/${ai.id}/posts`)).body.data.map((p) => p.id), [fine.id]);
  }
  assert.equal((await post(nadine, `/posts/${bad.id}/like`)).status, 404);
  assert.equal((await post(nadine, `/posts/${bad.id}/comments`, { body: 'still here?' })).status, 404);
  const row = await models.CommunityPost.findByPk(bad.id);
  assert.equal(row.status, 'hidden', 'the row is kept');
  assert.equal(row.hiddenReason, 'moderation');
  assert.equal((await models.Community.findByPk(ai.id)).postCount, 1);
  res = await api().post(`/v1/platform/moderation/reports/${postReport.id}/resolve`).set(admin.auth).send({ action: 'dismiss' });
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, 'REPORT_ALREADY_RESOLVED');

  // dismiss leaves the comment alone
  res = await api().post(`/v1/platform/moderation/reports/${commentReport.id}/resolve`).set(admin.auth).send({ action: 'dismiss' });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.resolution, 'dismiss');
  assert.equal((await get(nadine, `/posts/${fine.id}/comments`)).body.data.length, 1);
  assert.equal((await api().post(`/v1/platform/moderation/reports/${commentReport.id}/resolve`).set(admin.auth).send({ action: 'burn' })).status, 422);
  assert.equal((await api().post(`/v1/platform/moderation/reports/${uid()}/resolve`).set(admin.auth).send({ action: 'hide' })).status, 404);
  assert.equal((await api().post(`/v1/platform/moderation/reports/${commentReport.id}/resolve`).set(nadine.auth).send({ action: 'hide' })).status, 403);

  // hiding a reported comment repairs the post's counter
  const rude = (await post(ahmed, `/posts/${fine.id}/comments`, { body: 'rude words' })).body.data;
  assert.equal((await get(nadine, `/posts/${fine.id}`)).body.data.commentCount, 2);
  const rudeReport = (await post(nadine, `/comments/${rude.id}/report`, { reason: 'harassment' })).body.data;
  res = await api().post(`/v1/platform/moderation/reports/${rudeReport.id}/resolve`).set(admin.auth).send({ action: 'hide' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal((await get(nadine, `/posts/${fine.id}`)).body.data.commentCount, 1);
  assert.equal((await del(ahmed, `/comments/${rude.id}`)).status, 404);

  assert.equal((await api().get('/v1/platform/moderation/reports').set(admin.auth)).body.meta.total, 0);
  assert.equal((await api().get('/v1/platform/moderation/reports?status=resolved').set(admin.auth)).body.meta.total, 3);
  const actions = (await models.AuditEvent.findAll({ where: { action: ['community.report.hidden', 'community.report.dismissed'] } })).map((x) => x.action).sort();
  assert.deepEqual(actions, ['community.report.dismissed', 'community.report.hidden', 'community.report.hidden']);
});

// ── Isolation & clean-up ────────────────────────────────────
test('cross-event isolation: content, cursors and admin routes of one event never open through another', async () => {
  // Ahmed is in both event groups, Nadine only in A
  const postB = await newPost(ahmed, groupB.id, 'Only for AI Week attendees');
  const commentB = (await post(ahmed, `/posts/${postB.id}/comments`, { body: 'B thread' })).body.data;
  const messageB = await say(ahmed, groupB.id, 'B chat');

  for (const res of [
    await get(nadine, `/communities/${groupB.id}`),
    await get(nadine, `/communities/${groupB.id}/posts`),
    await get(nadine, `/communities/${groupB.id}/messages`),
    await get(nadine, `/posts/${postB.id}`),
    await get(nadine, `/posts/${postB.id}/comments`),
    await post(nadine, `/posts/${postB.id}/comments`, { body: 'sneaking in' }),
    await post(nadine, `/posts/${postB.id}/like`),
    await post(nadine, `/comments/${commentB.id}/like`),
    await post(nadine, `/posts/${postB.id}/report`, { reason: 'spam' }),
    await del(nadine, `/comments/${commentB.id}`),
  ]) {
    assert.equal(res.status, 403, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'EVENT_SPACE_LOCKED');
  }

  // feeds and chats do not mix
  assert.ok(!(await get(ahmed, `/communities/${groupA.id}/posts`)).body.data.some((p) => p.id === postB.id));
  assert.deepEqual((await get(ahmed, `/communities/${groupB.id}/posts`)).body.data.map((p) => p.id), [postB.id]);
  assert.deepEqual((await get(ahmed, `/communities/${groupB.id}/messages`)).body.data.map((m) => m.id), [messageB.id]);
  const foreignCursor = await get(ahmed, `/communities/${groupA.id}/messages?after=${messageB.id}`);
  assert.equal(foreignCursor.status, 422);
  assert.equal(foreignCursor.body.error.code, 'INVALID_CURSOR');
  const foreignParent = await post(ahmed, `/posts/${question.id}/comments`, { body: 'x', parentId: commentB.id });
  assert.equal(foreignParent.status, 422);

  const mine = (await get(ahmed, '/communities?scope=mine')).body.data;
  assert.deepEqual(mine.eventGroups.map((g) => g.id).sort(), [groupA.id, groupB.id].sort());
  assert.equal(mine.eventGroups.find((g) => g.id === groupB.id).memberCount, 1);

  // organizer of A cannot touch B's posts through A's routes (and has no role on B)
  const viaA = `/v1/admin/events/${eventA.id}/group/posts/${postB.id}`;
  assert.equal((await api().get(viaA).set(org.owner.auth)).status, 404);
  assert.equal((await api().patch(viaA).set(org.owner.auth).send({ hidden: true })).status, 404);
  assert.equal((await api().delete(viaA).set(org.owner.auth)).status, 404);
  assert.equal((await api().patch(`/v1/admin/events/${eventB.id}/group/posts/${postB.id}`).set(org.owner.auth).send({ hidden: true })).status, 404);
  assert.equal((await models.CommunityPost.findByPk(postB.id)).status, 'visible');
});

test('a revoked ticket closes the group again and removes the membership (ticket.status_changed)', async () => {
  const zed = await person('zed@cm.test', { fullName: 'Zed Lost', firstName: 'Zed' });
  await book(zed, passA);
  await waitFor(() => memberOf(groupA.id, zed), 'zed auto-join');
  assert.equal((await get(zed, `/communities/${groupA.id}/posts`)).status, 200);
  const before = (await models.Community.findByPk(groupA.id)).memberCount;

  const ticket = await models.Ticket.findOne({ where: { eventId: eventA.id, holderUserId: zed.id } });
  const res = await api().post(`/v1/admin/events/${eventA.id}/tickets/${ticket.id}/revoke`).set(org.owner.auth).send({ reasonCode: 'admin_revoke' });
  assert.equal(res.status, 200, JSON.stringify(res.body));

  assert.equal((await get(zed, `/communities/${groupA.id}/posts`)).status, 403, 'locked immediately, even before the listener ran');
  await waitFor(async () => !(await memberOf(groupA.id, zed)), 'membership removed');
  assert.equal((await models.Community.findByPk(groupA.id)).memberCount, before - 1);
  assert.deepEqual((await get(zed, '/communities?scope=mine')).body.data.eventGroups, []);
});

test('ticket.claimed and volunteer.accepted join the event group; a membership without event access is never listed', async () => {
  const before = (await models.Community.findByPk(groupB.id)).memberCount;
  bus.emit('ticket.claimed', { event: eventB, ticket: { id: uid(), eventId: eventB.id, holderUserId: nadine.id }, userId: nadine.id });
  bus.emit('volunteer.accepted', { event: { id: eventB.id }, application: { id: uid(), eventId: eventB.id, userId: sara.id }, userId: sara.id });
  const claimed = await waitFor(() => memberOf(groupB.id, nadine), 'claimed ticket joins');
  const volunteer = await waitFor(() => memberOf(groupB.id, sara), 'volunteer joins');
  assert.equal(claimed.role, 'member');
  assert.equal(volunteer.role, 'volunteer');
  bus.emit('ticket.claimed', { event: eventB, ticket: { id: uid(), eventId: eventB.id, holderUserId: nadine.id }, userId: nadine.id });
  await pause(100);
  assert.equal(await models.CommunityMember.count({ where: { communityId: groupB.id } }), before + 2, 'joining is idempotent');
  assert.equal((await models.Community.findByPk(groupB.id)).memberCount, before + 2);

  // these two events were emitted by hand: neither person really has a ticket / accepted application for B,
  // so the group stays closed and out of «مجموعاتي» — access is always re-checked, membership alone is not enough
  assert.equal((await get(sara, `/communities/${groupB.id}/posts`)).status, 403);
  assert.ok(!(await get(nadine, '/communities?scope=mine')).body.data.eventGroups.some((g) => g.id === groupB.id));
  await models.CommunityMember.destroy({ where: { communityId: groupB.id, userId: [nadine.id, sara.id] } });
});

test('M-14f: user.deleted removes memberships and hides the person’s posts, comments and messages', async () => {
  const lea = await person('lea@cm.test', { fullName: 'Lea Leaving', firstName: 'Lea' });
  await book(lea, passA);
  await waitFor(() => memberOf(groupA.id, lea), 'lea auto-join');
  await post(lea, `/communities/${ai.id}/join`);

  const hers = await newPost(lea, groupA.id, 'My last post');
  const herComment = (await post(lea, `/posts/${question.id}/comments`, { body: 'My last comment' })).body.data;
  const herMessage = await say(lea, groupA.id, 'My last message');
  await post(lea, `/posts/${question.id}/like`);
  const ahmedOnHers = (await post(ahmed, `/posts/${hers.id}/comments`, { body: 'Bye Lea' })).body.data;

  const snapshot = async () => ({
    group: (await models.Community.findByPk(groupA.id)).get({ plain: true }),
    tx: (await models.Community.findByPk(ai.id)).memberCount,
    question: (await models.CommunityPost.findByPk(question.id)).get({ plain: true }),
  });
  const was = await snapshot();

  bus.emit('user.deleted', { userId: lea.id });
  await waitFor(async () => (await models.CommunityMember.count({ where: { userId: lea.id } })) === 0, 'memberships removed');
  await waitFor(async () => (await models.CommunityPost.findByPk(question.id)).likeCount === was.question.likeCount - 1, 'counters repaired');

  const now = await snapshot();
  assert.equal(now.group.memberCount, was.group.memberCount - 1);
  assert.equal(now.tx, was.tx - 1);
  assert.equal(now.group.postCount, was.group.postCount - 1);
  assert.equal(now.question.commentCount, was.question.commentCount - 1);

  for (const [model, id] of [[models.CommunityPost, hers.id], [models.CommunityComment, herComment.id], [models.CommunityMessage, herMessage.id]]) {
    const row = await model.findByPk(id);
    assert.equal(row.status, 'hidden');
    assert.equal(row.hiddenReason, 'account_deleted');
  }
  assert.equal(await models.CommunityLike.count({ where: { userId: lea.id } }), 0);

  // nobody sees any of it any more
  assert.equal((await get(nadine, `/posts/${hers.id}`)).status, 404);
  assert.equal((await post(nadine, `/comments/${ahmedOnHers.id}/like`)).status, 404, 'comments under a hidden post are unreachable');
  assert.ok(!(await get(nadine, `/communities/${groupA.id}/posts`)).body.data.some((p) => p.id === hers.id));
  assert.ok(!(await get(nadine, `/posts/${question.id}/comments`)).body.data.some((c) => c.id === herComment.id));
  assert.ok(!(await get(nadine, `/communities/${groupA.id}/messages?limit=100`)).body.data.some((m) => m.id === herMessage.id));
  // other people's content is untouched
  assert.equal((await get(nadine, `/posts/${question.id}`)).status, 200);
});
