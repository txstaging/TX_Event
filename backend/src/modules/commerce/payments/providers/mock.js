'use strict';

/**
 * Mock payment gateway (PAYMENT_PROVIDER=mock). Behaves like a real gateway: hosted checkout reference +
 * HMAC-signed webhooks `HMAC_SHA256(secret, "<timestamp>.<rawBody>")` in headers `x-signature` / `x-timestamp`.
 * Webhook body: { id, type, orderId, amountMinor, currency, providerTxnId, method?, last4?, failureCode?, failureMessage? }.
 * `method` (card | wallet) and `last4` are what a real gateway reports about the instrument — never the card number.
 */
const config = require('../../../../config');
const { hmac, safeEqual, randomToken } = require('../../../../shared/crypto');

const name = 'mock';

/** Signature a gateway would send for this exact body (used by tests and the dev simulator). */
const sign = (rawBody, timestamp, secret = config.payments.webhookSecret) => hmac(secret, `${timestamp}.${rawBody}`);

/** `method` (card | wallet) preselects the instrument on the hosted checkout; card data is typed there, never sent to this API. */
function createCheckout(order, { method } = {}) {
  const providerRef = `mock_${randomToken(12)}`;
  const query = method ? `?method=${encodeURIComponent(method)}` : '';
  return { provider: name, providerRef, checkoutUrl: `${config.appBaseUrl}/mock-checkout/${providerRef}${query}`, amountMinor: order.totalMinor, currency: order.currency };
}

const METHODS = ['card', 'wallet'];
const clip = (v, max) => (typeof v === 'string' && v ? v.slice(0, max) : null);

const toText = (rawBody) => (Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody || ''));

/** Never throws: returns what could be established so the caller can record a failed verification. */
function verifyWebhook({ rawBody, headers = {} }) {
  const text = toText(rawBody);
  const timestamp = headers['x-timestamp'];
  const signature = headers['x-signature'];
  const signatureValid = Boolean(timestamp && signature) && safeEqual(sign(text, timestamp), signature);
  const ageSeconds = Math.abs(Date.now() / 1000 - Number(timestamp));
  const timestampValid = Number.isFinite(ageSeconds) && ageSeconds <= config.payments.toleranceSeconds;

  let payload = null;
  try {
    const p = JSON.parse(text);
    if (p && typeof p === 'object') {
      payload = { eventId: String(p.id || ''), type: p.type, orderId: p.orderId, amountMinor: p.amountMinor, currency: p.currency, providerTxnId: p.providerTxnId || null, gatewayRef: p.gatewayRef || null,
        method: METHODS.includes(p.method) ? p.method : null, last4: /^\d{4}$/.test(String(p.last4 || '')) ? String(p.last4) : null,
        failureCode: clip(p.failureCode, 60), failureMessage: clip(p.failureMessage, 200),
      };
    }
  } catch (err) {
    payload = null;
  }
  return { signatureValid, timestampValid, payload, payloadText: text };
}

/** The mock gateway completes refunds instantly. */
async function refund({ order, amountMinor }) {
  return { status: 'succeeded', gatewayRef: `mockrf_${randomToken(8)}`, orderId: order.id, amountMinor };
}

module.exports = { name, sign, createCheckout, verifyWebhook, refund };
