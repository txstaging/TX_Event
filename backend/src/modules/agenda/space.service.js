'use strict';

/**
 * Event space overview (mobile M-11a «مساحة الفعالية»): everything the first screen after booking shows, in one call.
 *
 *   «تذكرتك: أعمال» · «اليوم 1 من 3» · «الآن» · «التالي في أجندتك» · six tiles with counters · ticket shortcut · event group
 *
 * Documented cross-module contracts used here:
 *   networking/attendees.service.countVisible   the same number the attendee list (M-11g) shows
 *   community tables (Community / CommunityMember / CommunityMessage) are read through `models` at call time,
 *   so the overview keeps working (groupId: null, groupUnread: 0) while that module is absent.
 */
const { Op } = require('sequelize');
const { models } = require('../../database');
const C = require('../../shared/constants');
const { pick } = require('../../shared/i18n');
const logger = require('../../shared/logger');
const { isVolunteer, ACCESS_TICKET_STATUSES } = require('../../shared/middleware/eventAccess');
const attendees = require('../networking/attendees.service');
const { localDate, eventDays } = require('./schedule');
const agenda = require('./attendee.service');

const { Session, Speaker, Venue, Room, Ticket, PassType } = models;

/**
 * «اليوم 1 من 3» in the event timezone.
 * before the event: { index: 0, phase: 'before' } · during: 1-based day · after: { index: total, phase: 'after' }
 */
function dayInfo(event, now = new Date()) {
  const days = eventDays(event);
  const total = days.length;
  if (now < new Date(event.startsAt)) return { index: 0, total, phase: 'before' };
  if (now >= new Date(event.endsAt)) return { index: total, total, phase: 'after' };
  const at = days.indexOf(localDate(now, event.timezone));
  return { index: at < 0 ? total : at + 1, total, phase: 'live' };
}

/** The caller's own entry ticket for this event (checked-in first, then the oldest). Never anybody else's. */
async function myTicket(event, user, lang) {
  const tickets = await Ticket.findAll({
    where: { eventId: event.id, holderUserId: user.id, status: { [Op.in]: ACCESS_TICKET_STATUSES } },
    include: [{ model: PassType, as: 'passType' }],
    order: [['createdAt', 'ASC']],
  });
  const ticket = tickets.find((t) => t.status === C.TICKET_STATUS.CHECKED_IN) || tickets[0];
  if (!ticket) return null;
  const pass = ticket.passType;
  return { ticketId: ticket.id, passName: pass ? pick(pass.name, lang, event.defaultLanguage).text : null, gate: (pass && pass.gate) ?? null };
}

/** Event group id + messages the caller has not read yet («142 رسالة جديدة»). */
async function groupInfo(event, user) {
  const none = { groupId: null, groupUnread: 0 };
  const { Community, CommunityMember, CommunityMessage } = models;
  if (!Community) return none;
  try {
    const community = await Community.findOne({ where: { kind: 'event', eventId: event.id }, attributes: ['id'] });
    if (!community) return none;
    if (!CommunityMember || !CommunityMessage) return { groupId: community.id, groupUnread: 0 };
    const member = await CommunityMember.findOne({ where: { communityId: community.id, userId: user.id } });
    if (!member) return { groupId: community.id, groupUnread: 0 };
    const where = { communityId: community.id };
    if (CommunityMessage.rawAttributes.userId) where.userId = { [Op.ne]: user.id };
    if (CommunityMessage.rawAttributes.status) where.status = 'visible';
    if (member.lastReadAt) where.createdAt = { [Op.gt]: member.lastReadAt };
    return { groupId: community.id, groupUnread: await CommunityMessage.count({ where }) };
  } catch (err) {
    // the community module is owned elsewhere — its absence or a schema mismatch must not lock the event space
    logger.warn({ err, eventId: event.id }, 'event space: community lookup failed');
    return none;
  }
}

async function overview(event, user, lang) {
  const now = new Date();
  const published = { eventId: event.id, status: C.SESSION_STATUS.PUBLISHED };
  const [ticket, volunteer, timeline, venues, group, speakerCount, sessionCount, attendeeCount] = await Promise.all([
    myTicket(event, user, lang),
    isVolunteer(user.id, event.id),
    agenda.nowAndNext(event, user, now),
    Venue.findAll({ where: { eventId: event.id, status: C.CONTENT_STATUS.PUBLISHED }, order: [['sortOrder', 'ASC'], ['createdAt', 'ASC']], attributes: ['id', 'name'] }),
    groupInfo(event, user),
    Speaker.count({ where: { eventId: event.id, status: C.CONTENT_STATUS.PUBLISHED } }),
    Session.count({ where: published }),
    attendees.countVisible(event.id),
  ]);
  const [myAgendaSessions, rooms] = await Promise.all([
    timeline.mine.size ? Session.count({ where: { ...published, id: { [Op.in]: [...timeline.mine] } } }) : 0,
    venues.length ? Room.count({ where: { eventId: event.id, venueId: { [Op.in]: venues.map((v) => v.id) } } }) : 0,
  ]);
  const card = (s) => (s ? agenda.briefCard(event, lang, timeline.ref, s, timeline.mine.has(s.id)) : null);

  return {
    event: {
      id: event.id,
      name: pick(event.name, lang, event.defaultLanguage).text,
      venueName: venues.length ? pick(venues[0].name, lang, event.defaultLanguage).text : event.venueSummary || null,
      city: event.city,
      coverImageUrl: event.coverImageUrl || null,
      startsAt: event.startsAt,
      endsAt: event.endsAt,
      timezone: event.timezone,
    },
    myTicket: ticket,
    isVolunteer: volunteer,
    day: dayInfo(event, now),
    /** Day chips of the agenda («الخميس 12 · الجمعة 13»): 1-based `index` and the local calendar `date` of each event day. */
    days: eventDays(event).map((date, i) => ({ index: i + 1, date })),
    now: card(timeline.now),
    nextInMyAgenda: card(timeline.next),
    tiles: { speakers: speakerCount, myAgendaSessions, sessions: sessionCount, groupUnread: group.groupUnread, attendees: attendeeCount, rooms },
    ticketShortcut: ticket ? { ticketId: ticket.ticketId, gate: ticket.gate } : null,
    groupId: group.groupId,
  };
}

module.exports = { overview, dayInfo };
