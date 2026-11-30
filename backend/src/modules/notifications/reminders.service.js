'use strict';

/**
 * Session reminders (M-16a «تبدأ جلستك بعد 15 دقيقة», M-14d «قبل كل جلسة في أجندتك بـ 15 دقيقة»).
 * A job looks for published sessions that start within the next 15 minutes and creates ONE `session_reminder`
 * per person and session start — for everyone who saved the session or holds a confirmed seat in it.
 * Idempotent across job runs and API instances: the unique `dedupeKey` (session, user, start time) rejects repeats;
 * a session that is rescheduled gets a fresh reminder for its new time.
 */
const { Op } = require('sequelize');
const { models } = require('../../database');
const C = require('../../shared/constants');
const { pick } = require('../../shared/i18n');
const inbox = require('./inbox.service');

const LEAD_MINUTES = 15;
const VISIBLE_STATUSES = [C.EVENT_STATUS.PUBLISHED, C.EVENT_STATUS.OPEN, C.EVENT_STATUS.CLOSED];

function minutesPhrase(n, lang) {
  if (lang !== 'ar') return n === 1 ? '1 minute' : `${n} minutes`;
  if (n === 1) return 'دقيقة';
  if (n === 2) return 'دقيقتين';
  return n <= 10 ? `${n} دقائق` : `${n} دقيقة`;
}

async function sendSessionReminders(now = new Date(), { leadMinutes = LEAD_MINUTES } = {}) {
  const sessions = await models.Session.findAll({
    where: { status: C.SESSION_STATUS.PUBLISHED, startsAt: { [Op.gt]: now, [Op.lte]: new Date(now.getTime() + leadMinutes * 60000) } },
    order: [['startsAt', 'ASC']],
    limit: 500,
  });
  if (!sessions.length) return 0;
  const [events, rooms] = await Promise.all([
    models.Event.findAll({ where: { id: { [Op.in]: [...new Set(sessions.map((s) => s.eventId))] }, hiddenByPlatform: false, status: { [Op.in]: VISIBLE_STATUSES } } }),
    models.Room.findAll({ where: { id: { [Op.in]: sessions.map((s) => s.roomId).filter(Boolean) } } }),
  ]);
  const eventBy = new Map(events.map((e) => [e.id, e]));
  const roomBy = new Map(rooms.map((r) => [r.id, r]));

  let created = 0;
  for (const session of sessions) {
    const event = eventBy.get(session.eventId);
    if (!event) continue;
    const [saved, booked] = await Promise.all([
      models.SavedSession.findAll({ where: { eventId: event.id, sessionId: session.id }, attributes: ['userId'] }),
      models.SessionBooking.findAll({ where: { eventId: event.id, sessionId: session.id, status: 'confirmed' }, attributes: ['userId'] }),
    ]);
    const userIds = [...saved, ...booked].map((r) => r.userId);
    if (!userIds.length) continue;
    // Normally 15; less only when the job was not running at the 15-minute mark.
    const left = Math.max(1, Math.ceil((session.startsAt.getTime() - now.getTime()) / 60000));
    const room = roomBy.get(session.roomId);
    const line = (lang) => {
      const name = pick(session.title, lang, event.defaultLanguage).text || '';
      const roomName = room ? pick(room.name, lang, event.defaultLanguage).text : '';
      return [lang === 'ar' ? `«${name}»` : `"${name}"`, roomName].filter(Boolean).join(' · ');
    };
    created += await inbox.notifyMany(userIds, (userId) => ({
      eventId: event.id,
      type: C.NOTIFICATION_TYPE.SESSION_REMINDER,
      title: { ar: `تبدأ جلستك بعد ${minutesPhrase(left, 'ar')}`, en: `Your session starts in ${minutesPhrase(left, 'en')}` },
      body: { ar: line('ar'), en: line('en') },
      action: { type: 'open_session', targetId: session.id },
      dedupeKey: `session_reminder:${session.id}:${userId}:${session.startsAt.getTime()}`,
    }));
  }
  return created;
}

module.exports = { sendSessionReminders, LEAD_MINUTES };
