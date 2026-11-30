// Small adapters shared by the attendees + commerce features: bilingual text, event-time dates, API error helpers.
import { sessionStore } from './api';

/** Pick the English (else Arabic) text of a bilingual `{ en, ar }` object; plain strings pass through. */
export const tx = (v) => (typeof v === 'string' ? v : (v && (v.en || v.ar)) || '');

const tz = () => sessionStore.load()?.event?.timezone || 'Africa/Cairo';
const fmt = (opts) => (iso) => {
  if (!iso) return '–';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '–';
  return new Intl.DateTimeFormat('en-GB', { timeZone: tz(), ...opts }).format(d).replace(',', '');
};
/** "2 Feb" */
export const fmtDay = fmt({ day: 'numeric', month: 'short' });
/** "2 Feb 2026" */
export const fmtDate = fmt({ day: 'numeric', month: 'short', year: 'numeric' });
/** "2 Feb 14:21" */
export const fmtDayTime = fmt({ day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
/** "2 Feb 2026 14:21" */
export const fmtDateTime = fmt({ day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
/** "14:21" */
export const fmtTime = fmt({ hour: '2-digit', minute: '2-digit', hour12: false });

/** "just now", "5 min ago", "2 h ago", "3 d ago", else the date. */
export function ago(iso) {
  if (!iso) return '';
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 14) return `${Math.floor(s / 86400)} d ago`;
  return fmtDate(iso);
}

/** "past_due" → "Past due" */
export const humanize = (v) => (v ? String(v).replace(/[._]/g, ' ').replace(/^\w/, (c) => c.toUpperCase()) : '');

export const isForbidden = (e) => e?.status === 403;
/** 422 VALIDATION_FAILED details → { fieldName: message } (first message per field; `a.b[0].c` keeps the full path). */
export function fieldErrors(e) {
  const out = {};
  if (e?.status === 422 && Array.isArray(e.details)) e.details.forEach((d) => { if (d?.field && !out[d.field]) out[d.field] = d.message; });
  return out;
}
