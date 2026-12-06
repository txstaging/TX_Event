'use strict';

/**
 * Payment webhooks (TK-005, UAT-02). One handler for every gateway callback — real or simulated:
 *   1. verify HMAC signature + replay window (provider.verifyWebhook)      -> else 401, nothing is issued
 *   2. WebhookReceipt unique(provider, providerEventId)                      -> duplicate delivery = 200 {duplicate:true}
 *   3. amount + currency must equal the order total                          -> else `amount_mismatch`, order stays pending
 *   4. lock the order, settle exactly once (tickets are issued only from a `pending` order)
 *
 * Mobile v3 (M-09f…h): the gateway reports the method and the card's last 4 digits (kept for M-10a — never the card
 * number), and a declined payment leaves a PAY-LATER order reserved until its deadline so the buyer can retry.
 */
const { models, sequelize } = require('../../database');
const C = require('../../shared/constants');
const audit = require('../../shared/services/audit');
const { sha256, uuid, randomToken } = require('../../shared/crypto');
const { badRequest, notFound, unauthorized } = require('../../shared/errors');
const { isUuid } = require('../../shared/middleware/guard');
const { getProvider, activeProvider } = require('./payments/providers');
const orders = require('./order.service');
const refunds = require('./refund.service');

const { PAYMENT_ATTEMPT_STATUS: A, ORDER_STATUS: O, PAYMENT_MODE: MODE } = C;
const SETTLED_STATES = [O.PAID, O.PARTIALLY_REFUNDED, O.REFUNDED];

const asMinor = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);

/** Record a rejected callback (bad signature / outside the replay window) without ever touching the order. */
async function recordRejected({ providerName, v, payloadHash, correlationId }) {
  const p = v.payload;
  const order = p && isUuid(p.orderId) ? await models.Order.findByPk(p.orderId) : null;
  const reason = v.signatureValid ? 'timestamp_outside_replay_window' : 'invalid_signature';
  await models.WebhookReceipt.create({
    provider: providerName, providerEventId: `rejected:${uuid()}`, payloadHash, signatureValid: v.signatureValid, timestampValid: v.timestampValid,
    outcome: reason, orderId: order ? order.id : null, correlationId, processedAt: new Date(),
  });
  if (!order) return;
  await models.PaymentAttempt.create({
    orderId: order.id, eventId: order.eventId, provider: providerName, amountMinor: asMinor(p.amountMinor), currency: p.currency || null,
    status: A.SIGNATURE_INVALID, signatureValid: v.signatureValid, verified: false, failureReason: reason, correlationId, raw: { payloadHash },
  });
  const event = await models.Event.findByPk(order.eventId);
  await audit.record(null, { eventId: event.id, organizationId: event.organizationId, actorLabel: 'Payment gateway', action: 'payment.rejected', result: 'denied', objectType: 'order', objectId: order.id, objectLabel: `#${order.orderNumber}`, reason, correlationId });
}

/** The attempt this callback belongs to: the initiated one for the same transaction ref, else a new row. */
async function attemptFor(order, payload, correlationId, t) {
  const initiated = await models.PaymentAttempt.findAll({ where: { orderId: order.id, status: A.INITIATED }, order: [['createdAt', 'DESC']], transaction: t });
  const match = initiated.find((a) => payload.providerTxnId && a.providerTxnId === payload.providerTxnId) || initiated[0];
  if (match) return match;
  return models.PaymentAttempt.create({ orderId: order.id, eventId: order.eventId, provider: order.provider || 'unknown', providerTxnId: payload.providerTxnId, amountMinor: asMinor(payload.amountMinor), currency: payload.currency, correlationId }, { transaction: t });
}

const finishAttempt = (attempt, payload, patch, t) => attempt.update({
  providerTxnId: payload.providerTxnId || attempt.providerTxnId, amountMinor: asMinor(payload.amountMinor), currency: payload.currency || attempt.currency,
  method: payload.method || attempt.method, cardLast4: payload.last4 || attempt.cardLast4, ...patch,
}, { transaction: t });

async function onPaymentSucceeded(payload, correlationId, t) {
  const order = isUuid(payload.orderId) ? await models.Order.findByPk(payload.orderId, { transaction: t, lock: t.LOCK.UPDATE }) : null;
  if (!order) return { outcome: 'order_not_found' };
  const event = await models.Event.findByPk(order.eventId, { transaction: t });
  const attempt = await attemptFor(order, payload, correlationId, t);
  const base = { eventId: event.id, organizationId: event.organizationId, actorLabel: 'Payment gateway', objectType: 'order', objectId: order.id, objectLabel: `#${order.orderNumber}`, correlationId, transaction: t };

  if (SETTLED_STATES.includes(order.status)) {
    await finishAttempt(attempt, payload, { status: A.DUPLICATE, signatureValid: true, verified: true, failureReason: 'order_already_paid' }, t);
    return { outcome: 'already_paid', orderId: order.id };
  }
  if (order.status !== O.PENDING) {
    await finishAttempt(attempt, payload, { status: A.FAILED, signatureValid: true, verified: true, failureReason: `order_${order.status}` }, t);
    await audit.record(null, { ...base, action: 'payment.late_success', result: 'failed', reason: `payment received for a ${order.status} order - reconcile manually` });
    return { outcome: 'order_not_pending', orderId: order.id };
  }
  if (payload.amountMinor !== order.totalMinor || payload.currency !== order.currency) {
    const reason = `expected ${order.totalMinor} ${order.currency}, received ${payload.amountMinor} ${payload.currency}`;
    await finishAttempt(attempt, payload, { status: A.AMOUNT_MISMATCH, signatureValid: true, verified: false, failureReason: reason }, t);
    await audit.record(null, { ...base, action: 'payment.amount_mismatch', result: 'failed', reason });
    return { outcome: 'amount_mismatch', orderId: order.id };
  }
  await finishAttempt(attempt, payload, { status: A.SETTLED, signatureValid: true, verified: true, failureReason: null, failureCode: null }, t);
  await order.update({ paymentMethod: attempt.method || order.paymentMethod, cardLast4: attempt.cardLast4 || null }, { transaction: t });
  const buyer = await models.User.findByPk(order.buyerUserId, { transaction: t });
  await orders.settleOrder({ order, event, buyer, transaction: t });
  return { outcome: 'settled', orderId: order.id };
}

async function onPaymentFailed(payload, correlationId, t) {
  const order = isUuid(payload.orderId) ? await models.Order.findByPk(payload.orderId, { transaction: t, lock: t.LOCK.UPDATE }) : null;
  if (!order) return { outcome: 'order_not_found' };
  const attempt = await attemptFor(order, payload, correlationId, t);
  await finishAttempt(attempt, payload, { status: A.FAILED, signatureValid: true, verified: true, failureReason: payload.failureMessage || 'gateway_declined', failureCode: payload.failureCode || 'gateway_declined' }, t);
  if (order.status !== O.PENDING) return { outcome: 'ignored', orderId: order.id };
  // M-09h «حجزك محفوظ»: the order keeps its seats until its deadline (pay-later: the 48 h due date, pay-now: the checkout
  // window); the buyer retries or picks another method. The expiry jobs release the seats at the deadline.
  const deadline = order.paymentMode === MODE.PAY_LATER ? order.paymentDueAt : order.expiresAt;
  if (deadline && deadline > new Date()) {
    await audit.record(null, { eventId: order.eventId, actorLabel: 'Payment gateway', action: 'payment.failed', result: 'failed', objectType: 'order', objectId: order.id, objectLabel: `#${order.orderNumber}`, reason: 'payment failed - reservation kept until the payment deadline', correlationId, transaction: t });
    return { outcome: 'failed_reservation_kept', orderId: order.id };
  }
  await orders.releaseReservation(order, t);
  await order.update({ status: O.FAILED }, { transaction: t });
  await audit.record(null, { eventId: order.eventId, actorLabel: 'Payment gateway', action: 'order.failed', objectType: 'order', objectId: order.id, objectLabel: `#${order.orderNumber}`, reason: 'payment failed', correlationId, transaction: t });
  return { outcome: 'failed', orderId: order.id };
}

const HANDLERS = {
  'payment.succeeded': onPaymentSucceeded,
  'payment.failed': onPaymentFailed,
  'refund.succeeded': (payload, correlationId, t) => refunds.finalizeFromGateway(payload.gatewayRef, t),
};

/** @returns {{ duplicate?: true, received: true, outcome?: string }} ; throws 401 when verification fails. */
async function handleWebhook({ providerName, rawBody, headers, correlationId }) {
  const provider = getProvider(providerName);
  if (!provider) throw notFound('Payment provider');
  const v = provider.verifyWebhook({ rawBody, headers });
  const payloadHash = sha256(v.payloadText);

  if (!v.signatureValid || !v.timestampValid) {
    await recordRejected({ providerName, v, payloadHash, correlationId });
    throw unauthorized('Webhook signature could not be verified', 'INVALID_SIGNATURE');
  }
  const p = v.payload;
  if (!p || !p.eventId || !p.type) throw badRequest('Malformed webhook payload');

  try {
    return await sequelize.transaction(async (t) => {
      const receipt = await models.WebhookReceipt.create({ provider: providerName, providerEventId: p.eventId, payloadHash, signatureValid: true, timestampValid: true, correlationId }, { transaction: t });
      const handler = HANDLERS[p.type];
      const result = handler ? await handler(p, correlationId, t) : { outcome: 'ignored' };
      await receipt.update({ outcome: result.outcome, orderId: result.orderId || null, processedAt: new Date() }, { transaction: t });
      return { received: true, outcome: result.outcome };
    });
  } catch (err) {
    // The unique (provider, providerEventId) index is the idempotency guard: the first delivery already did the work.
    if (err.name === 'SequelizeUniqueConstraintError' && err.original && err.original.table === 'webhook_receipts') return { received: true, duplicate: true };
    throw err;
  }
}

/**
 * Dev/test helper (mock provider, non-production): build a correctly signed callback for an order the caller
 * owns and run it through the SAME handler a real gateway would hit.
 */
async function simulate(req, orderId, { outcome, amountMinor, providerEventId, method, last4, failureCode, failureMessage }) {
  const provider = activeProvider();
  const order = await models.Order.findOne({ where: { id: orderId, buyerUserId: req.user.id } });
  if (!order) throw notFound('Order');
  const body = JSON.stringify({
    id: providerEventId || `evt_${randomToken(10)}`, type: outcome === 'failed' ? 'payment.failed' : 'payment.succeeded', orderId: order.id,
    amountMinor: amountMinor ?? order.totalMinor, currency: order.currency, providerTxnId: order.providerRef,
    method, last4, failureCode, failureMessage,
  });
  const timestamp = String(Math.floor(Date.now() / 1000));
  return handleWebhook({
    providerName: provider.name, rawBody: Buffer.from(body), correlationId: req.ctx.correlationId,
    headers: { 'x-timestamp': timestamp, 'x-signature': provider.sign(body, timestamp) },
  });
}

module.exports = { handleWebhook, simulate };
