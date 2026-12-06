'use strict';

/**
 * Attendee inbox (M-16a/b). One list made of two sources:
 *   - NotificationDelivery rows: organizer broadcasts and system messages fanned out to ticket holders (OP-001..003)
 *   - UserNotification rows: per-user system notifications (payment due, session reminder, volunteer decision,
 *     community reply, organizer change) created by `notify()` from listeners and jobs.
 * Every item carries a `type`, the `category` chip it is filed under and the `action` the app opens.
 * Texts are stored in both languages and picked for the reader when the inbox is read.
 */
const { Op, UniqueConstraintError } = require('sequelize');
const { models } = require('../../database');
const C = require('../../shared/constants');
const { parsePagination, buildMeta } = require('../../shared/http');
const { notFound } = require('../../shared/errors');
const { pick } = require('../../shared/i18n');
const logger = require('../../shared/logger');

const T = C.NOTIFICATION_TYPE;
const CAT = C.NOTIFICATION_CATEGORY;

const TYPE_CATEGORY = {
  // M-16a has four chips (الكل · الفعاليات · المجتمع · التطوع): booking notices live under «الفعاليات»
  [T.PAYMENT_DUE]: CAT.EVENTS,
  [T.ORDER_CANCELLED]: CAT.EVENTS,
  [T.TICKET_ISSUED]: CAT.EVENTS,
  [T.SESSION_REMINDER]: CAT.EVENTS,
  [T.ORGANIZER_CHANGE]: CAT.EVENTS,
  [T.ANNOUNCEMENT]: CAT.EVENTS,
  [T.MEETING_UPDATE]: CAT.EVENTS,
  [T.VOLUNTEER_DECISION]: CAT.VOLUNTEERING,
  [T.COMMUNITY_REPLY]: CAT.COMMUNITY,
};

/**
 * The switch of screen M-14d that governs each type. `null` = no switch: always delivered.
 * `payment_reminders` exists as a switch but is locked on — unpaid bookings are cancelled automatically, so the
 * person must hear about it.
 */
const PREF_KEY = {
  [T.SESSION_REMINDER]: 'event_reminders',
  [T.PAYMENT_DUE]: 'payment_reminders',
  [T.ORDER_CANCELLED]: 'payment_reminders',
  [T.ORGANIZER_CHANGE]: 'organizer_changes',
  [T.ANNOUNCEMENT]: 'organizer_changes',
  [T.COMMUNITY_REPLY]: 'community_replies',
  [T.VOLUNTEER_DECISION]: null,
  [T.TICKET_ISSUED]: null,
  [T.MEETING_UPDATE]: null,
};
const ALWAYS_ON = new Set(['payment_reminders']);

const CATEGORY_NAMES = {
  all: { ar: 'الكل', en: 'All' },
  [CAT.BOOKINGS]: { ar: 'الحجوزات', en: 'Bookings' },
  [CAT.EVENTS]: { ar: 'الفعاليات', en: 'Events' },
  [CAT.COMMUNITY]: { ar: 'المجتمع', en: 'Community' },
  [CAT.VOLUNTEERING]: { ar: 'التطوع', en: 'Volunteering' },
};

// ── preferences (M-14d) ──────────────────────────────────────────────────────────────────

/** The shared preferences service is owned by another module; fall back to the stored switches when it is unavailable. */
function sharedPrefs() {
  try {
    const mod = require('../../shared/services/notificationPrefs');
    return mod && typeof mod.isEnabled === 'function' ? mod : null;
  } catch (err) {
    return null;
  }
}

/** May a notification governed by switch `key` reach this person? A missing key means on. */
function isEnabled(user, key) {
  if (!key || ALWAYS_ON.has(key)) return true;
  const shared = sharedPrefs();
  if (shared) return shared.isEnabled(user, key) !== false;
  return !(user && user.notificationPrefs && user.notificationPrefs[key] === false);
}

const allowsType = (user, type) => isEnabled(user, PREF_KEY[type]);

// ── creating per-user notifications ──────────────────────────────────────────────────────

/**
 * Create one inbox item for one person, unless they switched that kind off. `dedupeKey` makes a repeated domain
 * event or job run a no-op. Returns the row, or null when nothing was created.
 */
async function notify({ userId, eventId = null, type, title, body, action = null, dedupeKey = null }) {
  if (!userId) return null;
  const user = await models.User.findByPk(userId, { attributes: ['id', 'status', 'notificationPrefs', 'deletedAt'] });
  if (!user || user.status === C.USER_STATUS.DISABLED || user.deletedAt) return null;
  if (!allowsType(user, type)) return null;
  try {
    return await models.UserNotification.create({
      userId, eventId, type, category: TYPE_CATEGORY[type], title, body,
      actionType: action ? action.type : null, actionTargetId: action && action.targetId ? String(action.targetId) : null, dedupeKey,
    });
  } catch (err) {
    if (err instanceof UniqueConstraintError) return null; // already notified
    throw err;
  }
}

/** Same as `notify` for many people; one person's failure never stops the others. */
async function notifyMany(userIds, build) {
  let created = 0;
  for (const userId of [...new Set(userIds.filter(Boolean))]) {
    try {
      if (await notify({ userId, ...build(userId) })) created += 1;
    } catch (err) {
      logger.error({ err, userId }, 'could not create a notification');
    }
  }
  return created;
}

// ── reading ──────────────────────────────────────────────────────────────────────────────

const idFromLink = (deepLink, prefix) => (deepLink && deepLink.startsWith(prefix) ? deepLink.slice(prefix.length).split(/[/?#]/)[0] || null : null);

/** Type, category and action of a broadcast/system message delivery, derived from its trigger and deep link. */
function classifyMessage(message, eventId) {
  const openEvent = { type: 'open_event', targetId: eventId };
  switch (message.trigger) {
    case 'agenda_change': {
      const sessionId = idFromLink(message.deepLink, '/sessions/');
      return { type: T.ORGANIZER_CHANGE, action: sessionId ? { type: 'open_session', targetId: sessionId } : openEvent };
    }
    case 'event_update': return { type: T.ORGANIZER_CHANGE, action: openEvent };
    case 'ticket_issued': {
      const ticketId = idFromLink(message.deepLink, '/tickets/');
      return { type: T.TICKET_ISSUED, action: ticketId ? { type: 'open_ticket', targetId: ticketId } : null };
    }
    case 'meeting_update': {
      const meetingId = idFromLink(message.deepLink, '/meetings/');
      return { type: T.MEETING_UPDATE, action: meetingId ? { type: 'open_meeting', targetId: meetingId } : null };
    }
    default: return { type: T.ANNOUNCEMENT, action: openEvent };
  }
}

/** Everything in the person's inbox, newest first, as uniform items (not yet language-picked). */
async function collect(user, { eventId } = {}) {
  const scope = eventId ? { eventId } : {};
  const [deliveries, personal] = await Promise.all([
    models.NotificationDelivery.findAll({ where: { userId: user.id, status: C.DELIVERY_STATUS.DELIVERED, ...scope }, include: [{ model: models.NotificationMessage, as: 'message' }], order: [['createdAt', 'DESC']] }),
    models.UserNotification.findAll({ where: { userId: user.id, ...scope }, order: [['createdAt', 'DESC']] }),
  ]);
  // One inbox row per message (a user may hold a push AND an e-mail delivery of it).
  const byMessage = new Map();
  for (const d of deliveries) {
    if (!d.message) continue;
    const row = byMessage.get(d.messageId);
    if (!row) byMessage.set(d.messageId, { d, readAt: d.readAt });
    else if (!d.readAt) row.readAt = null;
  }
  const items = [];
  for (const { d, readAt } of byMessage.values()) {
    const { type, action } = classifyMessage(d.message, d.eventId);
    items.push({ source: 'delivery', id: d.id, messageId: d.messageId, eventId: d.eventId, kind: d.message.kind, trigger: d.message.trigger, title: d.message.title, body: d.message.body, deepLink: d.message.deepLink, type, category: TYPE_CATEGORY[type], action, at: d.deliveredAt || d.createdAt, readAt });
  }
  for (const n of personal) {
    items.push({ source: 'personal', id: n.id, messageId: null, eventId: n.eventId, kind: 'system', trigger: n.type, title: n.title, body: n.body, deepLink: null, type: n.type, category: n.category === CAT.BOOKINGS ? CAT.EVENTS : n.category, action: n.actionType ? { type: n.actionType, targetId: n.actionTargetId } : null, at: n.createdAt, readAt: n.readAt });
  }
  return items.sort((a, b) => b.at - a.at);
}

const present = (i, lang) => ({
  id: i.id,
  messageId: i.messageId,
  eventId: i.eventId,
  kind: i.kind,
  trigger: i.trigger,
  type: i.type,
  category: i.category,
  title: pick(i.title, lang, 'en').text,
  body: pick(i.body, lang, 'en').text,
  deepLink: i.deepLink,
  action: i.action,
  read: Boolean(i.readAt),
  readAt: i.readAt,
  receivedAt: i.at,
  createdAt: i.at,
});

async function inbox(user, query, lang) {
  const all = await collect(user, { eventId: query.eventId });
  const items = query.category ? all.filter((i) => i.category === query.category) : all;
  const pg = parsePagination(query, { defaultSize: 20 });
  return {
    rows: items.slice(pg.offset, pg.offset + pg.limit).map((i) => present(i, lang)),
    meta: buildMeta(pg, items.length),
    unreadCount: items.filter((i) => !i.readAt).length,
  };
}

/** Chips of M-16a with how many unread items each holds. */
async function categories(user, lang) {
  const all = await collect(user);
  const count = (key) => all.filter((i) => (key === 'all' || i.category === key));
  return ['all', ...Object.values(CAT).filter((key) => key !== CAT.BOOKINGS)].map((key) => ({ key, name: CATEGORY_NAMES[key][lang] || CATEGORY_NAMES[key].en, count: count(key).length, unreadCount: count(key).filter((i) => !i.readAt).length }));
}

async function markRead(user, id) {
  const delivery = await models.NotificationDelivery.findOne({ where: { id, userId: user.id } });
  if (delivery) {
    await models.NotificationDelivery.update({ readAt: new Date() }, { where: { messageId: delivery.messageId, userId: user.id, readAt: null } });
    return { id: delivery.id, read: true };
  }
  const personal = await models.UserNotification.findOne({ where: { id, userId: user.id } });
  if (!personal) throw notFound('Notification');
  if (!personal.readAt) await personal.update({ readAt: new Date() });
  return { id: personal.id, read: true };
}

/** «تحديد الكل كمقروء» — everything, or only the items of one chip. */
async function markAllRead(user, { category } = {}) {
  const unread = (await collect(user)).filter((i) => !i.readAt && (!category || i.category === category));
  const now = new Date();
  const messageIds = unread.filter((i) => i.source === 'delivery').map((i) => i.messageId);
  const personalIds = unread.filter((i) => i.source === 'personal').map((i) => i.id);
  if (messageIds.length) await models.NotificationDelivery.update({ readAt: now }, { where: { userId: user.id, messageId: { [Op.in]: messageIds }, readAt: null } });
  if (personalIds.length) await models.UserNotification.update({ readAt: now }, { where: { userId: user.id, id: { [Op.in]: personalIds }, readAt: null } });
  const left = (await collect(user)).filter((i) => !i.readAt).length;
  return { marked: unread.length, unreadCount: left };
}

module.exports = { notify, notifyMany, isEnabled, allowsType, inbox, categories, markRead, markAllRead, classifyMessage, PREF_KEY, TYPE_CATEGORY };
