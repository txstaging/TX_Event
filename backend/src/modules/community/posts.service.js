'use strict';

/**
 * The «المنشورات» tab: feed (M-11i, M-12e), post + comments (M-12f), create post (M-12g), likes, reports (M-12h).
 * Every function first resolves the community of the item and applies the access rules of community.service
 * (event access / membership), so an id from a group the caller may not open is never readable.
 */
const { Op, UniqueConstraintError } = require('sequelize');
const { sequelize, models } = require('../../database');
const C = require('../../shared/constants');
const bus = require('../../shared/bus');
const { notFound, forbidden, conflict, unprocessable } = require('../../shared/errors');
const { parsePagination, buildMeta } = require('../../shared/http');
const { isUuid } = require('../../shared/middleware/guard');
const core = require('./community.service');

const STATUS = C.COMMUNITY_CONTENT_STATUS;
const TARGET = C.COMMUNITY_REPORT_TARGET;
const author = () => ({ model: models.User, as: 'author', attributes: core.USER_ATTRS });

// ── Counters (always recomputed from the rows, so concurrent writes cannot drift) ──
const refreshPostCount = (communityId) => sequelize.query(
  "UPDATE communities SET post_count = (SELECT COUNT(*) FROM community_posts WHERE community_id = :communityId AND status = 'visible') WHERE id = :communityId",
  { replacements: { communityId } },
);

/** Visible comments whose parent (if any) is visible too. */
const refreshCommentCount = (postId) => sequelize.query(
  `UPDATE community_posts SET comment_count = (
     SELECT COUNT(*) FROM community_comments c
     WHERE c.post_id = :postId AND c.status = 'visible'
       AND (c.parent_id IS NULL OR EXISTS (SELECT 1 FROM community_comments p WHERE p.id = c.parent_id AND p.status = 'visible'))
   ) WHERE id = :postId`,
  { replacements: { postId } },
);

const LIKE_TABLE = { [TARGET.POST]: 'community_posts', [TARGET.COMMENT]: 'community_comments' };
const refreshLikeCount = (targetType, targetId) => sequelize.query(
  `UPDATE ${LIKE_TABLE[targetType]} SET like_count = (SELECT COUNT(*) FROM community_likes WHERE target_type = :targetType AND target_id = :targetId) WHERE id = :targetId`,
  { replacements: { targetType, targetId } },
);

async function likedIds(userId, targetType, ids) {
  if (!ids.length) return new Set();
  const rows = await models.CommunityLike.findAll({ where: { userId, targetType, targetId: { [Op.in]: ids } }, attributes: ['targetId'] });
  return new Set(rows.map((r) => r.targetId));
}

// ── Serializers ─────────────────────────────────────────────
async function linkedEventCards(posts, lang) {
  const ids = [...new Set(posts.map((p) => p.linkedEventId).filter(Boolean))];
  if (!ids.length) return new Map();
  const events = await models.Event.findAll({ where: { id: { [Op.in]: ids }, hiddenByPlatform: false, deletedAt: null, status: { [Op.in]: core.PUBLIC_EVENT_STATUSES } } });
  return new Map(events.map((e) => [e.id, { ...core.eventCard(e, lang), city: e.city || null, coverImageUrl: e.coverImageUrl || null }]));
}

/** Posts loaded with `author`. */
async function serializePosts(posts, user, community, lang) {
  if (!posts.length) return [];
  const [liked, events, organizer] = await Promise.all([
    likedIds(user.id, TARGET.POST, posts.map((p) => p.id)),
    linkedEventCards(posts, lang),
    posts.some((p) => p.fromOrganizer) ? core.organizerCard(community, lang) : null,
  ]);
  return posts.map((p) => ({
    id: p.id,
    communityId: p.communityId,
    type: p.type,
    body: p.body,
    imageUrl: p.imageUrl || null,
    linkedEvent: (p.linkedEventId && events.get(p.linkedEventId)) || null,
    author: p.fromOrganizer ? organizer : core.authorCard(p.author),
    createdAt: p.createdAt,
    likeCount: p.likeCount,
    commentCount: p.commentCount,
    likedByMe: liked.has(p.id),
    isMine: !p.fromOrganizer && p.userId === user.id,
    pinned: p.pinned,
    fromOrganizer: p.fromOrganizer,
  }));
}

function serializeComment(comment, { user, post, liked }) {
  return {
    id: comment.id,
    postId: comment.postId,
    parentId: comment.parentId,
    body: comment.body,
    author: core.authorCard(comment.author),
    createdAt: comment.createdAt,
    likeCount: comment.likeCount,
    likedByMe: liked.has(comment.id),
    isMine: comment.userId === user.id,
    /** «الكاتب» */
    isPostAuthor: !post.fromOrganizer && comment.userId === post.userId,
  };
}

// ── Lookups (item → community → access) ─────────────────────
async function openPost(user, postId) {
  if (!isUuid(postId)) throw notFound('Post');
  const post = await models.CommunityPost.findOne({ where: { id: postId, status: STATUS.VISIBLE }, include: [author()] });
  if (!post) throw notFound('Post');
  const community = await core.loadCommunity(post.communityId);
  const member = await core.requireMember(user, community);
  return { post, community, member };
}

async function openComment(user, commentId) {
  if (!isUuid(commentId)) throw notFound('Comment');
  const comment = await models.CommunityComment.findOne({ where: { id: commentId, status: STATUS.VISIBLE }, include: [author()] });
  if (!comment) throw notFound('Comment');
  if (comment.parentId && !(await models.CommunityComment.count({ where: { id: comment.parentId, status: STATUS.VISIBLE } }))) throw notFound('Comment');
  const { post, community } = await openPost(user, comment.postId);
  return { comment, post, community };
}

// ── Feed ────────────────────────────────────────────────────
/** Pinned posts first, then newest. `type` filters by the chips above the feed. */
async function listPosts(user, communityId, query, lang) {
  const { community } = await core.openCommunity(user, communityId);
  const pg = parsePagination(query);
  const where = { communityId: community.id, status: STATUS.VISIBLE, ...(query.type ? { type: query.type } : {}) };
  // «الأكثر تفاعلًا» (M-12e chip): likes + comments, newest first on ties; pinned posts always lead.
  const order = query.sort === 'top'
    ? [['pinned', 'DESC'], [sequelize.literal('("CommunityPost"."like_count" + "CommunityPost"."comment_count")'), 'DESC'], ['createdAt', 'DESC'], ['id', 'DESC']]
    : [['pinned', 'DESC'], ['createdAt', 'DESC'], ['id', 'DESC']];
  const { rows, count } = await models.CommunityPost.findAndCountAll({
    where, include: [author()], order, limit: pg.limit, offset: pg.offset,
  });
  return { rows: await serializePosts(rows, user, community, lang), meta: buildMeta(pg, count) };
}

async function assertLinkableEvent(eventId) {
  if (!eventId) return;
  const found = await models.Event.count({ where: { id: eventId, hiddenByPlatform: false, deletedAt: null, status: { [Op.in]: core.PUBLIC_EVENT_STATUSES } } });
  if (!found) throw unprocessable('The linked event does not exist or is not visible', 'LINKED_EVENT_NOT_FOUND');
}

async function createPost(user, communityId, data, lang) {
  const { community } = await core.openCommunity(user, communityId);
  await assertLinkableEvent(data.linkedEventId);
  const post = await models.CommunityPost.create({
    communityId: community.id, userId: user.id, type: data.type, body: data.body, imageUrl: data.imageUrl || null, linkedEventId: data.linkedEventId || null,
  });
  await refreshPostCount(community.id);
  post.author = user;
  return (await serializePosts([post], user, community, lang))[0];
}

async function getPost(user, postId, lang) {
  const { post, community } = await openPost(user, postId);
  const [data] = await serializePosts([post], user, community, lang);
  return { ...data, community: { id: community.id, kind: community.kind, name: core.nameOf(community, lang) } };
}

async function deletePost(user, postId) {
  const { post, community } = await openPost(user, postId);
  if (post.fromOrganizer || post.userId !== user.id) throw forbidden('Only the author can delete this post', 'NOT_AUTHOR');
  await post.update({ status: STATUS.DELETED, pinned: false });
  await refreshPostCount(community.id);
}

// ── Likes ───────────────────────────────────────────────────
async function setLike(user, targetType, target, on) {
  const key = { userId: user.id, targetType, targetId: target.id };
  if (on) await models.CommunityLike.bulkCreate([key], { ignoreDuplicates: true });
  else await models.CommunityLike.destroy({ where: key });
  await refreshLikeCount(targetType, target.id);
  const fresh = await target.constructor.findByPk(target.id, { attributes: ['id', 'likeCount'] });
  return { id: target.id, liked: on, likeCount: fresh.likeCount };
}

async function likePost(user, postId, on) {
  const { post } = await openPost(user, postId);
  return setLike(user, TARGET.POST, post, on);
}

async function likeComment(user, commentId, on) {
  const { comment } = await openComment(user, commentId);
  return setLike(user, TARGET.COMMENT, comment, on);
}

// ── Comments ────────────────────────────────────────────────
/** Top-level comments oldest first (paginated), each with its visible `replies[]`. */
async function listComments(user, postId, query) {
  const { post } = await openPost(user, postId);
  const pg = parsePagination(query);
  const order = [['createdAt', 'ASC'], ['id', 'ASC']];
  const { rows, count } = await models.CommunityComment.findAndCountAll({
    where: { postId: post.id, parentId: null, status: STATUS.VISIBLE }, include: [author()], order, limit: pg.limit, offset: pg.offset,
  });
  const replies = rows.length
    ? await models.CommunityComment.findAll({ where: { postId: post.id, parentId: { [Op.in]: rows.map((r) => r.id) }, status: STATUS.VISIBLE }, include: [author()], order })
    : [];
  const liked = await likedIds(user.id, TARGET.COMMENT, [...rows, ...replies].map((c) => c.id));
  const ctx = { user, post, liked };
  const data = rows.map((c) => {
    const mine = replies.filter((r) => r.parentId === c.id).map((r) => serializeComment(r, ctx));
    return { ...serializeComment(c, ctx), replyCount: mine.length, replies: mine };
  });
  return { rows: data, meta: buildMeta(pg, count), commentCount: post.commentCount };
}

/**
 * Adds a comment, or a reply when `parentId` is given. Replies are one level deep: replying to a reply
 * attaches to the same top-level comment. Emits `community.reply` for the people being answered.
 */
async function createComment(user, postId, { body, parentId }) {
  const { post, community } = await openPost(user, postId);
  let parent = null;
  if (parentId) {
    parent = await models.CommunityComment.findOne({ where: { id: parentId, postId: post.id, status: STATUS.VISIBLE } });
    if (!parent) throw unprocessable('The comment you are replying to does not exist in this post', 'PARENT_COMMENT_NOT_FOUND');
  }
  const comment = await models.CommunityComment.create({
    communityId: community.id, postId: post.id, userId: user.id, parentId: parent ? parent.parentId || parent.id : null, body,
  });
  await refreshCommentCount(post.id);
  comment.author = user;

  // Tell the person being answered (the comment's author for a reply, the post's author otherwise) — never yourself.
  const recipients = new Map();
  if (parent && parent.userId !== user.id) recipients.set(parent.userId, 'reply');
  if (!post.fromOrganizer && post.userId !== user.id && !recipients.has(post.userId)) recipients.set(post.userId, 'comment');
  const payload = {
    community: { id: community.id, kind: community.kind, eventId: community.eventId, name: community.kind === C.COMMUNITY_KIND.EVENT && community.event ? community.event.name : community.name },
    post: { id: post.id, communityId: post.communityId, userId: post.userId, type: post.type, body: post.body },
    comment: { id: comment.id, postId: comment.postId, parentId: comment.parentId, userId: comment.userId, body: comment.body, createdAt: comment.createdAt },
    actorId: user.id,
  };
  for (const [toUserId, kind] of recipients) bus.emit('community.reply', { ...payload, toUserId, kind });

  return { ...serializeComment(comment, { user, post, liked: new Set() }), replyCount: 0, replies: [] };
}

async function deleteComment(user, commentId) {
  const { comment, post } = await openComment(user, commentId);
  if (comment.userId !== user.id) throw forbidden('Only the author can delete this comment', 'NOT_AUTHOR');
  await comment.update({ status: STATUS.DELETED });
  await refreshCommentCount(post.id);
}

// ── M-12h Reports ───────────────────────────────────────────
/** One report per person per item; the author never learns who reported. */
async function report(user, targetType, targetId, { reason, note }) {
  const opened = targetType === TARGET.POST ? await openPost(user, targetId) : await openComment(user, targetId);
  const target = targetType === TARGET.POST ? opened.post : opened.comment;
  const ownOrganizerPost = targetType === TARGET.POST && target.fromOrganizer;
  if (target.userId === user.id && !ownOrganizerPost) throw unprocessable('You cannot report your own content', 'CANNOT_REPORT_OWN');
  const key = { reporterId: user.id, targetType, targetId: target.id };
  if (await models.CommunityReport.count({ where: key })) throw conflict('You already reported this', 'ALREADY_REPORTED');
  try {
    const row = await models.CommunityReport.create({ ...key, communityId: opened.community.id, reason, note: note || null });
    return { id: row.id, reported: true };
  } catch (err) {
    if (err instanceof UniqueConstraintError) throw conflict('You already reported this', 'ALREADY_REPORTED');
    throw err;
  }
}

module.exports = {
  listPosts,
  createPost,
  getPost,
  deletePost,
  likePost,
  likeComment,
  listComments,
  createComment,
  deleteComment,
  report,
  // shared with moderation.service / listeners
  serializePosts,
  refreshPostCount,
  refreshCommentCount,
  refreshLikeCount,
  assertLinkableEvent,
};
