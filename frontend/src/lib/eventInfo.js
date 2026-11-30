import { http } from '@/lib/api';

// Event time zone + dates (cached per event) and display helpers for times shown in the EVENT's time zone.
const cache = new Map();
export function eventInfo(eventId) {
  if (!cache.has(eventId)) {
    const p = http(`/admin/events/${eventId}`)
      .then((e) => ({ timezone: e.timezone || 'Africa/Cairo', startsAt: e.startsAt, endsAt: e.endsAt }))
      .catch(() => { cache.delete(eventId); return { timezone: 'Africa/Cairo', startsAt: null, endsAt: null }; });
    cache.set(eventId, p);
  }
  return cache.get(eventId);
}

const fmt = (iso, timeZone, opts) => (iso ? new Intl.DateTimeFormat('en-GB', { timeZone, ...opts }).format(new Date(iso)) : '—');
/** '14:31:08' */
export const clockSeconds = (iso, tz) => fmt(iso, tz, { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
/** '14:31' */
export const clockMinutes = (iso, tz) => fmt(iso, tz, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** '12 Mar 20:00' */
export const stamp = (iso, tz) => (iso ? `${fmt(iso, tz, { day: 'numeric', month: 'short' })} ${clockMinutes(iso, tz)}` : '—');
/** First available language of a bilingual { en, ar } value (or a plain string). */
export const txt = (v) => (v && typeof v === 'object' ? v.en || v.ar || '' : v || '');
