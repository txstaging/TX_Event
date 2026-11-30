'use strict';

/**
 * Pure scheduling helpers: local-date bucketing in the event timezone and overlap detection (AG-001, AG-005).
 */
const localDate = (d, timeZone) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(d));

/** Every local calendar date the event spans, e.g. ['2026-12-20', '2026-12-21']. */
function eventDays(event) {
  const days = [];
  const last = localDate(event.endsAt, event.timezone);
  for (let t = new Date(event.startsAt).getTime(); ; t += 86_400_000) {
    const day = localDate(t, event.timezone);
    if (!days.includes(day)) days.push(day);
    if (day >= last || days.length > 60) break;
  }
  return days;
}

const overlaps = (a, b) => new Date(a.startsAt) < new Date(b.endsAt) && new Date(a.endsAt) > new Date(b.startsAt);

/**
 * Overlap errors of `target` against `others` (cancelled sessions are ignored by the caller).
 * `speakersOf(sessionId)` -> array of speaker ids.
 */
function findOverlaps(target, others, speakersOf) {
  const mine = new Set(target.speakerIds);
  const errors = [];
  for (const o of others) {
    if (o.id === target.id || !overlaps(target, o)) continue;
    const ref = { sessionId: o.id, title: o.title, startsAt: o.startsAt, endsAt: o.endsAt };
    if (target.roomId && o.roomId === target.roomId) errors.push({ code: 'ROOM_OVERLAP', message: 'Another session uses this room at the same time', roomId: o.roomId, ...ref });
    for (const sp of speakersOf(o.id)) {
      if (mine.has(sp)) errors.push({ code: 'SPEAKER_OVERLAP', message: 'A speaker is already booked in an overlapping session', speakerId: sp, ...ref });
    }
  }
  return errors;
}

/** Escape LIKE wildcards in user input. */
const likePattern = (q) => `%${String(q).replace(/[\%_]/g, '\$&')}%`;

module.exports = { localDate, eventDays, overlaps, findOverlaps, likePattern };
