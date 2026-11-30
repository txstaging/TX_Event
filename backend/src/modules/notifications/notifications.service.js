'use strict';

/** Organizer messages (NT-01 list, NT-02 compose/validate, NT-03 delivery status) and the attendee inbox. */
const { Op, fn, col: sqlCol } = require('sequelize');
const { models } = require('../../database');
const C = require('../../shared/constants');
const { paginate } = require('../../shared/http');
const { notFound, conflict, unprocessable } = require('../../shared/errors');
const audit = require('../../shared/services/audit');
const recipients = require('./recipients.service');
const delivery = require('./delivery.service');
const inboxService = require('./inbox.service');

const LANGUAGE_NAME = { en: 'English', ar: 'Arabic' };

/** Languages the event is configured for: the title and body must exist in each (OP-001). */
const requiredLanguages = (event) => [...new Set([event.defaultLanguage, event.fallbackLanguage])];

/** NT-02 validation panel: "1 error · Arabic title missing". */
function validateCompose(event, message) {
  const errors = [];
  for (const lang of requiredLanguages(event)) {
    for (const field of ['title', 'body']) {
      const value = message[field] && message[field][lang];
      if (!value || !String(value).trim()) errors.push({ field: `${field}.${lang}`, code: 'REQUIRED', message: `${LANGUAGE_NAME[lang]} ${field} missing` });
    }
  }
  if (!message.channels || !message.channels.length) errors.push({ field: 'channels', code: 'REQUIRED', message: 'Choose at least one channel' });
  return { valid: errors.length === 0, errorCount: errors.length, summary: errors.length ? `${errors.length} error${errors.length > 1 ? 's' : ''} · ${errors.map((e) => e.message).join(', ')}` : null, errors };
}

function assertValid(event, message) {
  const result = validateCompose(event, message);
  if (!result.valid) throw unprocessable(result.summary, 'VALIDATION_FAILED', result.errors);
}

async function assertAudience(event, audience) {
  const ids = (audience && audience.passTypeIds) || [];
  if (ids.length && (await models.PassType.count({ where: { id: { [Op.in]: ids }, eventId: event.id } })) !== new Set(ids).size) {
    throw unprocessable('Unknown pass type in the audience', 'INVALID_AUDIENCE', [{ field: 'audience.passTypeIds', message: 'Pass type not found in this event' }]);
  }
}

/** Never persist client-supplied `userIds` (reserved for system messages). */
const cleanAudience = ({ userIds, ...rest }) => rest;

async function load(event, id) {
  const message = await models.NotificationMessage.findOne({ where: { id, eventId: event.id } });
  if (!message) throw notFound('Message');
  return message;
}

async function statsFor(messageIds) {
  const rows = messageIds.length
    ? await models.NotificationDelivery.findAll({ where: { messageId: { [Op.in]: messageIds } }, attributes: ['messageId', 'channel', 'status', [fn('COUNT', sqlCol('id')), 'count']], group: ['message_id', 'channel', 'status'], raw: true })
    : [];
  const out = new Map();
  for (const r of rows) {
    const s = out.get(r.messageId) || { total: { delivered: 0, queued: 0, failed: 0, suppressed: 0 }, channels: {} };
    s.total[r.status] += Number(r.count);
    s.channels[r.channel] = s.channels[r.channel] || { delivered: 0, queued: 0, failed: 0, suppressed: 0 };
    s.channels[r.channel][r.status] += Number(r.count);
    out.set(r.messageId, s);
  }
  return out;
}

/** Delivered % is measured against deliveries that were actually attempted (suppressed ones are reported apart). */
const deliveredPct = (t) => {
  const attempted = t.delivered + t.queued + t.failed;
  return attempted ? Math.round((t.delivered / attempted) * 1000) / 10 : null;
};

function serialize(m, stats) {
  const s = stats || { total: { delivered: 0, queued: 0, failed: 0, suppressed: 0 }, channels: {} };
  return {
    id: m.id,
    kind: m.kind,
    trigger: m.trigger,
    title: m.title,
    body: m.body,
    channels: m.channels,
    audience: m.audience,
    deepLink: m.deepLink,
    status: m.status,
    scheduledAt: m.scheduledAt,
    sentAt: m.sentAt,
    cancelledAt: m.cancelledAt,
    recipientCount: m.recipientCount,
    suppressedCount: m.suppressedCount,
    deliveredPct: deliveredPct(s.total),
    stats: s.total,
    createdAt: m.createdAt,
  };
}

async function list(event, query) {
  const where = { eventId: event.id };
  if (query.status) where.status = { [Op.in]: String(query.status).split(',') };
  if (query.channel) where.channels = { [Op.contains]: [query.channel] };
  if (query.from || query.to) where.createdAt = { ...(query.from && { [Op.gte]: query.from }), ...(query.to && { [Op.lte]: query.to }) };
  const { rows, meta } = await paginate(models.NotificationMessage, query, { where, order: [['createdAt', 'DESC']] });
  const stats = await statsFor(rows.map((r) => r.id));
  return { rows: rows.map((r) => serialize(r, stats.get(r.id))), meta };
}

async function detail(event, id) {
  const m = await load(event, id);
  const stats = (await statsFor([m.id])).get(m.id);
  const reasons = await models.NotificationDelivery.findAll({ where: { messageId: m.id, status: C.DELIVERY_STATUS.SUPPRESSED }, attributes: ['suppressedReason', [fn('COUNT', sqlCol('id')), 'count']], group: ['suppressed_reason'], raw: true });
  return {
    ...serialize(m, stats),
    perChannel: Object.fromEntries(m.channels.map((c) => [c, (stats && stats.channels[c]) || { delivered: 0, queued: 0, failed: 0, suppressed: 0 }])),
    suppressedReasons: Object.fromEntries(reasons.map((r) => [r.suppressedReason, Number(r.count)])),
    validation: validateCompose(event, m),
  };
}

async function deliveries(event, id, query) {
  await load(event, id);
  const where = { messageId: id, eventId: event.id };
  if (query.channel) where.channel = query.channel;
  if (query.status) where.status = query.status;
  const { rows, meta } = await paginate(models.NotificationDelivery, query, { where, order: [['createdAt', 'ASC']] });
  const users = new Map((await models.User.findAll({ where: { id: { [Op.in]: rows.map((r) => r.userId) } }, attributes: ['id', 'fullName'] })).map((u) => [u.id, u.fullName]));
  return {
    meta,
    rows: rows.map((d) => ({ id: d.id, userId: d.userId, recipient: users.get(d.userId) || null, channel: d.channel, status: d.status, attempts: d.attempts, suppressedReason: d.suppressedReason, lastError: d.lastError, nextAttemptAt: d.nextAttemptAt, deliveredAt: d.deliveredAt })),
  };
}

async function previewRecipients(event, { audience, channels }) {
  await assertAudience(event, audience);
  const resolved = await recipients.resolve(event, { audience: cleanAudience(audience), channels, kind: 'manual' });
  return recipients.summary(resolved);
}

async function create(req, event, body) {
  await assertAudience(event, body.audience);
  const message = await models.NotificationMessage.create({
    eventId: event.id, kind: 'manual', title: body.title, body: body.body, channels: body.channels, audience: cleanAudience(body.audience),
    deepLink: body.deepLink || null, scheduledAt: body.scheduledAt || null, status: C.MESSAGE_STATUS.DRAFT, createdBy: req.user.id,
  });
  return { ...serialize(message), validation: validateCompose(event, message) };
}

async function update(req, event, id, patch) {
  const message = await load(event, id);
  if (message.status !== C.MESSAGE_STATUS.DRAFT) throw conflict('Only drafts can be edited', 'MESSAGE_LOCKED');
  if (patch.audience) await assertAudience(event, patch.audience);
  await message.update({ ...patch, ...(patch.audience && { audience: cleanAudience(patch.audience) }) });
  return { ...serialize(message), validation: validateCompose(event, message) };
}

async function schedule(req, event, id, scheduledAt) {
  const message = await load(event, id);
  if (![C.MESSAGE_STATUS.DRAFT, C.MESSAGE_STATUS.SCHEDULED].includes(message.status)) throw conflict(`A ${message.status} message cannot be scheduled`, 'INVALID_STATE');
  if (scheduledAt <= new Date()) throw unprocessable('Schedule a time in the future', 'VALIDATION_FAILED', [{ field: 'scheduledAt', message: 'Must be in the future' }]);
  assertValid(event, message);
  await message.update({ status: C.MESSAGE_STATUS.SCHEDULED, scheduledAt });
  await audit.record(req, { action: 'notification.scheduled', objectType: 'notification', objectId: id, after: { scheduledAt, channels: message.channels, audience: message.audience } });
  return serialize(message);
}

async function sendNow(req, event, id) {
  const message = await load(event, id);
  if (![C.MESSAGE_STATUS.DRAFT, C.MESSAGE_STATUS.SCHEDULED].includes(message.status)) throw conflict(`A ${message.status} message cannot be sent`, 'INVALID_STATE');
  assertValid(event, message);
  const started = await delivery.startSending(event, id);
  if (!started) throw conflict('This message is already being sent', 'INVALID_STATE');
  await audit.record(req, { action: 'notification.sent', objectType: 'notification', objectId: id, after: { channels: message.channels, audience: message.audience } });
  await delivery.processQueue({ messageId: id });
  return detail(event, id);
}

async function cancel(req, event, id) {
  const message = await load(event, id);
  if (![C.MESSAGE_STATUS.DRAFT, C.MESSAGE_STATUS.SCHEDULED].includes(message.status)) throw conflict('Only unsent messages can be cancelled', 'INVALID_STATE');
  await message.update({ status: C.MESSAGE_STATUS.CANCELLED, cancelledAt: new Date() });
  await audit.record(req, { action: 'notification.cancelled', objectType: 'notification', objectId: id });
  return serialize(message);
}

// ── Attendee inbox (M-16a/b) — see inbox.service.js: broadcast deliveries + per-user notifications in one list ──
const inbox = (user, query, lang) => inboxService.inbox(user, query, lang);
const markRead = (user, id) => inboxService.markRead(user, id);

module.exports = { validateCompose, requiredLanguages, list, detail, deliveries, previewRecipients, create, update, schedule, sendNow, cancel, inbox, markRead };
