// Time-zone helpers for screens that show/edit times in the EVENT's time zone (ISO UTC <-> 'YYYY-MM-DD' + 'HH:MM').

const fmtCache = new Map();
const parts = (d, timeZone) => {
  let f = fmtCache.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    fmtCache.set(timeZone, f);
  }
  return Object.fromEntries(f.formatToParts(new Date(d)).map((p) => [p.type, p.value]));
};

/** 'YYYY-MM-DD' of an instant in the given time zone. */
export const localDate = (iso, timeZone) => { const p = parts(iso, timeZone); return `${p.year}-${p.month}-${p.day}`; };
/** 'HH:MM' of an instant in the given time zone. */
export const localTime = (iso, timeZone) => { const p = parts(iso, timeZone); return `${p.hour}:${p.minute}`; };

/** The UTC ISO string of a wall-clock date ('YYYY-MM-DD') + time ('HH:MM') in the given time zone. */
export function zonedToIso(date, time, timeZone) {
  const [y, mo, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  let guess = wall;
  for (let i = 0; i < 2; i += 1) { // converge across DST offsets
    const p = parts(guess, timeZone);
    const shown = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
    guess += wall - shown;
  }
  return new Date(guess).toISOString();
}

/** 'Fri 25 Dec' style label for a 'YYYY-MM-DD' calendar day. */
export function dayLabel(date) {
  const [y, m, d] = date.split('-').map(Number);
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(Date.UTC(y, m - 1, d))).replace(',', '');
}
export function dayShort(date) {
  const [y, m, d] = date.split('-').map(Number);
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' }).format(new Date(Date.UTC(y, m - 1, d)));
}

/** '4 min ago' / '2 h ago' / '3 d ago' / '25 Nov 2026'. */
export function timeAgo(iso, now = Date.now()) {
  if (!iso) return '—';
  const s = Math.max(0, (now - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} d ago`;
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso));
}
