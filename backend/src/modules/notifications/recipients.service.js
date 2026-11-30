'use strict';

/**
 * Audience resolution for NT-02 "Preview recipients" and for the actual fan-out (OP-002).
 *
 * Audience = holders of active tickets of the event, optionally narrowed by pass type / consent segment.
 * Promotional (manual, non-operational) messages additionally require CURRENT marketing consent for every
 * channel; operational and system messages go to ticket holders regardless (SRS OP-002, §7.4).
 */
const { Op } = require('sequelize');
const { models } = require('../../database');
const access = require('../commerce/access.service');

const SEGMENT_PURPOSE = { marketing_consent: 'marketing', networking_consent: 'networking' };

/** Which consent purposes must be granted before this message may reach a user. */
function requiredPurposes(audience, kind) {
  const purposes = new Set();
  if (kind !== 'system' && !(audience && audience.operational)) purposes.add('marketing');
  if (audience && audience.segment && SEGMENT_PURPOSE[audience.segment]) purposes.add(SEGMENT_PURPOSE[audience.segment]);
  return [...purposes];
}

async function audienceTickets(event, audience) {
  if (audience && Array.isArray(audience.userIds)) {
    return audience.userIds.map((userId) => ({ holderUserId: userId }));
  }
  const where = { eventId: event.id, holderUserId: { [Op.ne]: null }, status: { [Op.in]: access.ACTIVE_TICKET_STATUSES } };
  if (audience && audience.passTypeIds && audience.passTypeIds.length) where.passTypeId = { [Op.in]: audience.passTypeIds };
  return models.Ticket.findAll({ where, attributes: ['holderUserId'] });
}

async function consentedUserIds(event, userIds, purposes) {
  if (!purposes.length || !userIds.length) return new Set(userIds);
  const rows = await models.ConsentRecord.findAll({
    where: { eventId: event.id, userId: { [Op.in]: userIds }, purpose: { [Op.in]: purposes }, isCurrent: true, granted: true },
    attributes: ['userId', 'purpose'],
  });
  const grants = new Map();
  for (const r of rows) grants.set(r.userId, (grants.get(r.userId) || new Set()).add(r.purpose));
  return new Set(userIds.filter((id) => purposes.every((p) => grants.has(id) && grants.get(id).has(p))));
}

/**
 * @returns {{ matching, uniqueUsers, duplicatesRemoved, withoutConsent, willReceive, byChannel,
 *             users: Array<{id,email,fullName,preferredLanguage,consented,hasPushToken}> }}
 */
async function resolve(event, { audience, channels, kind = 'manual' }) {
  const tickets = await audienceTickets(event, audience);
  const userIds = [...new Set(tickets.map((t) => t.holderUserId))];
  const [users, consented, tokens] = await Promise.all([
    models.User.findAll({ where: { id: { [Op.in]: userIds }, status: 'active' }, attributes: ['id', 'email', 'fullName', 'preferredLanguage', 'notificationPrefs'] }),
    consentedUserIds(event, userIds, requiredPurposes(audience, kind)),
    models.PushToken.findAll({ where: { userId: { [Op.in]: userIds }, revokedAt: null }, attributes: ['userId'] }),
  ]);
  const withToken = new Set(tokens.map((t) => t.userId));
  const rows = users.map((u) => ({ id: u.id, email: u.email, fullName: u.fullName, preferredLanguage: u.preferredLanguage, notificationPrefs: u.notificationPrefs, consented: consented.has(u.id), hasPushToken: withToken.has(u.id) }));
  const eligible = rows.filter((u) => u.consented);

  const byChannel = {};
  for (const channel of channels) {
    const reachable = channel === 'push' ? eligible.filter((u) => u.hasPushToken) : channel === 'email' ? eligible : [];
    byChannel[channel] = { willReceive: reachable.length, suppressed: rows.length - reachable.length };
  }
  return {
    matching: tickets.length,
    uniqueUsers: userIds.length,
    duplicatesRemoved: tickets.length - userIds.length,
    withoutConsent: rows.length - eligible.length,
    willReceive: eligible.length,
    byChannel,
    users: rows,
  };
}

const summary = ({ users, ...rest }) => rest;

module.exports = { resolve, summary, requiredPurposes };
