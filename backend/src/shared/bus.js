'use strict';

/**
 * In-process domain event bus. Lets modules react to each other WITHOUT importing each other.
 *
 *   // publisher (agenda service)
 *   bus.emit('session.changed', { event, session, changeType: 'moved', actor });
 *
 *   // subscriber (src/modules/notifications/listeners.js)
 *   bus.on('session.changed', async ({ event, session }) => { ... });
 *
 * Listeners run after the emitter returns (never inside its transaction) and their failures are logged,
 * never thrown into the request. Listener files are auto-loaded from  src/modules/<module>/listeners.js
 * (each exports `register(bus)`).
 *
 * Domain events used by the platform (payload keys in parentheses):
 *   event.updated (event, changes, actor)        event.status_changed (event, from, to, actor)
 *   session.changed (event, session, changeType) speaker.changed (event, speaker)
 *   ticket.issued (event, ticket, order)         ticket.status_changed (event, ticket, from, to, reason)
 *   order.paid (event, order)                    order.refunded (event, order, refund)
 *   ticket.claimed (event, ticket, userId)       — a ticket sent to an e-mail was linked to the account that signed in with it (M-10b)
 *   order.payment_reminder (event, order)        — pay-later order, ~24 h before `order.paymentDueAt` (once per order, M-09e)
 *   order.auto_cancelled (event, order)          — pay-later order not paid by `paymentDueAt`: cancelled, seats released (M-15f)
 *   meeting.updated (event, meeting, status)     news.published (event, item)  news.retracted (event, item)
 *   news.platform_published (item, corrected?)   news.platform_retracted (item)   — TX editorial news of the app's News tab (no event; M-13a)
 *     the notifications module LISTENS to order.payment_reminder, order.auto_cancelled, volunteer.decided, community.reply and
 *     session.changed and turns them into inbox items (M-16a), honouring the M-14d switches
 *   consent.changed (event, userId, purpose, granted)   profile.changed (event, userId)   block.changed (event, userId)
 *   registration.completed (event, registration)
 *   user.deleted (userId)                        — account erased (M-14f): every module removes / anonymises what it holds about the person
 *   user.visibility_changed (userId, attendeeListVisible)   — master attendee-list switch (M-14c); per-event switches arrive as consent.changed (purpose attendee_list)
 *   user.interests_changed (userId)              — the person replaced their interests (M-03c, M-14h): refresh recommendations
 *   content.changed (event, entityType, entityId, action)   — any CMS write (session, speaker, partner, faq, page); the AI index listens
 *   session.booking_promoted (eventId, session, userIds)    — waitlisted attendees moved to confirmed
 *   volunteer.applied (event, application, userId)          volunteer.decided (event, application, userId, status: accepted|rejected)
 *   volunteer.accepted (event, application, userId)         volunteer.cancelled (event, application, userId, wasAccepted)
 *   community.reply (community, post, comment, toUserId, actorId, kind: comment|reply)   — someone commented on toUserId's post / replied to their comment (plain objects, never emitted for your own action)
 *     the community module also LISTENS to ticket.issued, ticket.claimed, volunteer.accepted (join the event group),
 *     ticket.status_changed, volunteer.cancelled (leave it when no access is left) and user.deleted
 */
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const logger = require('./logger');

const emitter = new EventEmitter();
emitter.setMaxListeners(50);

const bus = {
  on(name, handler) {
    emitter.on(name, (payload) => {
      Promise.resolve()
        .then(() => handler(payload))
        .catch((err) => logger.error({ err, domainEvent: name }, 'domain event listener failed'));
    });
  },
  emit(name, payload = {}) {
    setImmediate(() => emitter.emit(name, payload));
  },
  /** Test helper: remove every listener. */
  reset() {
    emitter.removeAllListeners();
  },
};

let loaded = false;
function loadListeners() {
  if (loaded) return;
  loaded = true;
  const modulesDir = path.join(__dirname, '..', 'modules');
  for (const d of fs.readdirSync(modulesDir, { withFileTypes: true })) {
    const file = path.join(modulesDir, d.name, 'listeners.js');
    if (d.isDirectory() && fs.existsSync(file)) require(file).register(bus);
  }
}

module.exports = { ...bus, bus, loadListeners };
