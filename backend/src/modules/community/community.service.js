'use strict';

/**
 * Community core (mobile section 07): who may open a community, membership, the lists
 * (M-12a «مجموعاتي», M-12b «اكتشف», Home «مجتمعات تناسبك») and the About screen (M-12c).
 *
 * Access rules
 *   event group   only people with event access (active ticket / accepted volunteer) — `403 EVENT_SPACE_LOCKED`.
 *                 Membership is automatic (listeners.js) and is repaired here on first use; it cannot be joined or left by hand.
 *   TX community  anybody signed in reads the About screen; posts and chat need membership — `403 COMMUNITY_JOIN_REQUIRED`.
 *
 * Other modules may call `ensureEventGroup(event, { transaction? })` and `suggestedFor(user, { limit, lang })`.
 */
const { Op, QueryTypes } = require('sequelize');
const { sequelize, models } = require('../../database');
const C = require('../../shared/constants');
const { notFound, forbidden, conflict } = require('../../shared/errors');
const { t } = require('../../shared/i18n');
const { isUuid } = require('../../shared/middleware/guard');

const KIND = C.COMMUNITY_KIND;
const VISIBLE = C.COMMUNITY_CONTENT_STATUS.VISIBLE;
/** «38 متصلًا الآن» = members seen in the last 5 minutes. */
const ONLINE_WINDOW_MS = 5 * 60_000;
/** Do not write `lastSeenAt` more often than this per member. */
const SEEN_THROTTLE_MS = 30_000;
const UNREAD_CAP = 99;
const WEEK_MS = 7 * 24 * 3_600_000;
const PREVIEW_LENGTH = 120;
/** Events an attendee can see (same rule as `publicEvent`). */
const PUBLIC_EVENT_STATUSES = [C.EVENT_STATUS.PUBLISHED, C.EVENT_STATUS.OPEN, C.EVENT_STATUS.CLOSED];
const USER_ATTRS = ['id', 'fullName', 'firstName', 'headline', 'company', 'avatarUrl'];

// ── Event access ────────────────────────────────────────────
const fallbackEventAccess = async (userId, eventId) =>
  (await models.Ticket.count({ where: { eventId, holderUserId: userId, status: { [Op.in]: [C.TICKET_STATUS.ACTIVE, C.TICKET_STATUS.CHECKED_IN] } } })) > 0;

let sharedEventAccess = null;
/** `hasEventAccess` of the event-space kernel when it is present, else the ticket rule above. */
async function hasEventAccess(userId, eventId) {
  if (!userId || !eventId) return false;
  if (!sharedEventAccess) {
    try {
      sharedEventAccess = require('../../shared/middleware/eventAccess').hasEventAccess || null;
    } catch (err) {
      if (err.code !== 'MODULE_NOT_FOUND') throw err;
    }
  }
  return Boolean(await (sharedEventAccess || fallbackEventAccess)(userId, eventId));
}

/** The group of a hidden, deleted or still-draft event does not exist for attendees. */
const eventIsOpenToAttendees = (event) => Boolean(event && !event.hiddenByPlatform && !event.deletedAt && event.status !== C.EVENT_STATUS.DRAFT);

// ── Small serializers ───────────────────────────────────────
/** Author card used on posts, comments and chat messages. `jobTitle` is the `headline` column. */
const authorCard = (user) => (user
  ? { id: user.id, fullName: user.fullName, jobTitle: user.headline || null, company: user.company || null, avatarUrl: user.avatarUrl || null }
  : null);

const firstNameOf = (user) => (user ? user.firstName || String(user.fullName || '').trim().split(/\s+/)[0] || null : null);
const preview = (text) => String(text || '').replace(/\s+/g, ' ').trim().slice(0, PREVIEW_LENGTH);

function phaseOf(event, now = new Date()) {
  if (now < new Date(event.startsAt)) return 'upcoming';
  return now <= new Date(event.endsAt) ? 'live' : 'ended';
}

const eventCard = (event, lang) => (event
  ? { id: event.id, name: t(event.name, lang, event.defaultLanguage), startsAt: event.startsAt, endsAt: event.endsAt, phase: phaseOf(event) }
  : null);

/** Event groups always show the live event name. */
const nameOf = (community, lang) => (community.kind === KIND.EVENT && community.event
  ? t(community.event.name, lang, community.event.defaultLanguage)
  : t(community.name, lang));

const imageOf = (community) => community.imageUrl || (community.event && (community.event.coverImageUrl || community.event.logoUrl)) || null;

/** The organizer as shown to attendees on «من المنظّم» posts (never the staff member's own account). */
async function organizerCard(community, lang) {
  const event = community.event || (community.eventId ? await models.Event.findByPk(community.eventId) : null);
  const org = event ? await models.Organization.findByPk(event.organizationId, { attributes: ['id', 'name', 'nameAr', 'logoUrl'] }) : null;
  if (!org) return { id: null, fullName: null, jobTitle: null, company: null, avatarUrl: null, isOrganizer: true };
  return { id: null, fullName: (lang === 'ar' && org.nameAr) || org.name, jobTitle: null, company: null, avatarUrl: org.logoUrl || null, isOrganizer: true, organizationId: org.id };
}

// ── Loading & access ────────────────────────────────────────
/** An active community by id (with its event). Unknown, draft and archived ones are a 404. */
async function loadCommunity(id) {
  if (!isUuid(id)) throw notFound('Community');
  const community = await models.Community.findOne({ where: { id, status: C.COMMUNITY_STATUS.ACTIVE }, include: [{ model: models.Event, as: 'event' }] });
  if (!community) throw notFound('Community');
  if (community.kind === KIND.EVENT && !eventIsOpenToAttendees(community.event)) throw notFound('Community');
  return community;
}

const refreshMemberCount = (communityId, transaction) => sequelize.query(
  'UPDATE communities SET member_count = (SELECT COUNT(*) FROM community_members WHERE community_id = :communityId) WHERE id = :communityId',
  { replacements: { communityId }, transaction },
);

/** Idempotent: a second call for the same pair changes nothing. */
async function addMember(communityId, userId, { role = C.COMMUNITY_MEMBER_ROLE.MEMBER, transaction } = {}) {
  await models.CommunityMember.bulkCreate([{ communityId, userId, role }], { ignoreDuplicates: true, transaction });
  await refreshMemberCount(communityId, transaction);
  return models.CommunityMember.findOne({ where: { communityId, userId }, transaction });
}

async function removeMember(communityId, userId, { transaction } = {}) {
  const removed = await models.CommunityMember.destroy({ where: { communityId, userId }, transaction });
  if (removed) await refreshMemberCount(communityId, transaction);
  return removed > 0;
}

async function touchSeen(member) {
  const now = new Date();
  if (member.lastSeenAt && now - new Date(member.lastSeenAt) < SEEN_THROTTLE_MS) return;
  await member.update({ lastSeenAt: now });
}

/**
 * Applies the access rules for `user` and returns the membership row (null for a TX community the user
 * has not joined). Also records presence (`lastSeenAt`).
 */
async function resolveAccess(user, community) {
  let member = await models.CommunityMember.findOne({ where: { communityId: community.id, userId: user.id } });
  if (community.kind === KIND.EVENT) {
    if (!(await hasEventAccess(user.id, community.eventId))) throw forbidden('Book a ticket to open this event’s group', 'EVENT_SPACE_LOCKED');
    if (!member) { // booked before the group existed / the listener is still running
      member = await addMember(community.id, user.id);
      const fresh = await models.Community.findByPk(community.id, { attributes: ['memberCount'] });
      community.memberCount = fresh.memberCount;
    }
  }
  if (member) await touchSeen(member);
  return member;
}

async function requireMember(user, community) {
  const member = await resolveAccess(user, community);
  if (!member) throw forbidden('Join this community to see its posts and take part in the chat', 'COMMUNITY_JOIN_REQUIRED');
  return member;
}

/** Load + access check for the member-only endpoints (posts, chat, read marker). */
async function openCommunity(user, id) {
  const community = await loadCommunity(id);
  const member = await requireMember(user, community);
  return { community, member };
}

/** The community of an event; created on first use. Safe to call concurrently and inside a transaction. */
async function ensureEventGroup(event, { transaction } = {}) {
  const where = { eventId: event.id };
  const existing = await models.Community.findOne({ where, transaction });
  if (existing) return existing;
  await models.Community.bulkCreate(
    [{ kind: KIND.EVENT, eventId: event.id, name: event.name || {}, imageUrl: event.coverImageUrl || event.logoUrl || null, status: C.COMMUNITY_STATUS.ACTIVE }],
    { ignoreDuplicates: true, transaction },
  );
  return models.Community.findOne({ where, transaction });
}

// ── Counters ────────────────────────────────────────────────
const onlineCount = (communityId) => models.CommunityMember.count({ where: { communityId, lastSeenAt: { [Op.gte]: new Date(Date.now() - ONLINE_WINDOW_MS) } } });

/** Chat messages + posts by OTHER people since the member last read (or joined), capped at 99. */
async function unreadCount(member) {
  const where = { communityId: member.communityId, status: VISIBLE, userId: { [Op.ne]: member.userId }, createdAt: { [Op.gt]: member.lastReadAt || member.createdAt } };
  const [messages, posts] = await Promise.all([models.CommunityMessage.count({ where }), models.CommunityPost.count({ where })]);
  return Math.min(messages + posts, UNREAD_CAP);
}

async function postsThisWeek(communityIds) {
  if (!communityIds.length) return new Map();
  const rows = await models.CommunityPost.findAll({
    where: { communityId: { [Op.in]: communityIds }, status: VISIBLE, createdAt: { [Op.gte]: new Date(Date.now() - WEEK_MS) } },
    attributes: ['communityId', [sequelize.fn('COUNT', sequelize.col('id')), 'n']],
    group: ['communityId'],
    raw: true,
  });
  return new Map(rows.map((r) => [r.communityId, Number(r.n)]));
}

/** `{ at, kind: post | message, postType, preview, authorName, fromOrganizer }` of the newest visible item, or null. */
async function lastActivity(community, lang) {
  const where = { communityId: community.id, status: VISIBLE };
  const author = { model: models.User, as: 'author', attributes: USER_ATTRS };
  const order = [['createdAt', 'DESC'], ['id', 'DESC']];
  const [message, post] = await Promise.all([
    models.CommunityMessage.findOne({ where, include: [author], order }),
    models.CommunityPost.findOne({ where, include: [author], order }),
  ]);
  if (!message && !post) return null;
  if (message && (!post || message.createdAt >= post.createdAt)) {
    return { at: message.createdAt, kind: 'message', postType: null, preview: preview(message.body), authorName: firstNameOf(message.author), fromOrganizer: false };
  }
  const authorName = post.fromOrganizer ? (await organizerCard(community, lang)).fullName : firstNameOf(post.author);
  return { at: post.createdAt, kind: 'post', postType: post.type, preview: preview(post.body), authorName, fromOrganizer: post.fromOrganizer };
}

// ── M-12a My groups ─────────────────────────────────────────
async function listItem(community, member, lang) {
  const [unread, activity] = await Promise.all([unreadCount(member), lastActivity(community, lang)]);
  return {
    id: community.id,
    kind: community.kind,
    name: nameOf(community, lang),
    imageUrl: imageOf(community),
    memberCount: community.memberCount,
    official: community.official,
    unreadCount: unread,
    lastActivity: activity,
    event: community.kind === KIND.EVENT ? eventCard(community.event, lang) : null,
    joinedAt: member.createdAt,
  };
}

/** `{ eventGroups, communities }`, most recently active first. Event groups the user lost access to are left out. */
async function listMine(user, lang) {
  const memberships = await models.CommunityMember.findAll({
    where: { userId: user.id },
    include: [{ model: models.Community, as: 'community', required: true, where: { status: C.COMMUNITY_STATUS.ACTIVE }, include: [{ model: models.Event, as: 'event' }] }],
  });
  const items = (await Promise.all(memberships.map(async (member) => {
    const community = member.community;
    if (community.kind === KIND.EVENT) {
      if (!eventIsOpenToAttendees(community.event) || !(await hasEventAccess(user.id, community.eventId))) return null;
    }
    return listItem(community, member, lang);
  }))).filter(Boolean);
  const recency = (i) => new Date((i.lastActivity && i.lastActivity.at) || i.joinedAt).getTime();
  items.sort((a, b) => recency(b) - recency(a));
  return { eventGroups: items.filter((i) => i.kind === KIND.EVENT), communities: items.filter((i) => i.kind === KIND.TX) };
}

// ── M-12b Discover / Home «مجتمعات تناسبك» ───────────────────
const likePattern = (q) => `%${String(q).replace(/[\\%_]/g, '\\$&')}%`;

/**
 * TX communities the user has NOT joined, best match first (shared interests, then featured, then size).
 * Returns `{ rows: [{ id, matched }], total }`.
 */
async function discoverRows(user, { q, interestId, excludeId, featuredOnly = false, limit = 20, offset = 0, withTotal = false } = {}) {
  const replacements = { userId: user ? user.id : null, limit, offset };
  const where = ["c.kind = 'tx'", "c.status = 'active'"];
  if (user) where.push('NOT EXISTS (SELECT 1 FROM community_members m WHERE m.community_id = c.id AND m.user_id = :userId)');
  if (featuredOnly) where.push('c.featured = true');
  if (excludeId) { where.push('c.id <> :excludeId'); replacements.excludeId = excludeId; }
  if (q) {
    where.push("(c.name->>'en' ILIKE :q OR c.name->>'ar' ILIKE :q OR c.tagline->>'en' ILIKE :q OR c.tagline->>'ar' ILIKE :q)");
    replacements.q = likePattern(q);
  }
  if (interestId) {
    where.push('EXISTS (SELECT 1 FROM community_interests x WHERE x.community_id = c.id AND x.interest_id = :interestId)');
    replacements.interestId = interestId;
  }
  const from = `FROM communities c
    LEFT JOIN (
      SELECT ci.community_id, COUNT(*) AS n FROM community_interests ci
      JOIN user_interests ui ON ui.interest_id = ci.interest_id AND ui.user_id = :userId
      GROUP BY ci.community_id
    ) mi ON mi.community_id = c.id
    WHERE ${where.join(' AND ')}`;
  const rows = await sequelize.query(
    `SELECT c.id, COALESCE(mi.n, 0) AS matched ${from}
     ORDER BY COALESCE(mi.n, 0) DESC, c.featured DESC, c.member_count DESC, c.created_at DESC, c.id
     LIMIT :limit OFFSET :offset`,
    { replacements, type: QueryTypes.SELECT },
  );
  let total = rows.length;
  if (withTotal) {
    const [count] = await sequelize.query(`SELECT COUNT(*) AS n ${from}`, { replacements, type: QueryTypes.SELECT });
    total = Number(count.n);
  }
  return { rows: rows.map((r) => ({ id: r.id, matched: Number(r.matched) })), total };
}

/** Discover / Home cards for `[{ id, matched }]`, in the same order. */
async function discoverCards(rows, lang) {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const [communities, week] = await Promise.all([models.Community.findAll({ where: { id: { [Op.in]: ids } } }), postsThisWeek(ids)]);
  const byId = new Map(communities.map((c) => [c.id, c]));
  return rows.filter((r) => byId.has(r.id)).map((r) => {
    const c = byId.get(r.id);
    return {
      id: c.id,
      kind: c.kind,
      name: t(c.name, lang),
      tagline: t(c.tagline, lang),
      imageUrl: c.imageUrl || null,
      official: c.official,
      featured: c.featured,
      memberCount: c.memberCount,
      matchedInterests: r.matched,
      postsThisWeek: week.get(c.id) || 0,
      isMember: false,
    };
  });
}

/** `interest` may be an interest id or its key. Returns the id, or `false` when it does not exist. */
async function resolveInterestId(interest) {
  if (!interest) return null;
  const row = await models.Interest.findOne({ where: isUuid(interest) ? { id: interest } : { key: interest }, attributes: ['id'] });
  return row ? row.id : false;
}

/** `{ featured, rows, total }` — the featured card is not repeated in the list. */
async function discover(user, { q, interest, limit, offset }, lang) {
  const interestId = await resolveInterestId(interest);
  if (interestId === false) return { featured: null, rows: [], total: 0 };
  const filters = { q, interestId };
  const top = await discoverRows(user, { ...filters, featuredOnly: true, limit: 1 });
  const featuredRow = top.rows[0] || null;
  const list = await discoverRows(user, { ...filters, excludeId: featuredRow && featuredRow.id, limit, offset, withTotal: true });
  const cards = await discoverCards([...(featuredRow ? [featuredRow] : []), ...list.rows], lang);
  return { featured: featuredRow ? cards[0] : null, rows: featuredRow ? cards.slice(1) : cards, total: list.total };
}

/**
 * Home card «مجتمعات تناسبك» and `GET /communities/suggested`: TX communities the user has not joined,
 * the ones sharing most interests first; when fewer match, featured / largest communities fill the list
 * (`matchedInterests: 0`). `user` may be null for a signed-out Home.
 */
async function suggestedFor(user, { limit = 5, lang = 'ar' } = {}) {
  const size = Math.min(Math.max(Number(limit) || 5, 1), 20);
  const { rows } = await discoverRows(user, { limit: size });
  return discoverCards(rows, lang);
}

// ── M-12c About ─────────────────────────────────────────────
async function relatedEventsCount(community) {
  if (community.kind !== KIND.TX) return 0;
  const [row] = await sequelize.query(
    `SELECT COUNT(DISTINCT e.id) AS n FROM events e
     JOIN event_interests ei ON ei.event_id = e.id
     JOIN community_interests ci ON ci.interest_id = ei.interest_id
     WHERE ci.community_id = :communityId AND e.hidden_by_platform = false AND e.deleted_at IS NULL AND e.status IN (:statuses)`,
    { replacements: { communityId: community.id, statuses: PUBLIC_EVENT_STATUSES }, type: QueryTypes.SELECT },
  );
  return Number(row.n);
}

/** «من مجالك»: other members with the same job title (case-insensitive) OR at least one interest in common with me. */
async function membersInYourField(community, user) {
  const [row] = await sequelize.query(
    `SELECT COUNT(*) AS n FROM community_members m
     JOIN users u ON u.id = m.user_id
     WHERE m.community_id = :communityId AND m.user_id <> :userId AND (
       (:headline <> '' AND LOWER(TRIM(COALESCE(u.headline, ''))) = :headline)
       OR EXISTS (SELECT 1 FROM user_interests a JOIN user_interests b ON b.interest_id = a.interest_id WHERE a.user_id = m.user_id AND b.user_id = :userId)
     )`,
    { replacements: { communityId: community.id, userId: user.id, headline: String(user.headline || '').trim().toLowerCase() }, type: QueryTypes.SELECT },
  );
  return Number(row.n);
}

async function about(user, community, member, lang) {
  const [related, sameField, week, online, unread, interests] = await Promise.all([
    relatedEventsCount(community),
    membersInYourField(community, user),
    postsThisWeek([community.id]),
    onlineCount(community.id),
    member ? unreadCount(member) : 0,
    community.kind === KIND.TX ? community.getInterests({ where: { active: true }, joinTableAttributes: [], order: [['sortOrder', 'ASC']] }) : [],
  ]);
  const isTx = community.kind === KIND.TX;
  return {
    id: community.id,
    kind: community.kind,
    name: nameOf(community, lang),
    tagline: t(community.tagline, lang),
    description: t(community.description, lang),
    imageUrl: imageOf(community),
    official: community.official,
    /** `public` = «عام» (anyone may join); `event` = ticket holders and volunteers of the event only. */
    visibility: isTx ? 'public' : 'event',
    memberCount: community.memberCount,
    onlineCount: online,
    isMember: Boolean(member),
    canJoin: isTx && !member,
    canLeave: isTx && Boolean(member),
    unreadCount: unread,
    lastReadAt: member ? member.lastReadAt : null,
    stats: { relatedEvents: related, membersInYourField: sameField, postsThisWeek: week.get(community.id) || 0 },
    rules: (Array.isArray(community.rules) ? community.rules : []).map((r) => t(r, lang)).filter(Boolean),
    interests: interests.map((i) => ({ id: i.id, key: i.key, name: t(i.name, lang) })),
    event: isTx ? null : eventCard(community.event, lang),
  };
}

async function getAbout(user, id, lang) {
  const community = await loadCommunity(id);
  const member = await resolveAccess(user, community);
  return about(user, community, member, lang);
}

/** `GET /events/:eventId/group` — the caller already passed `publicEvent`. */
async function eventGroupFor(user, event, lang) {
  if (!(await hasEventAccess(user.id, event.id))) throw forbidden('Book a ticket to open this event’s group', 'EVENT_SPACE_LOCKED');
  const group = await ensureEventGroup(event);
  return getAbout(user, group.id, lang);
}

// ── Join / leave (TX communities only) ──────────────────────
const assertJoinable = (community) => {
  if (community.kind !== KIND.TX) throw conflict('Event groups are joined automatically by booking the event', 'EVENT_GROUP_AUTO_MEMBERSHIP');
};

async function join(user, id) {
  const community = await loadCommunity(id);
  assertJoinable(community);
  const member = await addMember(community.id, user.id);
  await touchSeen(member);
  await community.reload();
  return { id: community.id, isMember: true, memberCount: community.memberCount };
}

async function leave(user, id) {
  const community = await loadCommunity(id);
  assertJoinable(community);
  await removeMember(community.id, user.id);
  await community.reload();
  return { id: community.id, isMember: false, memberCount: community.memberCount };
}

/** `POST /communities/:id/read` — everything up to now is read. */
async function markRead(user, id) {
  const { community, member } = await openCommunity(user, id);
  await member.update({ lastReadAt: new Date() });
  return { id: community.id, lastReadAt: member.lastReadAt, unreadCount: 0 };
}

module.exports = {
  // contract used by other modules
  suggestedFor,
  ensureEventGroup,
  // lists & about
  listMine,
  discover,
  getAbout,
  eventGroupFor,
  join,
  leave,
  markRead,
  // shared with the other services of this module
  loadCommunity,
  resolveAccess,
  requireMember,
  openCommunity,
  addMember,
  removeMember,
  refreshMemberCount,
  hasEventAccess,
  onlineCount,
  unreadCount,
  authorCard,
  organizerCard,
  eventCard,
  nameOf,
  USER_ATTRS,
  PUBLIC_EVENT_STATUSES,
  ONLINE_WINDOW_MS,
  UNREAD_CAP,
};
