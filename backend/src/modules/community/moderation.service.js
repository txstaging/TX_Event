'use strict';

/**
 * Staff side of the community module.
 *   Platform team   CRUD of TX communities (`/platform/communities`) and the report queue (`/platform/moderation/reports`)
 *   Organizer       posts of the event's own group (`/admin/events/:eventId/group/posts`): announcements, pin, hide
 * Every write is audited.
 */
const { Op } = require('sequelize');
const { sequelize, models } = require('../../database');
const C = require('../../shared/constants');
const audit = require('../../shared/services/audit');
const { notFound, conflict, unprocessable } = require('../../shared/errors');
const { parsePagination, buildMeta } = require('../../shared/http');
const { isUuid } = require('../../shared/middleware/guard');
const core = require('./community.service');
const posts = require('./posts.service');

const STATUS = C.COMMUNITY_CONTENT_STATUS;
const TARGET = C.COMMUNITY_REPORT_TARGET;
const REPORT = C.COMMUNITY_REPORT_STATUS;
const author = () => ({ model: models.User, as: 'author', attributes: core.USER_ATTRS });
const labelOf = (community) => (community.name && (community.name.en || community.name.ar)) || community.id;
const likePattern = (q) => `%${String(q).replace(/[\\%_]/g, '\\$&')}%`;

// ── Platform: TX communities ────────────────────────────────
async function serializeCommunity(community) {
  const interests = await community.getInterests({ joinTableAttributes: [], order: [['sortOrder', 'ASC']] });
  return {
    id: community.id,
    kind: community.kind,
    name: community.name,
    tagline: community.tagline,
    description: community.description,
    rules: community.rules,
    imageUrl: community.imageUrl,
    official: community.official,
    featured: community.featured,
    status: community.status,
    memberCount: community.memberCount,
    postCount: community.postCount,
    interestIds: interests.map((i) => i.id),
    interests: interests.map((i) => ({ id: i.id, key: i.key, name: i.name })),
    createdAt: community.createdAt,
    updatedAt: community.updatedAt,
  };
}

async function findTxCommunity(id) {
  if (!isUuid(id)) throw notFound('Community');
  const community = await models.Community.findOne({ where: { id, kind: C.COMMUNITY_KIND.TX } });
  if (!community) throw notFound('Community');
  return community;
}

async function setInterests(community, interestIds, transaction) {
  const ids = [...new Set(interestIds)];
  if (ids.length && (await models.Interest.count({ where: { id: { [Op.in]: ids } }, transaction })) !== ids.length) {
    throw unprocessable('One or more interests do not exist', 'INTEREST_NOT_FOUND');
  }
  await models.CommunityInterest.destroy({ where: { communityId: community.id }, transaction });
  if (ids.length) await models.CommunityInterest.bulkCreate(ids.map((interestId) => ({ communityId: community.id, interestId })), { transaction });
}

async function listCommunities(query) {
  const pg = parsePagination(query);
  const where = { kind: C.COMMUNITY_KIND.TX };
  if (query.status) where.status = query.status;
  if (query.q) {
    const pattern = { [Op.iLike]: likePattern(query.q) };
    where[Op.or] = [sequelize.where(sequelize.json('name.en'), pattern), sequelize.where(sequelize.json('name.ar'), pattern)];
  }
  const { rows, count } = await models.Community.findAndCountAll({ where, order: [['featured', 'DESC'], ['createdAt', 'DESC']], limit: pg.limit, offset: pg.offset });
  return { rows: await Promise.all(rows.map(serializeCommunity)), meta: buildMeta(pg, count) };
}

const getCommunity = async (id) => serializeCommunity(await findTxCommunity(id));

async function createCommunity(req, data) {
  const { interestIds = [], ...fields } = data;
  const community = await sequelize.transaction(async (transaction) => {
    const row = await models.Community.create({ ...fields, kind: C.COMMUNITY_KIND.TX, createdBy: req.user.id }, { transaction });
    await setInterests(row, interestIds, transaction);
    return row;
  });
  await audit.record(req, { action: 'community.created', objectType: 'community', objectId: community.id, objectLabel: labelOf(community), after: { ...community.toJSON(), interestIds } });
  return serializeCommunity(community);
}

async function updateCommunity(req, id, data) {
  const community = await findTxCommunity(id);
  const before = community.toJSON();
  const { interestIds, ...fields } = data;
  await sequelize.transaction(async (transaction) => {
    await community.update(fields, { transaction });
    if (interestIds) await setInterests(community, interestIds, transaction);
  });
  await audit.record(req, { action: 'community.updated', objectType: 'community', objectId: community.id, objectLabel: labelOf(community), before, after: { ...community.toJSON(), ...(interestIds ? { interestIds } : {}) } });
  return serializeCommunity(community);
}

/** DELETE archives: the community disappears for attendees, its rows (members, posts, reports) are kept. */
async function archiveCommunity(req, id) {
  const community = await findTxCommunity(id);
  const before = { status: community.status, featured: community.featured };
  await community.update({ status: C.COMMUNITY_STATUS.ARCHIVED, featured: false });
  await audit.record(req, { action: 'community.archived', objectType: 'community', objectId: community.id, objectLabel: labelOf(community), before, after: { status: community.status, featured: false } });
}

// ── Platform: report queue (M-12h «يراجع فريق TX المحتوى المُبلَّغ عنه») ──
const TARGET_MODEL = { [TARGET.POST]: 'CommunityPost', [TARGET.COMMENT]: 'CommunityComment' };

async function loadTargets(reports) {
  const out = new Map();
  for (const type of Object.values(TARGET)) {
    const ids = [...new Set(reports.filter((r) => r.targetType === type).map((r) => r.targetId))];
    if (!ids.length) continue;
    const rows = await models[TARGET_MODEL[type]].findAll({ where: { id: { [Op.in]: ids } }, include: [author()] });
    for (const row of rows) out.set(`${type}:${row.id}`, row);
  }
  return out;
}

async function serializeReports(reports) {
  if (!reports.length) return [];
  const targets = await loadTargets(reports);
  const counts = await models.CommunityReport.findAll({
    where: { [Op.or]: reports.map((r) => ({ targetType: r.targetType, targetId: r.targetId })) },
    attributes: ['targetType', 'targetId', [sequelize.fn('COUNT', sequelize.col('id')), 'n']],
    group: ['targetType', 'targetId'],
    raw: true,
  });
  const countOf = new Map(counts.map((c) => [`${c.targetType}:${c.targetId}`, Number(c.n)]));
  return reports.map((r) => {
    const key = `${r.targetType}:${r.targetId}`;
    const target = targets.get(key);
    return {
      id: r.id,
      status: r.status,
      reason: r.reason,
      note: r.note,
      createdAt: r.createdAt,
      reportCount: countOf.get(key) || 1,
      reporter: r.reporter ? { id: r.reporter.id, fullName: r.reporter.fullName } : null,
      community: r.community ? { id: r.community.id, kind: r.community.kind, eventId: r.community.eventId, name: r.community.name } : null,
      target: target
        ? {
          type: r.targetType,
          id: target.id,
          postId: r.targetType === TARGET.POST ? target.id : target.postId,
          body: target.body,
          imageUrl: target.imageUrl || null,
          status: target.status,
          hiddenReason: target.hiddenReason,
          fromOrganizer: Boolean(target.fromOrganizer),
          author: core.authorCard(target.author),
          createdAt: target.createdAt,
        }
        : { type: r.targetType, id: r.targetId, missing: true },
      resolution: r.resolution,
      resolutionNote: r.resolutionNote,
      resolvedBy: r.resolvedBy,
      resolvedAt: r.resolvedAt,
    };
  });
}

const reportIncludes = () => [
  { model: models.User, as: 'reporter', attributes: ['id', 'fullName'] },
  { model: models.Community, as: 'community', attributes: ['id', 'kind', 'eventId', 'name'] },
];

async function listReports(query) {
  const pg = parsePagination(query);
  const where = { status: query.status || REPORT.OPEN };
  if (query.reason) where.reason = query.reason;
  if (query.targetType) where.targetType = query.targetType;
  if (query.communityId) where.communityId = query.communityId;
  const { rows, count } = await models.CommunityReport.findAndCountAll({ where, include: reportIncludes(), order: [['createdAt', 'DESC'], ['id', 'DESC']], limit: pg.limit, offset: pg.offset });
  return { rows: await serializeReports(rows), meta: buildMeta(pg, count) };
}

/** Hide a post / comment for everyone (the row stays) and repair the counters that showed it. */
async function hideTarget(targetType, target, { by, reason, transaction }) {
  if (target.status !== STATUS.VISIBLE) return false;
  await target.update({ status: STATUS.HIDDEN, hiddenAt: new Date(), hiddenBy: by, hiddenReason: reason, ...(targetType === TARGET.POST ? { pinned: false } : {}) }, { transaction });
  return true;
}

const repairCounters = (targetType, target) => (targetType === TARGET.POST ? posts.refreshPostCount(target.communityId) : posts.refreshCommentCount(target.postId));

/**
 * `hide`    the reported item disappears for everyone;
 * `dismiss` nothing happens to the item.
 * One decision closes every open report about the same item.
 */
async function resolveReport(req, id, { action, note }) {
  if (!isUuid(id)) throw notFound('Report');
  const { report, target, hidden } = await sequelize.transaction(async (transaction) => {
    const row = await models.CommunityReport.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
    if (!row) throw notFound('Report');
    if (row.status !== REPORT.OPEN) throw conflict('This report was already resolved', 'REPORT_ALREADY_RESOLVED');
    const item = await models[TARGET_MODEL[row.targetType]].findByPk(row.targetId, { transaction });
    let didHide = false;
    if (action === C.COMMUNITY_REPORT_ACTION.HIDE && item) didHide = await hideTarget(row.targetType, item, { by: req.user.id, reason: 'moderation', transaction });
    await models.CommunityReport.update(
      { status: REPORT.RESOLVED, resolution: action, resolutionNote: note || null, resolvedBy: req.user.id, resolvedAt: new Date() },
      { where: { targetType: row.targetType, targetId: row.targetId, status: REPORT.OPEN }, transaction },
    );
    await audit.record(req, {
      action: `community.report.${action === C.COMMUNITY_REPORT_ACTION.HIDE ? 'hidden' : 'dismissed'}`,
      objectType: `community_${row.targetType}`, objectId: row.targetId, objectLabel: `report ${row.id}`,
      before: { status: item ? (didHide ? STATUS.VISIBLE : item.status) : null }, after: { status: item ? item.status : null, reportId: row.id, reason: row.reason },
      reason: note || null, transaction,
    });
    return { report: row, target: item, hidden: didHide };
  });
  if (hidden) await repairCounters(report.targetType, target);
  const fresh = await models.CommunityReport.findByPk(report.id, { include: reportIncludes() });
  return (await serializeReports([fresh]))[0];
}

// ── Organizer: the event's own group ────────────────────────
async function serializeGroupPosts(rows) {
  if (!rows.length) return [];
  const open = await models.CommunityReport.findAll({
    where: { targetType: TARGET.POST, targetId: { [Op.in]: rows.map((p) => p.id) }, status: REPORT.OPEN },
    attributes: ['targetId', [sequelize.fn('COUNT', sequelize.col('id')), 'n']],
    group: ['targetId'],
    raw: true,
  });
  const openOf = new Map(open.map((r) => [r.targetId, Number(r.n)]));
  return rows.map((p) => ({
    id: p.id,
    communityId: p.communityId,
    type: p.type,
    body: p.body,
    imageUrl: p.imageUrl,
    linkedEventId: p.linkedEventId,
    pinned: p.pinned,
    fromOrganizer: p.fromOrganizer,
    status: p.status,
    hiddenReason: p.hiddenReason,
    hiddenAt: p.hiddenAt,
    likeCount: p.likeCount,
    commentCount: p.commentCount,
    openReports: openOf.get(p.id) || 0,
    author: core.authorCard(p.author),
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  }));
}

/** A post of THIS event's group; ids from any other community are a 404 (tenant isolation). */
async function findGroupPost(event, id) {
  if (!isUuid(id)) throw notFound('Post');
  const group = await core.ensureEventGroup(event);
  const post = await models.CommunityPost.findOne({ where: { id, communityId: group.id, status: { [Op.ne]: STATUS.DELETED } }, include: [author()] });
  if (!post) throw notFound('Post');
  return { group, post };
}

async function listGroupPosts(event, query) {
  const group = await core.ensureEventGroup(event);
  const pg = parsePagination(query);
  const where = { communityId: group.id, status: query.status || { [Op.ne]: STATUS.DELETED } };
  if (query.pinned !== undefined) where.pinned = query.pinned;
  if (query.fromOrganizer !== undefined) where.fromOrganizer = query.fromOrganizer;
  const { rows, count } = await models.CommunityPost.findAndCountAll({ where, include: [author()], order: [['pinned', 'DESC'], ['createdAt', 'DESC'], ['id', 'DESC']], limit: pg.limit, offset: pg.offset });
  return { rows: await serializeGroupPosts(rows), meta: buildMeta(pg, count), group: { id: group.id, memberCount: group.memberCount, postCount: group.postCount } };
}

async function getGroupPost(event, id) {
  const { post } = await findGroupPost(event, id);
  return (await serializeGroupPosts([post]))[0];
}

/** An organizer post («من المنظّم»). */
async function createGroupPost(req, event, data) {
  const group = await core.ensureEventGroup(event);
  await posts.assertLinkableEvent(data.linkedEventId);
  const post = await models.CommunityPost.create({
    communityId: group.id, userId: req.user.id, fromOrganizer: true, type: data.type, body: data.body, imageUrl: data.imageUrl || null,
    linkedEventId: data.linkedEventId || null, pinned: data.pinned,
  });
  await posts.refreshPostCount(group.id);
  await audit.record(req, { action: 'community.post.created', objectType: 'community_post', objectId: post.id, objectLabel: post.body.slice(0, 80), after: { type: post.type, pinned: post.pinned } });
  post.author = req.user;
  return (await serializeGroupPosts([post]))[0];
}

/**
 * `pinned` — any visible post of the group;  `hidden` — hide a post (or show again one the organizer hid);
 * `body` / `type` / `imageUrl` / `linkedEventId` — organizer posts only.
 */
async function updateGroupPost(req, event, id, data) {
  const { group, post } = await findGroupPost(event, id);
  const before = { status: post.status, pinned: post.pinned, type: post.type, body: post.body };
  const { pinned, hidden, ...content } = data;
  const patch = {};

  if (Object.keys(content).length) {
    if (!post.fromOrganizer) throw conflict('Only organizer posts can be edited; hide a member’s post instead', 'NOT_ORGANIZER_POST');
    await posts.assertLinkableEvent(content.linkedEventId);
    Object.assign(patch, content);
  }
  if (hidden === true && post.status === STATUS.VISIBLE) {
    Object.assign(patch, { status: STATUS.HIDDEN, hiddenAt: new Date(), hiddenBy: req.user.id, hiddenReason: 'organizer', pinned: false });
  } else if (hidden === false && post.status === STATUS.HIDDEN) {
    if (post.hiddenReason !== 'organizer') throw conflict('This post was hidden by the platform team', 'HIDDEN_BY_PLATFORM');
    Object.assign(patch, { status: STATUS.VISIBLE, hiddenAt: null, hiddenBy: null, hiddenReason: null });
  }
  if (pinned !== undefined) {
    const statusAfter = patch.status || post.status;
    if (pinned && statusAfter !== STATUS.VISIBLE) throw conflict('A hidden post cannot be pinned', 'POST_HIDDEN');
    patch.pinned = pinned && statusAfter === STATUS.VISIBLE;
  }

  await post.update(patch);
  if (patch.status) await posts.refreshPostCount(group.id);
  const action = patch.status === STATUS.HIDDEN ? 'hidden' : patch.status === STATUS.VISIBLE ? 'unhidden' : 'updated';
  await audit.record(req, {
    action: `community.post.${action}`, objectType: 'community_post', objectId: post.id, objectLabel: post.body.slice(0, 80),
    before, after: { status: post.status, pinned: post.pinned, type: post.type, body: post.body },
  });
  return (await serializeGroupPosts([post]))[0];
}

/** Removes an organizer post. Members' posts are hidden (PATCH `{ hidden: true }`), not deleted. */
async function deleteGroupPost(req, event, id) {
  const { group, post } = await findGroupPost(event, id);
  if (!post.fromOrganizer) throw conflict('Only organizer posts can be deleted; hide a member’s post instead', 'NOT_ORGANIZER_POST');
  const before = { status: post.status, pinned: post.pinned };
  await post.update({ status: STATUS.DELETED, pinned: false });
  await posts.refreshPostCount(group.id);
  await audit.record(req, { action: 'community.post.deleted', objectType: 'community_post', objectId: post.id, objectLabel: post.body.slice(0, 80), before, after: { status: post.status } });
}

module.exports = {
  listCommunities,
  getCommunity,
  createCommunity,
  updateCommunity,
  archiveCommunity,
  listReports,
  resolveReport,
  listGroupPosts,
  getGroupPost,
  createGroupPost,
  updateGroupPost,
  deleteGroupPost,
};
