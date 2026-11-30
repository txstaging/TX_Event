'use strict';

/**
 * Volunteer pass (M-17d «بطاقة المتطوع»).
 *
 * Paid tickets carry an opaque random `qrToken` that the scanner looks up (commerce/ticket.service). A volunteer pass
 * is a different thing and must never be mistaken for one, so its QR is a self-describing, signed string:
 *
 *     TXVOL1.<base64url(JSON claims)>.<hex HMAC-SHA256>
 *
 * - the `TXVOL1.` prefix (and the dots) can never equal a ticket token, so the ticket scanner answers `unknown_ticket`;
 * - claims carry `typ: "volunteer_pass"`; the signature uses the scanner secret (`config.scan.bundleSecret`, the one that
 *   signs offline bundles) over a domain-separated string, so a pass signature is not valid for anything else;
 * - the payload is deterministic for an application, so the app can cache it and show it offline.
 *
 * `verifyPass(qrPayload)` is the hook for a future scanner endpoint (the check-in module does not read passes yet).
 */
const config = require('../../config');
const { models } = require('../../database');
const C = require('../../shared/constants');
const { hmac, safeEqual, shortCode } = require('../../shared/crypto');
const { pick } = require('../../shared/i18n');

const PREFIX = 'TXVOL1';
const TYPE = 'volunteer_pass';

const sign = (body) => hmac(config.scan.bundleSecret, `${TYPE}:${PREFIX}.${body}`);

const newPassCode = () => `VOL-${shortCode(8)}`;

/** The QR string for an accepted application (null otherwise). */
function qrPayloadFor(application) {
  if (application.status !== C.VOLUNTEER_APPLICATION_STATUS.ACCEPTED || !application.passCode) return null;
  const claims = { typ: TYPE, v: 1, aid: application.id, eid: application.eventId, uid: application.userId, code: application.passCode };
  const body = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${PREFIX}.${body}.${sign(body)}`;
}

/** `pass` block of the application detail. Only for an accepted application. */
function buildPass(application, { opportunity, role, event, user, lang }) {
  const qr = qrPayloadFor(application);
  if (!qr) return null;
  const fb = event.defaultLanguage;
  return {
    type: TYPE,
    code: application.passCode,
    qr_payload: qr,
    gate: pick(opportunity.gate, lang, fb).text,
    reportAt: opportunity.reportAt || opportunity.shiftStartsAt,
    holderName: user.fullName,
    roleName: role ? pick(role.name, lang, fb).text : null,
    eventName: pick(event.name, lang, fb).text,
  };
}

/** Signature + shape only (no database): what a device holding the secret could check offline. */
function decodePass(qrPayload) {
  if (typeof qrPayload !== 'string') return { valid: false, reason: 'malformed' };
  const parts = qrPayload.split('.');
  if (parts.length !== 3 || parts[0] !== PREFIX) return { valid: false, reason: 'malformed' };
  if (!safeEqual(sign(parts[1]), parts[2])) return { valid: false, reason: 'bad_signature' };
  let claims;
  try {
    claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  } catch (err) {
    return { valid: false, reason: 'malformed' };
  }
  if (!claims || claims.typ !== TYPE || !claims.aid) return { valid: false, reason: 'malformed' };
  return { valid: true, claims };
}

/**
 * Verify a scanned volunteer pass against the current state of the application.
 * @returns {Promise<{ valid: boolean, reason?: 'malformed'|'bad_signature'|'not_found'|'not_accepted', type?: string,
 *   applicationId?, eventId?, userId?, roleId?, code?, application? }>}
 */
async function verifyPass(qrPayload) {
  const decoded = decodePass(qrPayload);
  if (!decoded.valid) return decoded;
  const { claims } = decoded;
  const application = await models.VolunteerApplication.findOne({ where: { id: claims.aid, eventId: claims.eid, userId: claims.uid } });
  if (!application || application.passCode !== claims.code) return { valid: false, reason: 'not_found' };
  if (application.status !== C.VOLUNTEER_APPLICATION_STATUS.ACCEPTED) return { valid: false, reason: 'not_accepted' };
  return {
    valid: true, type: TYPE, applicationId: application.id, eventId: application.eventId, userId: application.userId, roleId: application.roleId, code: application.passCode, application,
  };
}

module.exports = { TYPE, PREFIX, newPassCode, qrPayloadFor, buildPass, decodePass, verifyPass };
