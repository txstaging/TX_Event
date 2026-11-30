'use strict';

/**
 * The «المحادثة» tab (M-11j): ONE public chat per community — there are no private messages.
 * The app polls: `?after=<newest id it has>` for new messages, `?before=<oldest id>` to scroll back.
 * A cursor is a message id (exact, tie-safe) or an ISO time.
 */
const { Op } = require('sequelize');
const { models } = require('../../database');
const C = require('../../shared/constants');
const { unprocessable } = require('../../shared/errors');
const { isUuid } = require('../../shared/middleware/guard');
const core = require('./community.service');

const VISIBLE = C.COMMUNITY_CONTENT_STATUS.VISIBLE;
const DEFAULT_LIMIT = 30;

const serialize = (message, user) => ({
  id: message.id,
  communityId: message.communityId,
  body: message.body,
  createdAt: message.createdAt,
  isMine: message.userId === user.id,
  author: core.authorCard(message.author),
});

/** Turns `before` / `after` into a `(createdAt, id)` comparison. */
async function cursorWhere(communityId, value, direction) {
  const op = direction === 'before' ? Op.lt : Op.gt;
  if (!isUuid(value)) return { createdAt: { [op]: new Date(value) } };
  const anchor = await models.CommunityMessage.findOne({ where: { id: value, communityId }, attributes: ['id', 'createdAt'] });
  if (!anchor) throw unprocessable('Unknown message cursor', 'INVALID_CURSOR');
  return { [Op.or]: [{ createdAt: { [op]: anchor.createdAt } }, { createdAt: anchor.createdAt, id: { [op]: anchor.id } }] };
}

/**
 * Messages in chronological order.
 *   no cursor  the newest `limit` messages
 *   before     the `limit` messages just older than the cursor (scroll back)
 *   after      the `limit` messages just newer than the cursor (polling)
 * `meta.hasMore` says whether more exist in the direction that was asked for.
 */
async function listMessages(user, communityId, { before, after, limit = DEFAULT_LIMIT }) {
  const { community } = await core.openCommunity(user, communityId);
  const forward = Boolean(after);
  const where = { communityId: community.id, status: VISIBLE };
  if (after) Object.assign(where, await cursorWhere(community.id, after, 'after'));
  else if (before) Object.assign(where, await cursorWhere(community.id, before, 'before'));
  const dir = forward ? 'ASC' : 'DESC';
  const found = await models.CommunityMessage.findAll({
    where, include: [{ model: models.User, as: 'author', attributes: core.USER_ATTRS }], order: [['createdAt', dir], ['id', dir]], limit: limit + 1,
  });
  const hasMore = found.length > limit;
  const page = found.slice(0, limit);
  if (!forward) page.reverse();
  const [online, fresh] = await Promise.all([core.onlineCount(community.id), models.Community.findByPk(community.id, { attributes: ['memberCount'] })]);
  return {
    rows: page.map((m) => serialize(m, user)),
    meta: {
      limit,
      hasMore,
      oldestId: page.length ? page[0].id : null,
      newestId: page.length ? page[page.length - 1].id : null,
      onlineCount: online,
      memberCount: fresh ? fresh.memberCount : community.memberCount,
    },
  };
}

async function sendMessage(user, communityId, { body }) {
  const { community } = await core.openCommunity(user, communityId);
  const message = await models.CommunityMessage.create({ communityId: community.id, userId: user.id, body });
  message.author = user;
  return serialize(message, user);
}

module.exports = { listMessages, sendMessage };
