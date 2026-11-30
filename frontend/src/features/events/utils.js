const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const parse = (iso) => { const [y, m, d] = iso.split('-').map(Number); return { y, m: m - 1, d }; };

/** "12–14 Mar 2026", "18 Apr 2026", "30 Apr – 2 May 2026". */
export function formatRange(startIso, endIso) {
  if (!startIso) return '—';
  const a = parse(startIso);
  if (!endIso || endIso === startIso) return `${a.d} ${MONTHS[a.m]} ${a.y}`;
  const b = parse(endIso);
  if (a.y === b.y && a.m === b.m) return `${a.d}–${b.d} ${MONTHS[a.m]} ${a.y}`;
  if (a.y === b.y) return `${a.d} ${MONTHS[a.m]} – ${b.d} ${MONTHS[b.m]} ${a.y}`;
  return `${a.d} ${MONTHS[a.m]} ${a.y} – ${b.d} ${MONTHS[b.m]} ${b.y}`;
}
export const formatDay = (iso) => { const a = parse(iso); return `${a.d} ${MONTHS[a.m]} ${a.y}`; };
export const initialsOf = (name = '') => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || 'EV';
export const slugify = (s = '') => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// Legal notices may be a link or plain text; anything that looks like a link must be https.
const isHttps = (u) => !/^(https?:)?\/\//i.test(u.trim()) || /^https:\/\/\S+/i.test(u.trim());

/** Local date ("YYYY-MM-DD") and time ("HH:MM") of a UTC instant in an IANA time zone. */
export function localParts(iso, tz) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  const p = Object.fromEntries(f.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

/** UTC ISO string for a wall-clock date ("YYYY-MM-DD") and time ("HH:MM") in an IANA time zone. */
export function zonedToUtc(date, time, tz) {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  const wall = Date.UTC(y, m - 1, d, hh, mm);
  let guess = wall;
  for (let i = 0; i < 2; i += 1) {
    const lp = localParts(new Date(guess).toISOString(), tz);
    const [ly, lm, ld] = lp.date.split('-').map(Number);
    const [lh, lmin] = lp.time.split(':').map(Number);
    guess += wall - Date.UTC(ly, lm - 1, ld, lh, lmin);
  }
  return new Date(guess).toISOString();
}

/** "09:00 – 18:00" → ['09:00', '18:00'] (null when it cannot be read). */
export function parseHours(h = '') {
  const m = h.match(/(\d{1,2}):(\d{2})\s*[–-]\s*(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const pad = (n) => String(n).padStart(2, '0');
  return [`${pad(m[1])}:${m[2]}`, `${pad(m[3])}:${m[4]}`];
}

/** "2 h ago", "3 d ago", or a date for older changes. */
export function timeAgo(iso, now = Date.now()) {
  const mins = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  if (mins < 48 * 60) return `${Math.max(1, Math.round(mins / 60))} h ago`;
  const days = Math.round(mins / 1440);
  return days < 30 ? `${days} d ago` : formatDay(new Date(iso).toISOString().slice(0, 10));
}

export function validateBasics(v) {
  const e = {};
  if (!v.nameEn.trim()) e.nameEn = 'Enter the English event name';
  if (!v.nameAr.trim() && v.fallback !== 'ar-en') e.nameAr = 'Enter the Arabic name or set English as fallback language';
  if (!v.type) e.type = 'Choose an event type';
  if (!v.startDate) e.startDate = 'Choose the start date';
  if (!v.endDate) e.endDate = 'Choose the end date';
  else if (v.startDate && v.endDate < v.startDate) e.endDate = `End date must be on or after the start date (${formatDay(v.startDate)})`;
  if (!v.timezone) e.timezone = 'Choose a time zone';
  if (v.shortEn.length > 160) e.shortEn = 'Keep it within 160 characters';
  if (v.slug && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(v.slug)) e.slug = 'Use lowercase letters, digits and dashes only';
  else if (v.slug && v.slug.length < 3) e.slug = 'Use at least 3 characters';
  return e;
}

export function validateLocalization(v) {
  const e = {};
  const url = (key, label) => {
    if (!v[key].trim()) e[key] = `Enter the ${label}`;
    else if (!isHttps(v[key])) e[key] = 'Unsafe or unreachable link — use https:// (EV-005)';
  };
  url('termsEn', 'terms link');
  url('termsAr', 'terms link');
  url('privacyEn', 'privacy link');
  url('privacyAr', 'privacy link');
  return e;
}

export function validateVenue(v) {
  const e = {};
  if (!v.venueName.trim()) e.venueName = 'Enter the main venue name';
  if (!v.city) e.city = 'Choose a city';
  return e;
}
