'use strict';

/**
 * Keeps event-group membership in step with the rest of the platform
 * («عند حجز فعالية تنضم تلقائيًا إلى مجموعتها»).
 *
 *   ticket.issued (event, ticket, order)          the holder joins the event's group
 *   ticket.claimed (event, ticket, userId)        a ticket booked for someone else was opened by its holder
 *   volunteer.accepted (event, application, userId)   accepted volunteers join too
 *   ticket.status_changed (event, ticket, to)     refunded / revoked / expired and no other way in → leaves the group
 *   volunteer.cancelled (event, application, userId)  same for a volunteer who is no longer accepted
 *   user.deleted (userId)                         memberships removed; the person's posts, comments, messages disappear
 */
const { sequelize, models } = require('../../database');
const C = require('../../shared/constants');
const core = require('./community.service');
const posts = require('./posts.service');

const STATUS = C.COMMUNITY_CONTENT_STATUS;
const LOST_ACCESS = [C.TICKET_STATUS.REFUNDED, C.TICKET_STATUS.REVOKED, C.TICKET_STATUS.EXPIRED];

/** Payloads carry the event as a model, a plain object or only an id. */
async function eventOf(payload) {
  const given = payload.event;
  if (given && given.id && given.name) return given;
  const id = (given && given.id) || payload.eventId || (payload.ticket && payload.ticket.eventId) || (payload.application && payload.application.eventId);
  return id ? models.Event.findByPk(id) : null;
}

async function joinEventGroup(payload, userId, role) {
  if (!userId) return null;
  const event = await eventOf(payload);
  if (!event) return null;
  const group = await core.ensureEventGroup(event);
  return core.addMember(group.id, userId, { role });
}

const onTicketIssued = (p) => joinEventGroup(p, p.ticket && p.ticket.holderUserId);
const onTicketClaimed = (p) => joinEventGroup(p, p.userId || (p.ticket && p.ticket.holderUserId));
const onVolunteerAccepted = (p) => joinEventGroup(p, p.userId || (p.application && p.application.userId), C.COMMUNITY_MEMBER_ROLE.VOLUNTEER);

async function onTicketStatusChanged(p) {
  const ticket = p.ticket;
  if (!ticket || !ticket.holderUserId || !LOST_ACCESS.includes(p.to)) return;
  await leaveIfNoAccess(ticket.holderUserId, ticket.eventId || (p.event && p.event.id));
}

async function leaveIfNoAccess(userId, eventId) {
  if (!userId || !eventId || (await core.hasEventAccess(userId, eventId))) return; // another ticket / volunteer pass still opens the event
  const group = await models.Community.findOne({ where: { eventId } });
  if (group) await core.removeMember(group.id, userId);
}

const onVolunteerCancelled = (p) => leaveIfNoAccess(p.userId || (p.application && p.application.userId), (p.event && p.event.id) || (p.application && p.application.eventId));

/** M-14f: the account is gone — nothing the person wrote stays visible. */
async function onUserDeleted({ userId }) {
  if (!userId) return;
  const hide = { status: STATUS.HIDDEN, hiddenAt: new Date(), hiddenReason: 'account_deleted' };
  const mine = { userId, status: STATUS.VISIBLE };

  const [memberships, ownPosts, ownComments, likes] = await Promise.all([
    models.CommunityMember.findAll({ where: { userId }, attributes: ['communityId'] }),
    models.CommunityPost.findAll({ where: mine, attributes: ['id', 'communityId'] }),
    models.CommunityComment.findAll({ where: mine, attributes: ['id', 'postId'] }),
    models.CommunityLike.findAll({ where: { userId }, attributes: ['targetType', 'targetId'] }),
  ]);

  await sequelize.transaction(async (transaction) => {
    await models.CommunityMember.destroy({ where: { userId }, transaction });
    await models.CommunityPost.update({ ...hide, pinned: false }, { where: mine, transaction });
    await models.CommunityComment.update(hide, { where: mine, transaction });
    await models.CommunityMessage.update(hide, { where: mine, transaction });
    await models.CommunityLike.destroy({ where: { userId }, transaction });
  });

  // Repair every counter that included the person.
  const communityIds = new Set([...memberships.map((m) => m.communityId), ...ownPosts.map((p) => p.communityId)]);
  for (const id of new Set(memberships.map((m) => m.communityId))) await core.refreshMemberCount(id);
  for (const id of communityIds) await posts.refreshPostCount(id);
  for (const id of new Set(ownComments.map((c) => c.postId))) await posts.refreshCommentCount(id);
  for (const like of likes) await posts.refreshLikeCount(like.targetType, like.targetId);
}

function register(bus) {
  bus.on('ticket.issued', onTicketIssued);
  bus.on('ticket.claimed', onTicketClaimed);
  bus.on('volunteer.accepted', onVolunteerAccepted);
  bus.on('ticket.status_changed', onTicketStatusChanged);
  bus.on('volunteer.cancelled', onVolunteerCancelled);
  bus.on('user.deleted', onUserDeleted);
}

module.exports = { register, onTicketIssued, onTicketClaimed, onVolunteerAccepted, onTicketStatusChanged, onVolunteerCancelled, onUserDeleted };
