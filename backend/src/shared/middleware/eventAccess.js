'use strict';

/**
 * Event space access (mobile section 06 «مساحة الفعالية», M-11a…k).
 *
 * The space of an event opens for a person who
 *   - holds a ticket of that event with status `active` or `checked_in` (`Ticket.holderUserId`), OR
 *   - has an accepted volunteer application for it.
 * Everybody else gets `403 EVENT_SPACE_LOCKED`.
 *
 *   router.get('/events/:eventId/space', authenticate, publicEvent, requireEventAccess, handler)
 *
 * The volunteering tables belong to another module; they are looked up through `models` at call time so this
 * file keeps working while that module is absent.
 */
const { Op } = require('sequelize');
const { models } = require('../../database');
const { forbidden } = require('../errors');
const { TICKET_STATUS } = require('../constants');

const ACCESS_TICKET_STATUSES = [TICKET_STATUS.ACTIVE, TICKET_STATUS.CHECKED_IN];
const VOLUNTEER_ACCEPTED = 'accepted';

/** Does this user have an accepted volunteer application for the event? («متطوع» badge) */
async function isVolunteer(userId, eventId) {
  if (!userId || !eventId || !models.VolunteerApplication) return false;
  return (await models.VolunteerApplication.count({ where: { eventId, userId, status: VOLUNTEER_ACCEPTED } })) > 0;
}

/** Ids of the accepted volunteers of an event (optionally limited to `userIds`). */
async function volunteerIds(eventId, userIds) {
  if (!eventId || !models.VolunteerApplication) return new Set();
  const where = { eventId, status: VOLUNTEER_ACCEPTED, ...(userIds ? { userId: { [Op.in]: userIds } } : {}) };
  const rows = await models.VolunteerApplication.findAll({ where, attributes: ['userId'] });
  return new Set(rows.map((r) => r.userId));
}

/** Ids of everyone who may enter the event space: ticket holders (active / checked-in) and accepted volunteers. */
async function accessUserIds(eventId) {
  const [tickets, volunteers] = await Promise.all([
    models.Ticket.findAll({ where: { eventId, status: { [Op.in]: ACCESS_TICKET_STATUSES }, holderUserId: { [Op.ne]: null } }, attributes: ['holderUserId'], group: ['holderUserId'], raw: true }),
    volunteerIds(eventId),
  ]);
  return new Set([...tickets.map((t) => t.holderUserId), ...volunteers]);
}

/** May `userId` enter the space of `eventId`? */
async function hasEventAccess(userId, eventId) {
  if (!userId || !eventId) return false;
  const tickets = await models.Ticket.count({ where: { eventId, holderUserId: userId, status: { [Op.in]: ACCESS_TICKET_STATUSES } } });
  return tickets > 0 || isVolunteer(userId, eventId);
}

/** Express middleware — use after `authenticate, publicEvent`. */
async function requireEventAccess(req, res, next) {
  try {
    if (await hasEventAccess(req.user && req.user.id, req.ctx.event && req.ctx.event.id)) return next();
    return next(forbidden('Book a ticket to open this event’s space', 'EVENT_SPACE_LOCKED'));
  } catch (err) {
    return next(err);
  }
}

module.exports = { requireEventAccess, hasEventAccess, isVolunteer, volunteerIds, accessUserIds, ACCESS_TICKET_STATUSES };
