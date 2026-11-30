'use strict';

/**
 * Seat booking (AG-007, UAT-05). Every mutation locks the Session row FOR UPDATE so two people racing for the
 * last seat are serialized: exactly one is confirmed, the other waitlisted (or refused when there is no waitlist).
 */
const { Op } = require('sequelize');
const { sequelize, models } = require('../../database');
const bus = require('../../shared/bus');
const access = require('../commerce/access.service');
const { AppError, notFound, forbidden, conflict } = require('../../shared/errors');
const C = require('../../shared/constants');

const { Session, SessionBooking, Room } = models;

const ACTIVE = ['confirmed', 'waitlisted'];
const BOOKABLE = [C.ACCESS.INCLUDED, C.ACCESS.BOOKING_REQUIRED, C.ACCESS.WAITLISTED];

/** 403 carrying the access reason so the app can show the upgrade path (TK-002, AG-005). */
const notEligible = (verdict) => new AppError(403, 'ACCESS_NOT_ELIGIBLE', 'Your pass does not include this session', { status: verdict.status, reason_code: verdict.reasonCode });

const hasFreeSeat = (s) => s.capacity === null || s.capacity === undefined || s.bookedCount < s.capacity;

/** Re-number the waitlist 1..n in joining order. */
async function renumberWaitlist(sessionId, transaction) {
  const waiting = await SessionBooking.findAll({ where: { sessionId, status: 'waitlisted' }, order: [['waitlistPosition', 'ASC'], ['createdAt', 'ASC']], transaction });
  for (let i = 0; i < waiting.length; i += 1) {
    if (waiting[i].waitlistPosition !== i + 1) await waiting[i].update({ waitlistPosition: i + 1 }, { transaction });
  }
}

/**
 * Move waitlisted people into free seats (first in line first). `session` must be locked by the caller.
 * Notifies after commit through the bus.
 */
async function promoteWaitlist(session, transaction) {
  const promoted = [];
  while (hasFreeSeat(session)) {
    const next = await SessionBooking.findOne({ where: { sessionId: session.id, status: 'waitlisted' }, order: [['waitlistPosition', 'ASC'], ['createdAt', 'ASC']], transaction });
    if (!next) break;
    await next.update({ status: 'confirmed', waitlistPosition: null }, { transaction });
    await session.update({ bookedCount: session.bookedCount + 1 }, { transaction });
    promoted.push(next.userId);
  }
  if (promoted.length) {
    await renumberWaitlist(session.id, transaction);
    transaction.afterCommit(() => bus.emit('session.booking_promoted', { eventId: session.eventId, session, userIds: promoted }));
  }
  return promoted;
}

async function lockPublishedSession(event, sessionId, transaction) {
  const session = await Session.findOne({ where: { id: sessionId, eventId: event.id, status: C.SESSION_STATUS.PUBLISHED }, transaction, lock: transaction.LOCK.UPDATE });
  if (!session) throw notFound('Session');
  return session;
}

async function book(event, sessionId, user) {
  const rooms = new Map((await Room.findAll({ where: { eventId: event.id } })).map((r) => [r.id, r]));
  return sequelize.transaction(async (transaction) => {
    const session = await lockPublishedSession(event, sessionId, transaction);
    const existing = await SessionBooking.findOne({ where: { sessionId, userId: user.id }, transaction });
    if (existing && ACTIVE.includes(existing.status)) return { booking: existing, created: false };

    if (session.bookingRule === C.BOOKING_RULE.INVITE_ONLY) throw forbidden('This session is by invitation only', 'INVITE_ONLY');
    const verdict = (await access.evaluateForUser({ eventId: event.id, userId: user.id, sessions: [session], rooms })).get(session.id);
    if (!BOOKABLE.includes(verdict.status)) throw notEligible(verdict);

    let status = 'confirmed';
    let waitlistPosition = null;
    if (!hasFreeSeat(session)) {
      if (session.bookingRule === C.BOOKING_RULE.FIRST_COME) throw conflict('This session is full', 'SESSION_FULL');
      status = 'waitlisted';
      waitlistPosition = ((await SessionBooking.max('waitlistPosition', { where: { sessionId, status: 'waitlisted' }, transaction })) || 0) + 1;
    }
    const fields = { status, waitlistPosition };
    const booking = existing
      ? await existing.update(fields, { transaction })
      : await SessionBooking.create({ ...fields, eventId: event.id, sessionId, userId: user.id }, { transaction });
    if (status === 'confirmed') await session.update({ bookedCount: session.bookedCount + 1 }, { transaction });
    return { booking, created: true };
  });
}

async function cancelBooking(event, sessionId, user) {
  return sequelize.transaction(async (transaction) => {
    const session = await Session.findOne({ where: { id: sessionId, eventId: event.id }, transaction, lock: transaction.LOCK.UPDATE });
    if (!session) throw notFound('Session');
    const booking = await SessionBooking.findOne({ where: { sessionId, userId: user.id, status: { [Op.in]: ACTIVE } }, transaction });
    if (!booking) throw notFound('Booking');
    const wasConfirmed = booking.status === 'confirmed';
    await booking.update({ status: 'cancelled', waitlistPosition: null }, { transaction });
    if (wasConfirmed) {
      await session.update({ bookedCount: Math.max(session.bookedCount - 1, 0) }, { transaction });
      await promoteWaitlist(session, transaction);
    } else {
      await renumberWaitlist(sessionId, transaction);
    }
    return booking;
  });
}

module.exports = { notEligible, BOOKABLE, book, cancelBooking, promoteWaitlist };
