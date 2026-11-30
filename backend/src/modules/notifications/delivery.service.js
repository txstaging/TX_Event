'use strict';

/**
 * Sending pipeline (OP-003): fan-out -> per-recipient NotificationDelivery rows (duplicate-suppressed by
 * `dedupeKey`) -> channel workers that claim work with FOR UPDATE SKIP LOCKED, retry with backoff (max 3
 * attempts) and finally mark the message sent. Safe to run from several API instances.
 */
const { Op } = require('sequelize');
const { sequelize, models } = require('../../database');
const C = require('../../shared/constants');
const { pick } = require('../../shared/i18n');
const analytics = require('../../shared/services/analytics');
const mailer = require('../../shared/services/mailer');
const logger = require('../../shared/logger');
const recipients = require('./recipients.service');
const inbox = require('./inbox.service');

const MAX_ATTEMPTS = 3;
/** Per-channel batch size per worker pass: protects providers and keeps one big campaign from starving the rest. */
const RATE_LIMITS = { push: 500, email: 100, sms: 50 };
const BACKOFF_SECONDS = [30, 120];
/** A claimed row that is never finished (crashed worker) becomes claimable again after this lease. */
const LEASE_SECONDS = 300;

const dedupeKey = (messageId, userId, channel) => `${messageId}:${userId}:${channel}`;

/**
 * The switch of screen M-14d a message obeys in the app (push = the in-app inbox): organizer broadcasts and
 * agenda/event changes follow «تغييرات من المنظّم». Receipts, meeting updates and urgent safety news have no switch.
 */
function preferenceKey(message) {
  if (message.kind !== 'system') return inbox.PREF_KEY[C.NOTIFICATION_TYPE.ANNOUNCEMENT];
  return ['agenda_change', 'event_update'].includes(message.trigger) ? inbox.PREF_KEY[C.NOTIFICATION_TYPE.ORGANIZER_CHANGE] : null;
}

function initialState(user, channel, prefKey = null) {
  if (!user.consented) return { status: C.DELIVERY_STATUS.SUPPRESSED, suppressedReason: 'consent' };
  if (channel === 'push' && prefKey && !inbox.isEnabled(user, prefKey)) return { status: C.DELIVERY_STATUS.SUPPRESSED, suppressedReason: 'preference' };
  if (channel === 'push' && !user.hasPushToken) return { status: C.DELIVERY_STATUS.SUPPRESSED, suppressedReason: 'no_token' };
  if (channel === 'sms') return { status: C.DELIVERY_STATUS.SUPPRESSED, suppressedReason: 'no_provider' };
  return { status: C.DELIVERY_STATUS.QUEUED };
}

/** Create the delivery rows of a message. Running it twice creates nothing new (unique dedupeKey). */
async function fanOut(event, message, transaction) {
  const resolved = await recipients.resolve(event, { audience: message.audience, channels: message.channels, kind: message.kind });
  const rows = [];
  const prefKey = preferenceKey(message);
  for (const user of resolved.users) {
    for (const channel of message.channels) {
      rows.push({ messageId: message.id, eventId: event.id, userId: user.id, channel, dedupeKey: dedupeKey(message.id, user.id, channel), ...initialState(user, channel, prefKey) });
    }
  }
  await models.NotificationDelivery.bulkCreate(rows, { ignoreDuplicates: true, transaction });
  const queued = rows.filter((r) => r.status === C.DELIVERY_STATUS.QUEUED).length;
  await message.update({ recipientCount: queued, suppressedCount: rows.length - queued }, { transaction });
  return { queued, suppressed: rows.length - queued };
}

/**
 * Atomically move a message from `from` statuses to `sending` and fan it out. Returns null when another worker
 * (or a cancel) got there first.
 */
async function startSending(event, messageId, from = [C.MESSAGE_STATUS.DRAFT, C.MESSAGE_STATUS.SCHEDULED]) {
  return sequelize.transaction(async (t) => {
    const message = await models.NotificationMessage.findOne({ where: { id: messageId, eventId: event.id, status: { [Op.in]: from } }, lock: t.LOCK.UPDATE, skipLocked: true, transaction: t });
    if (!message) return null;
    await message.update({ status: C.MESSAGE_STATUS.SENDING, sentAt: null }, { transaction: t });
    await fanOut(event, message, t);
    return message;
  });
}

/** Claim up to `limit` due queued deliveries of a channel in one atomic statement. */
async function claim({ channel, limit, now, messageId }) {
  const [rows] = await sequelize.query(
    `UPDATE notification_deliveries SET attempts = attempts + 1, next_attempt_at = :lease, updated_at = now()
     WHERE id IN (
       SELECT id FROM notification_deliveries
       WHERE status = 'queued' AND channel = :channel AND (next_attempt_at IS NULL OR next_attempt_at <= :now)
         ${messageId ? 'AND message_id = :messageId' : ''}
       ORDER BY created_at LIMIT :limit FOR UPDATE SKIP LOCKED)
     RETURNING id`,
    { replacements: { channel, limit, now, messageId: messageId || null, lease: new Date(now.getTime() + LEASE_SECONDS * 1000) } },
  );
  return rows.map((r) => r.id);
}

function render(message, user, event) {
  const lang = user.preferredLanguage || event.defaultLanguage;
  return { subject: pick(message.title, lang, event.defaultLanguage).text || '', text: pick(message.body, lang, event.defaultLanguage).text || '' };
}

/** Provider call. Push is delivered into the in-app inbox (the mobile push gateway reads queued->delivered rows). */
async function transmit(channel, delivery, message, user, event) {
  if (channel === 'email') {
    const { subject, text } = render(message, user, event);
    const result = await mailer.send({ to: user.email, subject, text });
    return { providerRef: (result && result.id) || 'mail' };
  }
  return { providerRef: 'inapp' };
}

async function settle(delivery, message, user, event, now) {
  if (message.status === C.MESSAGE_STATUS.CANCELLED) {
    return delivery.update({ status: C.DELIVERY_STATUS.SUPPRESSED, suppressedReason: 'cancelled', nextAttemptAt: null });
  }
  try {
    const { providerRef } = await transmit(delivery.channel, delivery, message, user, event);
    await delivery.update({ status: C.DELIVERY_STATUS.DELIVERED, deliveredAt: now, providerRef, lastError: null, nextAttemptAt: null });
  } catch (err) {
    const exhausted = delivery.attempts >= MAX_ATTEMPTS;
    const wait = BACKOFF_SECONDS[Math.min(delivery.attempts - 1, BACKOFF_SECONDS.length - 1)];
    await delivery.update({
      status: exhausted ? C.DELIVERY_STATUS.FAILED : C.DELIVERY_STATUS.QUEUED,
      lastError: String(err.message || err).slice(0, 300),
      nextAttemptAt: exhausted ? null : new Date(now.getTime() + wait * 1000),
    });
    logger.warn({ deliveryId: delivery.id, attempts: delivery.attempts }, 'notification delivery attempt failed');
  }
  if (delivery.channel === 'push') analytics.track(C.ANALYTICS.PUSH_DELIVERY, { eventId: delivery.eventId, channel: 'system', metadata: { status: delivery.status } });
  return delivery;
}

/** One worker pass over every channel. */
async function processQueue({ now = new Date(), limits = RATE_LIMITS, messageId = null } = {}) {
  let processed = 0;
  const messages = new Map();
  const events = new Map();
  for (const channel of Object.keys(limits)) {
    const ids = await claim({ channel, limit: limits[channel], now, messageId });
    if (!ids.length) continue;
    const deliveries = await models.NotificationDelivery.findAll({ where: { id: { [Op.in]: ids } } });
    const users = new Map((await models.User.findAll({ where: { id: { [Op.in]: deliveries.map((d) => d.userId) } }, attributes: ['id', 'email', 'preferredLanguage'] })).map((u) => [u.id, u]));
    for (const d of deliveries) {
      if (!messages.has(d.messageId)) messages.set(d.messageId, await models.NotificationMessage.findByPk(d.messageId));
      if (!events.has(d.eventId)) events.set(d.eventId, await models.Event.findByPk(d.eventId));
      await settle(d, messages.get(d.messageId), users.get(d.userId) || {}, events.get(d.eventId), now);
      processed += 1;
    }
  }
  await finalize(messageId);
  return processed;
}

/** `sending` messages with nothing left in the queue become `sent` (or `failed` when nothing got through). */
async function finalize(messageId = null) {
  const open = await models.NotificationMessage.findAll({ where: { status: C.MESSAGE_STATUS.SENDING, ...(messageId ? { id: messageId } : {}) } });
  for (const message of open) {
    if (await models.NotificationDelivery.count({ where: { messageId: message.id, status: C.DELIVERY_STATUS.QUEUED } })) continue;
    const counts = await models.NotificationDelivery.count({ where: { messageId: message.id }, group: ['status'] });
    const by = Object.fromEntries(counts.map((c) => [c.status, Number(c.count)]));
    const failedOnly = !by.delivered && by.failed;
    await message.update({ status: failedOnly ? C.MESSAGE_STATUS.FAILED : C.MESSAGE_STATUS.SENT, sentAt: new Date(), recipientCount: (by.delivered || 0) + (by.failed || 0), suppressedCount: by.suppressed || 0 });
  }
}

/** Scheduled messages whose time has come (job entry point). */
async function dispatchDue(now = new Date()) {
  const due = await models.NotificationMessage.findAll({ where: { status: C.MESSAGE_STATUS.SCHEDULED, scheduledAt: { [Op.lte]: now } }, attributes: ['id', 'eventId'], limit: 50 });
  for (const { id, eventId } of due) {
    const event = await models.Event.findByPk(eventId);
    if (event) await startSending(event, id, [C.MESSAGE_STATUS.SCHEDULED]);
  }
  return processQueue({ now });
}

module.exports = { fanOut, startSending, processQueue, finalize, dispatchDue, MAX_ATTEMPTS, RATE_LIMITS, dedupeKey };
