'use strict';

/**
 * iCalendar (RFC 5545) for «أضف إلى التقويم» on the event page (M-07): one VEVENT with UTC times.
 * Pure functions — no database access.
 */

/** TEXT value escaping (RFC 5545 §3.3.11): backslash, semicolon, comma, and line breaks. */
const escapeText = (value) => String(value ?? '')
  .replace(/\\/g, '\\\\')
  .replace(/;/g, '\\;')
  .replace(/,/g, '\\,')
  .replace(/\r\n|\r|\n/g, '\\n');

/** 20260312T070000Z */
const utcStamp = (date) => new Date(date).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');

/** Content lines are at most 75 octets; longer ones continue on the next line after one space (§3.1). Never splits a character. */
function fold(line) {
  const out = [];
  let current = '';
  let size = 0;
  for (const ch of line) {
    const bytes = Buffer.byteLength(ch, 'utf8');
    if (size + bytes > 75) {
      out.push(current);
      current = ` ${ch}`;
      size = 1 + bytes;
    } else {
      current += ch;
      size += bytes;
    }
  }
  out.push(current);
  return out.join('\r\n');
}

/**
 * @param {object} e { uid, startsAt, endsAt, summary, description?, location?, url?, organizerName?, updatedAt?, now? }
 * @returns {string} the calendar file (CRLF line endings, trailing CRLF)
 */
function buildEventCalendar(e) {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//TX Events//Event calendar//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${escapeText(e.uid)}`,
    `DTSTAMP:${utcStamp(e.now || new Date())}`,
    ...(e.updatedAt ? [`LAST-MODIFIED:${utcStamp(e.updatedAt)}`] : []),
    `DTSTART:${utcStamp(e.startsAt)}`,
    `DTEND:${utcStamp(e.endsAt)}`,
    `SUMMARY:${escapeText(e.summary)}`,
    ...(e.location ? [`LOCATION:${escapeText(e.location)}`] : []),
    ...(e.description ? [`DESCRIPTION:${escapeText(e.description)}`] : []),
    ...(e.url ? [`URL:${e.url}`] : []),
    'STATUS:CONFIRMED',
    'TRANSP:OPAQUE',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return `${lines.map(fold).join('\r\n')}\r\n`;
}

module.exports = { buildEventCalendar, escapeText, utcStamp, fold };
