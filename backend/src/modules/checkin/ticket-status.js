'use strict';

/**
 * Check-in's own small status writer (the commerce module owns the general ticket lifecycle; scanning only
 * ever moves a ticket active -> checked_in, TK-007 history included).
 */
const { models } = require('../../database');
const C = require('../../shared/constants');
const bus = require('../../shared/bus');

/** Caller must hold a row lock on `ticket` (SELECT ... FOR UPDATE) inside `transaction`. */
async function markCheckedIn(ticket, { actor, device, transaction, event }) {
  if (ticket.status !== C.TICKET_STATUS.ACTIVE) return false;
  if (!C.canTransition(C.TICKET_TRANSITIONS, ticket.status, C.TICKET_STATUS.CHECKED_IN)) return false;
  const from = ticket.status;
  await ticket.update({ status: C.TICKET_STATUS.CHECKED_IN, checkedInAt: new Date() }, { transaction });
  await models.TicketStatusHistory.create(
    {
      ticketId: ticket.id,
      eventId: ticket.eventId,
      fromStatus: from,
      toStatus: C.TICKET_STATUS.CHECKED_IN,
      reasonCode: C.TICKET_REASON.CHECKED_IN,
      actorId: actor ? actor.id : null,
      actorLabel: actor ? actor.fullName : 'Scanner',
      deviceId: device ? device.id : null,
    },
    { transaction },
  );
  transaction.afterCommit(() => bus.emit('ticket.status_changed', { event, ticket, from, to: C.TICKET_STATUS.CHECKED_IN, reason: C.TICKET_REASON.CHECKED_IN }));
  return true;
}

module.exports = { markCheckedIn };
