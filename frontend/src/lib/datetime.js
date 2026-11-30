// Shared date/time display helpers for the admin screens (all inputs are UTC ISO strings).
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2 h ago", "3 d ago"; an older instant becomes a date like "5 Oct 2026". */
export function timeAgo(iso, now = Date.now()) {
  if (!iso) return '—';
  const mins = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60000));
  if (mins < 1) return 'now';
  if (mins < 60) return `${mins} min`;
  if (mins < 48 * 60) return `${Math.max(1, Math.round(mins / 60))} h`;
  const days = Math.round(mins / 1440);
  return days < 30 ? `${days} d` : dateIn(iso);
}

const parts = (iso, tz, opts) => Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hourCycle: 'h23', ...opts }).formatToParts(new Date(iso)).map((p) => [p.type, p.value]));

/** "12 Mar 2026" in a time zone (default UTC). */
export function dateIn(iso, tz = 'UTC') {
  const p = parts(iso, tz, { day: 'numeric', month: 'short', year: 'numeric' });
  return `${p.day} ${p.month} ${p.year}`;
}
/** "14:40" in a time zone. */
export function timeIn(iso, tz = 'UTC') {
  const p = parts(iso, tz, { hour: '2-digit', minute: '2-digit' });
  return `${p.hour}:${p.minute}`;
}
/** "12 Mar 2026 14:40:12" in a time zone. */
export function dateTimeIn(iso, tz = 'UTC') {
  const p = parts(iso, tz, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  return `${p.day} ${p.month} ${p.year} ${p.hour}:${p.minute}:${p.second}`;
}
/** "12–14 Mar 2026", "30 Apr – 2 May 2026" between two instants, in a time zone. */
export function rangeIn(startIso, endIso, tz = 'UTC') {
  const a = parts(startIso, tz, { day: 'numeric', month: 'numeric', year: 'numeric' });
  const b = parts(endIso, tz, { day: 'numeric', month: 'numeric', year: 'numeric' });
  const m = (x) => MONTHS[Number(x.month) - 1];
  if (a.day === b.day && a.month === b.month && a.year === b.year) return `${Number(a.day)} ${m(a)} ${a.year}`;
  if (a.year === b.year && a.month === b.month) return `${Number(a.day)}–${Number(b.day)} ${m(a)} ${a.year}`;
  if (a.year === b.year) return `${Number(a.day)} ${m(a)} – ${Number(b.day)} ${m(b)} ${a.year}`;
  return `${Number(a.day)} ${m(a)} ${a.year} – ${Number(b.day)} ${m(b)} ${b.year}`;
}
