'use strict';

/**
 * Tickets (TK-006, TK-007): issuing, the ONE status-change helper, revoke/reissue and the attendee projection.
 * Every status change goes through `changeTicketStatus` so the state machine, the immutable history row,
 * the audit entry and the `ticket.status_changed` event can never be skipped.
 *
 * Mobile v3 (M-09b, M-10a/b, M-15e): a ticket belongs to its holder's E-MAIL. It is e-mailed with an open link
 * (only the token hash is stored), linked to the account with that e-mail — at issue time if the account exists,
 * otherwise when that person next loads their tickets (`claimForUser`) — and only that account ever gets the QR.
 */
const { Op, QueryTypes } = require('sequelize');
const { models, sequelize } = require('../../database');
const C = require('../../shared/constants');
const bus = require('../../shared/bus');
const audit = require('../../shared/services/audit');
const config = require('../../config');
const logger = require('../../shared/logger');
const mailer = require('../../shared/services/mailer');
const { randomToken, shortCode, sha256 } = require('../../shared/crypto');
const { AppError, conflict, notFound } = require('../../shared/errors');
const { pick } = require('../../shared/i18n');
const access = require('./access.service');

const { TICKET_STATUS: S, TICKET_REASON: R } = C;

/** Run `fn(t)` inside the caller's transaction or open a new one. */
const withTransaction = (transaction, fn) => (transaction ? fn(transaction) : sequelize.transaction(fn));

const actorOf = (req, actorId, actorLabel) => ({
  id: actorId !== undefined ? actorId : (req && req.user ? req.user.id : null),
  label: actorLabel || (req && req.user ? req.user.fullName : 'System'),
});

/**
 * Move a ticket along TICKET_TRANSITIONS, writing history + audit in the same transaction.
 * @param {object} p { ticket, to, reasonCode, note, req, actorId, actorLabel, event, transaction, audit }
 */
async function changeTicketStatus({ ticket, to, reasonCode = R.OTHER, note = null, req = null, actorId, actorLabel, event, transaction, audit: writeAudit = true }) {
  const from = ticket.status;
  if (!C.canTransition(C.TICKET_TRANSITIONS, from, to)) {
    throw conflict(`A ${from} ticket cannot become ${to}`, 'INVALID_TICKET_TRANSITION', { from, to });
  }
  const actor = actorOf(req, actorId, actorLabel);
  const ev = event || (req && req.ctx && req.ctx.event) || (await models.Event.findByPk(ticket.eventId));

  await withTransaction(transaction, async (t) => {
    const patch = { status: to };
    if (to === S.REVOKED) patch.revokedAt = new Date();
    if (to === S.ACTIVE && !ticket.issuedAt) patch.issuedAt = new Date();
    if (to === S.CHECKED_IN) patch.checkedInAt = new Date();
    await ticket.update(patch, { transaction: t });
    await models.TicketStatusHistory.create(
      { ticketId: ticket.id, eventId: ticket.eventId, fromStatus: from, toStatus: to, reasonCode, note, actorId: actor.id, actorLabel: actor.label },
      { transaction: t },
    );
    if (writeAudit) {
      await audit.record(req, {
        eventId: ev.id, organizationId: ev.organizationId, actorId: actor.id, actorLabel: actor.label,
        action: 'ticket.status_changed', objectType: 'ticket', objectId: ticket.id, objectLabel: ticket.publicCode,
        before: { status: from }, after: { status: to }, reason: `${reasonCode}${note ? `: ${note}` : ''}`, transaction: t,
      });
    }
    t.afterCommit(() => bus.emit('ticket.status_changed', { event: ev, ticket, from, to, reason: reasonCode }));
  });
  return ticket;
}

const newIdentifiers = () => ({ qrToken: randomToken(32), publicCode: `TKT-${shortCode(8)}` });

/** Create one pending ticket and activate it (payment settled / reissue). */
async function createActiveTicket({ event, fields, reasonCode, note, req, transaction }) {
  const ticket = await models.Ticket.create({ ...fields, eventId: event.id, status: S.PENDING, ...newIdentifiers() }, { transaction });
  return changeTicketStatus({ ticket, to: S.ACTIVE, reasonCode, note, req, event, transaction, audit: false });
}

/** Holder for the i-th ticket of an order line: explicit holder -> matching user, else the buyer (TK-004). */
async function resolveHolder(holder, buyer, transaction) {
  if (!holder || holder.isSelf || !holder.email || holder.email.toLowerCase() === buyer.email) {
    return { holderUserId: buyer.id, holderName: (holder && holder.name) || buyer.fullName, holderEmail: buyer.email };
  }
  const user = await models.User.findOne({ where: { email: holder.email.toLowerCase() }, transaction });
  return { holderUserId: user ? user.id : null, holderName: holder.name || (user && user.fullName) || null, holderEmail: holder.email.toLowerCase() };
}

// ── Delivery to the holder's e-mail (M-09d, M-10a) ──────────
/** `ka***@nileventures.com` — enough for the holder to recognise their address, nothing more (M-15e). */
function maskEmail(email) {
  const [local, domain] = String(email || '').split('@');
  if (!local || !domain) return null;
  return `${local.slice(0, Math.min(2, Math.max(local.length - 1, 1)))}***@${domain}`;
}

/** A fresh open-link token: the e-mail gets the token, the database only its hash. */
function newOpenToken() {
  const token = randomToken(24);
  return { token, openTokenHash: sha256(token) };
}

const deliveryOf = (ticket) => ({ status: ticket.openedAt ? 'opened' : 'sent', sentAt: ticket.sentAt, openedAt: ticket.openedAt });

/** E-mail one ticket link. Never throws — called after commit; a mail failure must not undo an issued ticket. */
async function sendTicketEmail({ ticket, token, event, bookedByName }) {
  if (!ticket.holderEmail) return;
  const link = `${config.commerce.ticketLinkBase}/${token}`;
  const en = (event.name && (event.name.en || event.name.ar)) || 'your event';
  const ar = (event.name && (event.name.ar || event.name.en)) || '';
  try {
    await mailer.send({
      to: ticket.holderEmail,
      subject: `Your ticket · تذكرتك — ${en}`,
      text: [
        `Hello ${ticket.holderName || ''},`,
        bookedByName ? `${bookedByName} booked a ticket for you to ${en}.` : `Your ticket to ${en} is confirmed.`,
        `Open it in the TX EVENTS app: ${link}`,
        `Sign in with this e-mail address (${ticket.holderEmail}) — the entry QR code is only shown in your own account.`,
        '',
        `تذكرتك لفعالية «${ar}» جاهزة. افتحها من التطبيق: ${link}`,
        'سجّل الدخول بنفس هذا البريد لتظهر لك التذكرة ورمز الدخول (QR).',
        `Ticket code · رمز التذكرة: ${ticket.publicCode}`,
      ].join('\n'),
    });
  } catch (err) {
    logger.error({ err, ticketId: ticket.id }, 'failed to send the ticket e-mail');
  }
}

/** Issue one ticket per ordered unit (only called once the order is settled); every holder is e-mailed after commit. */
async function issueTicketsForOrder({ order, items, event, buyer, transaction, paidByItem = new Map() }) {
  const issued = [];
  const outbox = [];
  const sentAt = new Date();
  let position = 0;
  for (const item of items) {
    for (let i = 0; i < item.quantity; i += 1) {
      const holder = await resolveHolder((item.holders || [])[i], buyer, transaction);
      const { token, openTokenHash } = newOpenToken();
      const ticket = await createActiveTicket({
        event, transaction, reasonCode: R.PAYMENT_SETTLED,
        fields: { orderId: order.id, orderItemId: item.id, passTypeId: item.passTypeId, ...holder, paidMinor: (paidByItem.get(item.id) || [])[i] || 0, openTokenHash, sentAt, position },
      });
      position += 1;
      issued.push(ticket);
      outbox.push({ ticket, token, bookedByName: holder.holderUserId === buyer.id ? null : buyer.fullName });
    }
  }
  transaction.afterCommit(() => { outbox.forEach((m) => sendTicketEmail({ ...m, event })); });
  return issued;
}

/**
 * Link tickets that were sent to this user's e-mail before the account existed (or before it was linked).
 * One cheap UPDATE; called from the «my tickets / my orders» reads. Emits `ticket.claimed` for every live ticket linked.
 */
async function claimForUser(user) {
  if (!user || !user.email) return 0;
  const rows = await sequelize.query(
    'UPDATE tickets SET holder_user_id = :userId, updated_at = NOW() WHERE holder_email = :email AND holder_user_id IS NULL RETURNING id',
    { replacements: { userId: user.id, email: user.email }, type: QueryTypes.SELECT },
  );
  if (!rows.length) return 0;
  const claimed = await models.Ticket.findAll({ where: { id: { [Op.in]: rows.map((r) => r.id) } } });
  const events = new Map((await models.Event.findAll({ where: { id: { [Op.in]: [...new Set(claimed.map((t) => t.eventId))] } } })).map((e) => [e.id, e]));
  for (const ticket of claimed) {
    if (access.ACTIVE_TICKET_STATUSES.includes(ticket.status) && events.get(ticket.eventId)) bus.emit('ticket.claimed', { event: events.get(ticket.eventId), ticket, userId: user.id });
  }
  return claimed.length;
}

const tooMany = (message, code, details) => new AppError(429, code, message, details);

/** M-10a «إعادة الإرسال»: the buyer re-sends a ticket that its holder has not opened yet (new link; the old one stops working). */
async function resend(req, orderId, ticketId) {
  const { ticketResendCooldownSeconds: cooldown, ticketResendMax: max } = config.commerce;
  return sequelize.transaction(async (t) => {
    const order = await models.Order.findOne({ where: { id: orderId, buyerUserId: req.user.id }, transaction: t });
    if (!order) throw notFound('Order');
    const ticket = await models.Ticket.findOne({ where: { id: ticketId, orderId: order.id }, transaction: t, lock: t.LOCK.UPDATE });
    if (!ticket) throw notFound('Ticket');
    if (!access.ACTIVE_TICKET_STATUSES.includes(ticket.status)) throw conflict(`A ${ticket.status} ticket cannot be sent again`, 'TICKET_NOT_ACTIVE');
    if (ticket.openedAt) throw conflict('The holder has already opened this ticket', 'TICKET_ALREADY_OPENED');
    if (ticket.resentCount >= max) throw tooMany('This ticket was re-sent too many times', 'RESEND_LIMIT_REACHED', { max });
    const now = new Date();
    const waitMs = ticket.lastResentAt ? ticket.lastResentAt.getTime() + cooldown * 1000 - now.getTime() : 0;
    if (waitMs > 0) throw tooMany('Please wait before sending this ticket again', 'RESEND_TOO_SOON', { retryAfterSeconds: Math.ceil(waitMs / 1000) });

    const { token, openTokenHash } = newOpenToken();
    await ticket.update({ openTokenHash, sentAt: now, lastResentAt: now, resentCount: ticket.resentCount + 1 }, { transaction: t });
    const event = await models.Event.findByPk(ticket.eventId, { transaction: t });
    t.afterCommit(() => { sendTicketEmail({ ticket, token, event, bookedByName: ticket.holderUserId === req.user.id ? null : req.user.fullName }); });
    return { ticketId: ticket.id, holderEmailMasked: maskEmail(ticket.holderEmail), delivery: deliveryOf(ticket), resentCount: ticket.resentCount, resendsLeft: Math.max(max - ticket.resentCount, 0) };
  });
}

// ── Admin: revoke / reissue (TK-007) ────────────────────────
async function findEventTicket(eventId, id, transaction) {
  const ticket = await models.Ticket.findOne({ where: { id, eventId }, transaction, lock: transaction.LOCK.UPDATE });
  if (!ticket) throw notFound('Ticket');
  return ticket;
}

async function revoke(req, ticketId, { reasonCode, note }) {
  const event = req.ctx.event;
  return sequelize.transaction(async (t) => {
    const ticket = await findEventTicket(event.id, ticketId, t);
    return changeTicketStatus({ ticket, to: S.REVOKED, reasonCode, note, req, event, transaction: t });
  });
}

/** Reissue = new ticket (new QR) linked to the old one, which is revoked. */
async function reissue(req, ticketId, { reasonCode, note }) {
  const event = req.ctx.event;
  const { oldTicket, newTicket } = await sequelize.transaction(async (t) => {
    const old = await findEventTicket(event.id, ticketId, t);
    await changeTicketStatus({ ticket: old, to: S.REVOKED, reasonCode, note, req, event, transaction: t });
    const fresh = await createActiveTicket({
      event, req, transaction: t, reasonCode: R.REISSUED, note,
      fields: {
        orderId: old.orderId, orderItemId: old.orderItemId, passTypeId: old.passTypeId, holderUserId: old.holderUserId,
        holderName: old.holderName, holderEmail: old.holderEmail, replacesTicketId: old.id,
        paidMinor: old.paidMinor, sentAt: old.sentAt, openedAt: old.openedAt, position: old.position,
      },
    });
    await old.update({ replacedByTicketId: fresh.id }, { transaction: t });
    await audit.record(req, {
      action: 'ticket.reissued', objectType: 'ticket', objectId: fresh.id, objectLabel: fresh.publicCode,
      before: { ticketId: old.id, publicCode: old.publicCode }, after: { ticketId: fresh.id, publicCode: fresh.publicCode }, reason: reasonCode, transaction: t,
    });
    return { oldTicket: old, newTicket: fresh };
  });
  bus.emit('ticket.issued', { event, ticket: newTicket, order: null });
  return { oldTicket, newTicket };
}

// ── Attendee projection (SRS 9.4 snake_case) ────────────────
const RIGHT_STATUS = { upgrade: 'upgrade_required' };

/** `rights` for one session (only when ?sessionId= is given): same evaluator the agenda/scanner use (UAT-03). */
async function rightsFor(ticket, event, sessionId) {
  if (!sessionId) return null;
  const session = await models.Session.findOne({ where: { id: sessionId, eventId: event.id } });
  if (!session) return null;
  const room = session.roomId ? await models.Room.findByPk(session.roomId) : null;
  const [rulesByPass, passTypes] = await Promise.all([access.loadRules(event.id), access.loadPassTypes(event.id)]);
  const res = access.evaluateSession({ rulesByPass, passTypes }, [ticket.passTypeId], session, room);
  return { session_id: session.id, status: RIGHT_STATUS[res.status] || res.status, reason_code: res.reasonCode };
}

/** Ticket as shown to its holder. The QR token is only ever returned to the holder, and only while it can admit. */
function serializeForHolder(ticket, { passType, event, lang, rights = null, order = null }) {
  const live = access.ACTIVE_TICKET_STATUSES.includes(ticket.status);
  const days = passType ? passType.days : [];
  return {
    ticket_id: ticket.id,
    event_id: ticket.eventId,
    pass_type: passType ? passType.key : null,
    pass_name: passType ? pick(passType.name, lang, event.defaultLanguage).text : null,
    status: ticket.status,
    rights,
    public_code: ticket.publicCode,
    /** M-10b: the code printed under the QR («TKT-8F3A-2041») and the entrance of the pass. */
    code: ticket.publicCode,
    gate: passType ? passType.gate || null : null,
    qr_payload: live ? ticket.qrToken : null,
    holder_name: ticket.holderName,
    holder_email: ticket.holderEmail,
    /** Set when someone else bought this ticket for the holder (M-08b gift card). */
    booked_by: order && order.buyerUserId !== ticket.holderUserId ? { name: order.buyerName } : null,
    event: event ? {
      id: event.id, name: pick(event.name, lang, event.defaultLanguage).text, starts_at: event.startsAt, ends_at: event.endsAt, timezone: event.timezone,
      venue_summary: event.venueSummary, city: event.city, cover_image_url: event.coverImageUrl,
    } : null,
    issued_at: ticket.issuedAt,
    checked_in_at: ticket.checkedInAt,
    days,
    duration: days.length,
    order_id: ticket.orderId,
  };
}

async function holderView(ticket, lang, sessionId) {
  const [passType, event, order] = await Promise.all([
    models.PassType.findByPk(ticket.passTypeId), models.Event.findByPk(ticket.eventId),
    models.Order.findByPk(ticket.orderId, { attributes: ['id', 'buyerUserId', 'buyerName'] }),
  ]);
  const rights = await rightsFor(ticket, event, sessionId);
  return serializeForHolder(ticket, { passType, event, lang: lang || event.defaultLanguage, rights, order });
}

/** `user` (optional) lets the read first claim tickets that were sent to the caller's e-mail. */
async function listForHolder({ userId, user = null, eventId, lang, sessionId }) {
  await claimForUser(user);
  const where = { holderUserId: userId, ...(eventId ? { eventId } : {}), status: { [Op.ne]: S.PENDING } };
  const tickets = await models.Ticket.findAll({ where, order: [['issuedAt', 'DESC']] });
  return Promise.all(tickets.map((t) => holderView(t, lang, sessionId)));
}

/** The holder looked at the ticket: the buyer's order screen switches from «أُرسلت» to «فُتحت» (M-10a). */
const markOpened = (ticket) => (ticket.openedAt ? ticket : ticket.update({ openedAt: new Date() }));

async function getForHolder({ userId, user = null, ticketId, lang, sessionId }) {
  await claimForUser(user);
  const ticket = await models.Ticket.findOne({ where: { id: ticketId, holderUserId: userId } });
  if (!ticket) throw notFound('Ticket');
  if (user) await markOpened(ticket);
  return holderView(ticket, lang, sessionId);
}

/**
 * M-15e: the link from the ticket e-mail. Only the account whose e-mail the ticket was sent to may open it;
 * anyone else learns just the masked address so they can switch accounts.
 */
async function openByToken(req, token, { lang, sessionId } = {}) {
  const ticket = await models.Ticket.findOne({ where: { openTokenHash: sha256(String(token)) } });
  if (!ticket) throw notFound('Ticket');
  if (ticket.holderEmail !== req.user.email) {
    await audit.denied(req, 'ticket.open_denied', { eventId: ticket.eventId, objectType: 'ticket', objectId: ticket.id, objectLabel: ticket.publicCode, reason: 'signed-in e-mail is not the ticket holder e-mail' });
    throw new AppError(403, 'TICKET_EMAIL_MISMATCH', 'This ticket was sent to another e-mail address', { sentToMasked: maskEmail(ticket.holderEmail), signedInAs: req.user.email });
  }
  await claimForUser(req.user);
  await ticket.reload();
  await markOpened(ticket);
  return holderView(ticket, lang, sessionId);
}

module.exports = {
  changeTicketStatus, issueTicketsForOrder, revoke, reissue, listForHolder, getForHolder, serializeForHolder,
  claimForUser, resend, openByToken, maskEmail, deliveryOf,
};
