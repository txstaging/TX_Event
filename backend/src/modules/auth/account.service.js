'use strict';

/**
 * The signed-in person's own account (mobile sections 01 «new account» and 09 «Account & settings»):
 * profile (M-03a/b, M-14b), onboarding (M-03c), account home (M-14a), attendee-list visibility (M-14c),
 * notification switches (M-14d) and account deletion (M-14f).
 *
 * Attendee-list rule every module codes against:
 *   a person is listed for an event  ⇔  user.attendeeListVisible === true
 *                                       AND the current ConsentRecord(user, event, 'attendee_list').granted === true
 */
const { Op } = require('sequelize');
const { sequelize, models } = require('../../database');
const C = require('../../shared/constants');
const bus = require('../../shared/bus');
const audit = require('../../shared/services/audit');
const notificationPrefs = require('../../shared/services/notificationPrefs');
const { pick } = require('../../shared/i18n');
const { uuid } = require('../../shared/crypto');
const { forbidden, notFound, unprocessable } = require('../../shared/errors');
const { invalidateUser, invalidateSession } = require('../../shared/middleware/auth');
// Documented contract (CONVENTIONS §1): consents are written only through the consent service (append-only history + `consent.changed`).
const consents = require('../commerce/consent.service');
const uploads = require('../app/uploads.service');
const auth = require('./auth.service');

const { User, Ticket, Event, ConsentRecord, UserInterest, PushToken, RefreshToken, OtpCode, OneTimeToken, UserIdentity } = models;

/** "Holds a ticket": anything that was not revoked, refunded or expired (an unpaid pay-later seat counts). */
const HELD = [C.TICKET_STATUS.PENDING, C.TICKET_STATUS.ACTIVE, C.TICKET_STATUS.CHECKED_IN];
/** Same definition as GET /me/summary: tickets that can still be used at the gate. */
const LIVE = [C.TICKET_STATUS.ACTIVE, C.TICKET_STATUS.CHECKED_IN];

const eventName = (event, lang) => pick(event.name, lang, event.defaultLanguage).text;

// ── Profile (M-03a/b, M-14b, M-14i) ─────────────────────────
/**
 * `fullName` is the display name used everywhere else (tickets, team lists) and always equals first + last
 * once the person has a first name. Clients that still send `fullName` get it split on the first space.
 */
async function updateProfile(user, input) {
  const patch = {};
  for (const key of ['company', 'bio', 'phone', 'avatarUrl', 'preferredLanguage']) if (input[key] !== undefined) patch[key] = input[key];
  if (input.headline !== undefined) patch.headline = input.headline;
  if (input.jobTitle !== undefined) patch.headline = input.jobTitle; // the new name wins

  if (input.firstName !== undefined || input.lastName !== undefined) {
    patch.firstName = input.firstName !== undefined ? input.firstName : user.firstName;
    patch.lastName = input.lastName !== undefined ? input.lastName : user.lastName;
    patch.fullName = [patch.firstName, patch.lastName].filter(Boolean).join(' ');
  } else if (input.fullName !== undefined) {
    const [first, ...rest] = input.fullName.split(/\s+/);
    patch.fullName = input.fullName;
    patch.firstName = first.slice(0, 80);
    patch.lastName = rest.join(' ').slice(0, 80) || null;
  }

  const previousAvatar = user.avatarUrl;
  if (Object.keys(patch).length) await user.update(patch);
  invalidateUser(user.id);
  if (patch.avatarUrl !== undefined && previousAvatar && previousAvatar !== patch.avatarUrl) await uploads.removeByUrl(previousAvatar);
  return auth.publicUser(user);
}

async function completeOnboarding(user) {
  if (!user.onboardingCompletedAt) {
    await user.update({ onboardingCompletedAt: new Date() });
    invalidateUser(user.id);
  }
  return { onboarding: await auth.onboardingState(user) };
}

// ── Account home (M-14a) ────────────────────────────────────
async function stats(userId) {
  const [communities, upcomingTickets, attended] = await Promise.all([
    // The community module owns this model; before it is installed the counter is simply 0.
    models.CommunityMember ? models.CommunityMember.count({ where: { userId } }) : 0,
    Ticket.count({ where: { holderUserId: userId, status: { [Op.in]: LIVE } }, include: [{ model: Event, as: 'event', required: true, where: { endsAt: { [Op.gt]: new Date() } } }] }),
    Ticket.findAll({ where: { holderUserId: userId, checkedInAt: { [Op.ne]: null } }, attributes: ['eventId'], group: ['event_id'], raw: true }),
  ]);
  return { communities, upcomingTickets, attendedEvents: attended.length };
}

async function account(user) {
  const [counters, interestsCount, onboarding] = await Promise.all([stats(user.id), UserInterest.count({ where: { userId: user.id } }), auth.onboardingState(user)]);
  return {
    profile: auth.publicUser(user),
    stats: counters,
    interestsCount,
    attendeeListVisible: user.attendeeListVisible,
    language: user.preferredLanguage,
    onboarding,
  };
}

// ── Attendee-list visibility (M-14c) ────────────────────────
/** Events the person holds a ticket for (not hidden by the platform), soonest first. */
async function heldEvents(userId) {
  const rows = await Ticket.findAll({ where: { holderUserId: userId, status: { [Op.in]: HELD } }, attributes: ['eventId'], group: ['event_id'], raw: true });
  if (!rows.length) return [];
  return Event.findAll({ where: { id: { [Op.in]: rows.map((r) => r.eventId) }, hiddenByPlatform: false }, order: [['startsAt', 'ASC']] });
}

async function getVisibility(user, lang) {
  const events = await heldEvents(user.id);
  const current = events.length
    ? await ConsentRecord.findAll({ where: { userId: user.id, eventId: { [Op.in]: events.map((e) => e.id) }, purpose: C.CONSENT_PURPOSE.ATTENDEE_LIST, isCurrent: true } })
    : [];
  const granted = new Map(current.map((r) => [r.eventId, r.granted]));
  const now = new Date();
  return {
    attendeeListVisible: user.attendeeListVisible,
    /** «ما يراه الحضور» — exactly the fields other attendees see; never the e-mail or tickets. */
    preview: { name: user.fullName, jobTitle: user.headline, company: user.company, avatarUrl: user.avatarUrl },
    events: events.map((e) => {
      const visible = granted.get(e.id) === true;
      return { eventId: e.id, name: eventName(e, lang), startsAt: e.startsAt, endsAt: e.endsAt, timezone: e.timezone, isPast: e.endsAt < now, visible, listed: user.attendeeListVisible && visible };
    }),
  };
}

async function setVisibility(req, { attendeeListVisible, events = [] }, lang) {
  const userId = req.user.id;
  const held = new Map((await heldEvents(userId)).map((e) => [e.id, e]));
  // Ownership: an event the person has no ticket for is a 404, exactly like a foreign record.
  for (const item of events) if (!held.has(item.eventId)) throw notFound('Event');

  const user = await sequelize.transaction(async (transaction) => {
    const row = await User.findByPk(userId, { transaction, lock: transaction.LOCK.UPDATE });
    if (attendeeListVisible !== undefined && attendeeListVisible !== row.attendeeListVisible) {
      await row.update({ attendeeListVisible }, { transaction });
      transaction.afterCommit(() => bus.emit('user.visibility_changed', { userId, attendeeListVisible }));
    }
    for (const item of events) {
      const changes = await consents.recordDecisions({
        userId, eventId: item.eventId, decisions: { [C.CONSENT_PURPOSE.ATTENDEE_LIST]: item.visible }, source: 'mobile_app', ip: req.ctx.ip, transaction,
      });
      consents.announce(transaction, { event: held.get(item.eventId), userId, changes, req });
    }
    return row;
  });
  invalidateUser(userId);
  return getVisibility(user, lang);
}

// ── Notification switches (M-14d) ───────────────────────────
const getNotificationPrefs = (user) => ({ preferences: notificationPrefs.list(user) });

async function setNotificationPrefs(user, { preferences }) {
  const next = { ...(user.notificationPrefs || {}) };
  for (const { key, enabled } of preferences) {
    if (notificationPrefs.isLocked(key)) {
      if (!enabled) throw unprocessable('This notification cannot be turned off', 'PREFERENCE_LOCKED', { key });
      continue; // always on — nothing to store
    }
    next[key] = enabled;
  }
  await user.update({ notificationPrefs: next });
  invalidateUser(user.id);
  return getNotificationPrefs(user);
}

// ── Delete account (M-14f) ──────────────────────────────────
/** The four lines of «سيُحذف ما يلي» — the app owns the wording, the API owns the list. */
const WILL_DELETE = Object.freeze(['profile_and_interests', 'attendee_list_visibility', 'community_memberships', 'posts_and_comments']);

async function deletionPreview(user, lang) {
  const tickets = await Ticket.findAll({
    where: { holderUserId: user.id, status: { [Op.in]: HELD } },
    attributes: ['id', 'eventId'],
    include: [{ model: Event, as: 'event', required: true, where: { endsAt: { [Op.gt]: new Date() } } }],
  });
  const byEvent = new Map();
  for (const t of tickets) {
    const entry = byEvent.get(t.eventId) || { eventId: t.eventId, eventName: eventName(t.event, lang), startsAt: t.event.startsAt, ticketCount: 0 };
    entry.ticketCount += 1;
    byEvent.set(t.eventId, entry);
  }
  return {
    willDelete: WILL_DELETE,
    activeTickets: [...byEvent.values()].sort((a, b) => a.startsAt - b.startsAt),
    activeTicketCount: tickets.length,
  };
}

/**
 * Permanent and immediate. The row is kept (orders, tickets and audit entries still point at it) but carries no
 * personal data: the e-mail becomes a unique tombstone, so the address is free to register again as a NEW account.
 * Everything other modules hold about the person is theirs to clean up on `user.deleted`.
 */
async function deleteAccount(req) {
  const userId = req.user.id;
  if (req.user.organizationId || req.user.isPlatformAdmin) {
    throw forbidden('Staff accounts cannot be deleted from the app. Ask the organization owner to remove the account.', 'STAFF_ACCOUNT');
  }

  const { avatarUrl, sessionIds } = await sequelize.transaction(async (transaction) => {
    const user = await User.findByPk(userId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!user || user.deletedAt) throw notFound('Account');
    const now = new Date();
    const before = { avatarUrl: user.avatarUrl, email: user.email };

    const sessions = await RefreshToken.findAll({ where: { userId, revokedAt: null }, attributes: ['familyId'], transaction });
    await RefreshToken.update({ revokedAt: now, revokedReason: 'account_deleted' }, { where: { userId, revokedAt: null }, transaction });
    await UserInterest.destroy({ where: { userId }, transaction });
    await PushToken.destroy({ where: { userId }, transaction });
    await UserIdentity.destroy({ where: { userId }, transaction });
    await OneTimeToken.destroy({ where: { userId }, transaction });
    await OtpCode.destroy({ where: { email: before.email }, transaction });

    await user.update(
      {
        email: `deleted-${uuid()}@deleted.invalid`,
        fullName: 'Deleted user',
        firstName: null,
        lastName: null,
        phone: null,
        headline: null,
        company: null,
        bio: null,
        avatarUrl: null,
        passwordHash: null,
        attendeeListVisible: false,
        notificationPrefs: {},
        status: C.USER_STATUS.DISABLED,
        disabledAt: now,
        deletionRequestedAt: user.deletionRequestedAt || now,
        deletedAt: now,
      },
      { transaction },
    );
    // No name or e-mail in the entry: the audit trail is immutable and must not keep what was just erased.
    await audit.record(req, { action: 'account.deleted', actorLabel: 'Deleted user', objectType: 'user', objectId: userId, objectLabel: 'Deleted user', transaction });
    return { avatarUrl: before.avatarUrl, sessionIds: sessions.map((s) => s.familyId) };
  });

  sessionIds.forEach(invalidateSession);
  invalidateUser(userId);
  await uploads.removeByUrl(avatarUrl);
  bus.emit('user.deleted', { userId });
  return { deleted: true };
}

module.exports = {
  HELD,
  WILL_DELETE,
  updateProfile,
  completeOnboarding,
  stats,
  account,
  heldEvents,
  getVisibility,
  setVisibility,
  getNotificationPrefs,
  setNotificationPrefs,
  deletionPreview,
  deleteAccount,
};
