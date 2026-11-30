'use strict';

/** Blocks (NW-006, UAT-10): bidirectional, enforced by people.service in discovery, matching and meetings. */
const { Op } = require('sequelize');
const { models, sequelize } = require('../../database');
const C = require('../../shared/constants');
const bus = require('../../shared/bus');
const { notFound, unprocessable } = require('../../shared/errors');

async function block(userId, { userId: targetId, eventId, reason }) {
  if (targetId === userId) throw unprocessable('You cannot block yourself', 'SELF_BLOCK');
  const target = await models.User.findByPk(targetId);
  if (!target) throw notFound('User');
  const cancelled = await sequelize.transaction(async (transaction) => {
    await models.BlockRelation.findOrCreate({ where: { blockerId: userId, blockedId: targetId }, defaults: { eventId: eventId || null, reason: reason || null }, transaction });
    // Pending requests between the pair die with the block; accepted meetings are left for the participants to cancel.
    const pending = await models.Meeting.findAll({
      where: {
        status: C.MEETING_STATUS.REQUESTED,
        [Op.or]: [{ requesterId: userId, recipientId: targetId }, { requesterId: targetId, recipientId: userId }],
      },
      transaction,
    });
    for (const m of pending) await m.update({ status: C.MEETING_STATUS.CANCELLED, cancelledBy: userId }, { transaction });
    return pending;
  });
  bus.emit('block.changed', { userId, otherUserId: targetId, blocked: true });
  for (const m of cancelled) {
    const event = await models.Event.findByPk(m.eventId);
    bus.emit('meeting.updated', { event, meeting: m.get({ plain: true }), status: m.status, actorId: userId });
  }
  return { userId: targetId, blocked: true };
}

async function unblock(userId, targetId) {
  const removed = await models.BlockRelation.destroy({ where: { blockerId: userId, blockedId: targetId } });
  if (!removed) throw notFound('Block');
  bus.emit('block.changed', { userId, otherUserId: targetId, blocked: false });
}

async function list(userId) {
  const rows = await models.BlockRelation.findAll({ where: { blockerId: userId }, order: [['createdAt', 'DESC']] });
  const users = await models.User.findAll({ where: { id: { [Op.in]: rows.map((r) => r.blockedId) } }, attributes: ['id', 'fullName'] });
  const name = new Map(users.map((u) => [u.id, u.fullName]));
  return rows.map((r) => ({ userId: r.blockedId, displayName: name.get(r.blockedId) || null, reason: r.reason, blockedAt: r.createdAt }));
}

module.exports = { block, unblock, list };
