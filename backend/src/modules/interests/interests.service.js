'use strict';

/**
 * Interests — the platform catalogue (M-03c «ما الذي يهمك؟», M-14h, Home «استكشف حسب اهتمامك») and what a person picked.
 * Other modules read a person's interests through `models.User#interests` / `models.UserInterest`, or `idsOf(userId)`.
 */
const { Op, fn, col } = require('sequelize');
const { sequelize, models } = require('../../database');
const C = require('../../shared/constants');
const bus = require('../../shared/bus');
const audit = require('../../shared/services/audit');
const { pick } = require('../../shared/i18n');
const { notFound, conflict, unprocessable } = require('../../shared/errors');

const { Interest, UserInterest, EventInterest, Event } = models;

/** «اختر 3 أو أكثر» — a recommendation shown by the app, never enforced (the step can be skipped). */
const RECOMMENDED_MINIMUM = 3;
/** Same visibility rule as the public catalogue (GET /events). */
const VISIBLE_EVENT_STATUSES = [C.EVENT_STATUS.PUBLISHED, C.EVENT_STATUS.OPEN, C.EVENT_STATUS.CLOSED];
const ORDER = [['sortOrder', 'ASC'], ['key', 'ASC']];

const name = (interest, lang) => pick(interest.name, lang, lang === 'ar' ? 'en' : 'ar').text;
const card = (interest, lang) => ({ id: interest.id, key: interest.key, name: name(interest, lang), icon: interest.icon, imageUrl: interest.imageUrl });

/** interestId → number of visible events that have not ended yet. */
async function eventCounts() {
  const rows = await EventInterest.findAll({
    attributes: ['interestId', [fn('COUNT', col('EventInterest.id')), 'count']],
    include: [{ model: Event, as: 'event', attributes: [], required: true, where: { hiddenByPlatform: false, status: { [Op.in]: VISIBLE_EVENT_STATUSES }, endsAt: { [Op.gt]: new Date() } } }],
    group: ['EventInterest.interest_id'],
    raw: true,
  });
  return new Map(rows.map((r) => [r.interestId, Number(r.count)]));
}

/** interestId → number of communities about it. The community module owns the link table; without it every count is 0. */
async function communityCounts() {
  if (!models.CommunityInterest) return new Map();
  const rows = await models.CommunityInterest.findAll({ attributes: ['interestId', [fn('COUNT', col('id')), 'count']], group: ['interest_id'], raw: true });
  return new Map(rows.map((r) => [r.interestId, Number(r.count)]));
}

/** The active catalogue in display order, each with `eventCount` and `communityCount`. */
async function list(lang) {
  const [interests, events, communities] = await Promise.all([Interest.findAll({ where: { active: true }, order: ORDER }), eventCounts(), communityCounts()]);
  return interests.map((i) => ({ ...card(i, lang), eventCount: events.get(i.id) || 0, communityCount: communities.get(i.id) || 0 }));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The community shown under the events of an interest (M-08d): official first, then featured, then the largest. */
async function relatedCommunity(interestId, user, lang) {
  if (!models.Community || !models.CommunityInterest) return { communityCount: 0, community: null };
  const links = await models.CommunityInterest.findAll({ where: { interestId }, attributes: ['communityId'], raw: true });
  if (!links.length) return { communityCount: 0, community: null };
  const where = { id: { [Op.in]: links.map((l) => l.communityId) }, kind: C.COMMUNITY_KIND.TX, status: C.COMMUNITY_STATUS.ACTIVE };
  const [communityCount, top] = await Promise.all([
    models.Community.count({ where }),
    models.Community.findOne({ where, order: [['official', 'DESC'], ['featured', 'DESC'], ['memberCount', 'DESC'], ['createdAt', 'ASC']] }),
  ]);
  if (!top) return { communityCount, community: null };
  const isMember = user ? (await models.CommunityMember.count({ where: { communityId: top.id, userId: user.id } })) > 0 : false;
  return { communityCount, community: { id: top.id, name: pick(top.name, lang, lang === 'ar' ? 'en' : 'ar').text, imageUrl: top.imageUrl || null, memberCount: top.memberCount, official: top.official, isMember } };
}

/** GET /interests/:key (M-08d «32 فعالية قادمة · 5 مجتمعات»). `keyOrId` is the interest key or its id; retired interests are 404. */
async function detail(keyOrId, user, lang) {
  const interest = await Interest.findOne({ where: { ...(UUID.test(keyOrId) ? { id: keyOrId } : { key: String(keyOrId).toLowerCase() }), active: true } });
  if (!interest) throw notFound('Interest');
  const [events, related, mine] = await Promise.all([
    eventCounts(),
    relatedCommunity(interest.id, user, lang),
    user ? UserInterest.count({ where: { userId: user.id, interestId: interest.id } }) : 0,
  ]);
  return { ...card(interest, lang), eventCount: events.get(interest.id) || 0, communityCount: related.communityCount, relatedCommunity: related.community, isMine: mine > 0 };
}

// ── The person's own picks ──────────────────────────────────
const idsOf = async (userId) => (await UserInterest.findAll({ where: { userId }, attributes: ['interestId'], raw: true })).map((r) => r.interestId);

async function mine(userId, lang) {
  const ids = await idsOf(userId);
  const interests = ids.length ? await Interest.findAll({ where: { id: { [Op.in]: ids }, active: true }, order: ORDER }) : [];
  return { interests: interests.map((i) => card(i, lang)), interestIds: interests.map((i) => i.id), count: interests.length, recommendedMinimum: RECOMMENDED_MINIMUM };
}

/** Replace the whole selection (an empty list clears it). Unknown or inactive ids are rejected, not silently dropped. */
async function replaceMine(userId, interestIds, lang) {
  const wanted = [...new Set(interestIds)];
  const known = wanted.length ? await Interest.findAll({ where: { id: { [Op.in]: wanted }, active: true }, attributes: ['id'], raw: true }) : [];
  if (known.length !== wanted.length) {
    const ok = new Set(known.map((k) => k.id));
    throw unprocessable('Some interests do not exist', 'UNKNOWN_INTEREST', { interestIds: wanted.filter((id) => !ok.has(id)) });
  }

  await sequelize.transaction(async (transaction) => {
    const current = new Set((await UserInterest.findAll({ where: { userId }, attributes: ['interestId'], raw: true, transaction, lock: transaction.LOCK.UPDATE })).map((r) => r.interestId));
    const remove = [...current].filter((id) => !wanted.includes(id));
    const add = wanted.filter((id) => !current.has(id));
    if (remove.length) await UserInterest.destroy({ where: { userId, interestId: { [Op.in]: remove } }, transaction });
    if (add.length) await UserInterest.bulkCreate(add.map((interestId) => ({ userId, interestId })), { transaction });
    if (remove.length || add.length) transaction.afterCommit(() => bus.emit('user.interests_changed', { userId }));
  });
  return mine(userId, lang);
}

// ── Platform admin ──────────────────────────────────────────
const raw = (i) => ({ id: i.id, key: i.key, name: i.name, icon: i.icon, imageUrl: i.imageUrl, sortOrder: i.sortOrder, active: i.active, createdAt: i.createdAt, updatedAt: i.updatedAt });

async function adminList() {
  const [interests, events, communities, users] = await Promise.all([
    Interest.findAll({ order: ORDER }),
    eventCounts(),
    communityCounts(),
    UserInterest.findAll({ attributes: ['interestId', [fn('COUNT', col('id')), 'count']], group: ['interest_id'], raw: true }),
  ]);
  const people = new Map(users.map((r) => [r.interestId, Number(r.count)]));
  return interests.map((i) => ({ ...raw(i), eventCount: events.get(i.id) || 0, communityCount: communities.get(i.id) || 0, userCount: people.get(i.id) || 0 }));
}

async function find(id) {
  const interest = await Interest.findByPk(id);
  if (!interest) throw notFound('Interest');
  return interest;
}

async function assertKeyFree(key, exceptId) {
  const taken = await Interest.findOne({ where: { key, ...(exceptId ? { id: { [Op.ne]: exceptId } } : {}) }, attributes: ['id'] });
  if (taken) throw conflict('An interest with this key already exists', 'INTEREST_KEY_TAKEN');
}

async function create(req, input) {
  await assertKeyFree(input.key);
  const interest = await Interest.create(input);
  await audit.record(req, { action: 'interest.created', objectType: 'interest', objectId: interest.id, objectLabel: interest.key, after: raw(interest) });
  return raw(interest);
}

async function update(req, id, input) {
  const interest = await find(id);
  if (input.key && input.key !== interest.key) await assertKeyFree(input.key, id);
  const before = raw(interest);
  await interest.update(input);
  await audit.record(req, { action: 'interest.updated', objectType: 'interest', objectId: interest.id, objectLabel: interest.key, before, after: raw(interest) });
  return raw(interest);
}

/** Hard delete: the links to people, events and communities go with it. Prefer `active: false` to retire an interest. */
async function remove(req, id) {
  const interest = await find(id);
  const before = raw(interest);
  await interest.destroy();
  await audit.record(req, { action: 'interest.deleted', objectType: 'interest', objectId: id, objectLabel: before.key, before });
}

module.exports = { RECOMMENDED_MINIMUM, VISIBLE_EVENT_STATUSES, list, detail, eventCounts, communityCounts, idsOf, mine, replaceMine, adminList, create, update, remove };
