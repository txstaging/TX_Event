'use strict';

/**
 * Link safety for organizer-entered and imported URLs (EV-005, EX-001): https only, no embedded credentials,
 * nothing that points at the server's own network.
 */
const { z } = require('zod');

const PRIVATE_V4 = [
  /^127\./, /^10\./, /^0\./, /^169\.254\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
];

const isPrivateHost = (host) => {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (PRIVATE_V4.some((re) => re.test(h))) return true;
  // IPv6 literals: loopback, unique-local, link-local, v4-mapped
  return h.includes(':') && (h === '::1' || h === '::' || /^f[cd]/.test(h) || /^fe[89ab]/.test(h) || h.startsWith('::ffff:'));
};

/** Returns a human reason when the URL is unsafe, otherwise null. */
function unsafeLinkReason(value) {
  if (value === undefined || value === null || String(value).trim() === '') return null;
  let url;
  try {
    url = new URL(String(value).trim());
  } catch {
    return 'Not a valid URL';
  }
  if (url.protocol !== 'https:') return 'Only https:// links are allowed';
  if (url.username || url.password) return 'Links with embedded credentials are not allowed';
  if (isPrivateHost(url.hostname)) return 'Links to local or private addresses are not allowed';
  return null;
}

/** zod schema for an optional safe https link. */
const safeUrl = z
  .string()
  .trim()
  .max(500)
  .refine((v) => unsafeLinkReason(v) === null, { message: 'Must be a safe https:// link' });

module.exports = { unsafeLinkReason, safeUrl };
