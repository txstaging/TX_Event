import { http, httpList, source, sessionStore } from '@/lib/api';
import { eventsSeed, detailsExtra } from './mock';
import { formatRange, initialsOf, slugify, localParts, zonedToUtc, parseHours, timeAgo } from './utils';
import { COUNTRY_OF_CITY, currencyLabel, tzLabel, typeLabel } from './constants';

// In-memory state used only by the demo (mock) data source.
let db = eventsSeed.map((e) => ({ ...e }));

const sync = (e) => ({ ...e, dates: formatRange(e.startDate, e.endDate), venue: `${e.venueName} · ${e.city}`, initials: initialsOf(e.name), slug: e.slug || slugify(e.name) });

// ─────────────────────────── real backend ───────────────────────────
const cap = (s = '') => s.charAt(0).toUpperCase() + s.slice(1);
const langCode = (l) => ({ en: 'EN', ar: 'AR' }[l] || l.toUpperCase());
const ROLE_LABELS = { owner: 'Organizer owner', event_manager: 'Event manager', finance: 'Registration / finance', gate_staff: 'Gate staff', room_staff: 'Room staff' };
const roleLabel = (r) => ROLE_LABELS[r] || cap(String(r || '').replace(/_/g, ' '));
const text = (v) => (v && (v.en || v.ar)) || '';

/** fallback mode of the form ← backend default/fallback languages */
const fallbackOf = (e) => (e.fallbackLanguage === e.defaultLanguage ? 'none' : e.defaultLanguage === 'ar' ? 'ar-en' : 'en-ar');
const fallbackToLangs = (mode, current) => {
  if (mode === 'ar-en') return { defaultLanguage: 'ar', fallbackLanguage: 'en' };
  if (mode === 'en-ar') return { defaultLanguage: 'en', fallbackLanguage: 'ar' };
  return { defaultLanguage: current || 'en', fallbackLanguage: current || 'en' };
};

/** Backend event → the flat shape the pages use. `raw` keeps the backend record (for diffing on update). */
export function adaptEvent(raw) {
  const tz = raw.timezone;
  const a = localParts(raw.startsAt, tz);
  const b = localParts(raw.endsAt, tz);
  const days = Math.round((new Date(b.date) - new Date(a.date)) / 86400000) + 1;
  const name = text(raw.name);
  const summary = raw.venueSummary || '';
  const suffix = raw.city ? ` · ${raw.city}` : '';
  const venueName = suffix && summary.endsWith(suffix) ? summary.slice(0, -suffix.length) : summary === raw.city ? '' : summary;
  const st = raw.settings || {};
  const legal = raw.legalNotices || {};
  const langs = (raw.languages || []).map(langCode).join(' · ');
  const reg = raw.registrations;
  return {
    id: raw.id, raw, name, nameEn: raw.name?.en || '', nameAr: raw.name?.ar || '', initials: initialsOf(name), slug: raw.slug,
    type: raw.type, typeLabel: typeLabel(raw.type), kind: `${typeLabel(raw.type)}${days > 1 ? ` · ${days} days` : ''}`,
    startDate: a.date, endDate: b.date, dates: formatRange(a.date, b.date),
    hours: st.dailyHours || `${a.time} – ${b.time}`,
    timezone: tz, timezoneLabel: tzLabel(tz), city: raw.city || '', venueName, venue: [venueName, raw.city].filter(Boolean).join(' · ') || '—',
    languages: langs || '—', status: cap(raw.status), org: raw.organization?.name || sessionStore.load()?.memberships?.[0]?.org || '',
    registered: reg ? reg.completed : null, capacity: reg ? reg.capacity : raw.registrationCapacity,
    shortEn: raw.shortDescription?.en || '', shortAr: raw.shortDescription?.ar || '',
    contentLanguages: st.contentLanguages || ((raw.languages || []).length === 1 ? (raw.languages[0] === 'ar' ? 'Arabic only' : 'English only') : 'English, Arabic'),
    fallback: fallbackOf(raw), defaultLanguage: raw.defaultLanguage, currency: raw.currency, currencyLabel: currencyLabel(raw.currency),
    dateFormat: st.dateFormat || '12 Mar 2026 · 24-hour',
    termsEn: legal.terms?.en || '', termsAr: legal.terms?.ar || '', privacyEn: legal.privacy?.en || '', privacyAr: legal.privacy?.ar || '',
    logoUrl: raw.logoUrl, coverImageUrl: raw.coverImageUrl, appIconUrl: raw.appIconUrl, version: raw.version,
  };
}

const i18n = (en, ar) => ({ ...(en ? { en } : {}), ...(ar ? { ar } : {}) });

/** Form values → backend body (same builder for create and update). `base` = the raw event when updating. */
function toBody(v, base) {
  const tz = v.timezone;
  const [from, to] = parseHours(v.hours) || ['00:00', '23:59'];
  const body = {
    name: { ...(base?.name || {}), ...i18n(v.nameEn.trim(), v.nameAr.trim()) },
    shortDescription: { ...(base?.shortDescription || {}), ...i18n(v.shortEn.trim(), v.shortAr.trim()) },
    type: v.type, timezone: tz, currency: v.currency,
    startsAt: zonedToUtc(v.startDate, from, tz), endsAt: zonedToUtc(v.endDate, to, tz),
    ...fallbackToLangs(v.fallback, base?.defaultLanguage),
    legalNotices: { ...(base?.legalNotices || {}), terms: i18n(v.termsEn.trim(), v.termsAr.trim()), privacy: i18n(v.privacyEn.trim(), v.privacyAr.trim()) },
    settings: { ...(base?.settings || {}), dailyHours: v.hours, dateFormat: v.dateFormat, contentLanguages: v.contentLanguages },
  };
  if (v.slug.trim()) body.slug = v.slug.trim();
  if (v.city) { body.city = v.city; body.country = COUNTRY_OF_CITY[v.city] || base?.country || undefined; }
  if (v.venueName.trim() || v.city) body.venueSummary = [v.venueName.trim(), v.city].filter(Boolean).join(' · ');
  return body;
}

const stable = (v) => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));

/** Only the keys that really changed (the backend locks identity fields once an event is live). */
function diffBody(body, raw) {
  const out = {};
  for (const [k, val] of Object.entries(body)) {
    if (val === undefined) continue;
    const old = raw[k];
    const same = (k === 'startsAt' || k === 'endsAt') ? new Date(old).getTime() === new Date(val).getTime() : stable(old) === stable(val);
    if (!same) out[k] = val;
  }
  return out;
}

const adaptVersion = (v) => ({
  v: `v${v.version}`, by: `${v.publishedBy || v.editedBy || 'System'} · ${timeAgo(v.createdAt)}`, at: v.createdAt,
  status: v.state === 'published' ? 'Published' : undefined, note: v.state === 'published' ? undefined : (v.note || 'Draft edit'), detail: v.state === 'published' ? (v.note || '') : '',
});

async function createReal(values) {
  const raw = await http('/admin/events', { method: 'POST', body: toBody(values) });
  const problems = [];
  // Step 2 of the wizard (main venue + tracks) lives in their own endpoints.
  if (values.venueName.trim()) {
    try {
      await http(`/admin/events/${raw.id}/venues`, { method: 'POST', body: { name: { en: values.venueName.trim() }, city: values.city || null, floors: Math.max(1, Number(values.floors) || 1), status: 'published' } });
    } catch (e) { problems.push(`venue (${e.message})`); }
  }
  const tracks = values.tracks.split(',').map((t) => t.trim()).filter(Boolean);
  for (const [i, t] of tracks.entries()) {
    try { await http(`/admin/events/${raw.id}/tracks`, { method: 'POST', body: { name: { en: t }, sortOrder: i } }); } catch (e) { problems.push(`track “${t}” (${e.message})`); }
  }
  return { ...adaptEvent({ ...raw, languages: [] }), problems };
}

async function getReal(id) {
  const [raw, versions, team] = await Promise.all([
    http(`/admin/events/${id}`),
    http(`/admin/events/${id}/versions`).catch(() => null),
    http(`/admin/events/${id}/team`).catch(() => null),
  ]);
  const src = versions || raw.versionHistory || [];
  const latest = src.find((v) => v.state === 'published');
  return {
    ...adaptEvent({ ...raw, languages: [...new Set(['en', 'ar'].filter((l) => raw.name?.[l] || raw.description?.[l]))] }),
    permissions: raw.permissions || [],
    published: latest ? `Published v${latest.version} by ${latest.publishedBy || latest.editedBy || 'system'}, ${timeAgo(latest.createdAt)}` : 'Not published yet',
    readiness: raw.readiness,
    venues: (raw.venues || []).map((x) => ({ name: text(x.name), meta: [x.city, `${x.floors} ${x.floors === 1 ? 'floor' : 'floors'}`, `${x.zones} ${x.zones === 1 ? 'zone' : 'zones'}`, `${x.rooms} ${x.rooms === 1 ? 'room' : 'rooms'}`].filter(Boolean).join(' · '), status: cap(x.status) })),
    versions: src.map(adaptVersion),
    team: team ? team.map((m) => ({ initials: initialsOf(m.fullName), name: m.fullName, role: roleLabel(m.role) })) : null,
  };
}

export const eventsApi = {
  /** → { items, meta, statusCounts } (server-side search / filters / pagination). */
  list: source({
    mock: ({ empty } = {}) => ({ items: empty ? [] : db, meta: { page: 1, pageSize: 100, total: empty ? 0 : db.length }, statusCounts: null }),
    api: async ({ page, pageSize, q, status, city, dates } = {}) => {
      const now = new Date().toISOString();
      const res = await httpList('/admin/events', { query: {
        page, pageSize, q: q?.trim() || undefined, status: status && status !== 'All' ? status.toLowerCase() : undefined, city: city || undefined,
        from: dates === 'upcoming' ? now : undefined, to: dates === 'past' ? now : undefined,
      } });
      const sc = res.statusCounts || {};
      return {
        items: res.items.map((e) => adaptEvent(e)), meta: res.meta,
        statusCounts: { All: sc.all ?? res.meta?.total ?? 0, Draft: sc.draft || 0, Published: sc.published || 0, Open: sc.open || 0, Closed: sc.closed || 0, Archived: sc.archived || 0 },
      };
    },
  }),
  get: source({
    mock: (id) => { const e = db.find((x) => x.id === id); if (!e) throw new Error('Event not found'); return { ...e, ...detailsExtra, timezoneLabel: e.timezone, permissions: ['events.write', 'events.status'], readiness: null }; },
    api: getReal,
  }),
  create: source({
    mock: (values) => {
      const e = sync({ ...values, id: `evt-${slugify(values.nameEn)}-${Date.now().toString(36)}`, name: values.nameEn, status: 'Draft', registered: null, capacity: null, languages: 'EN · AR', kind: values.type, typeLabel: values.type });
      db = [e, ...db];
      return e;
    },
    api: createReal,
  }),
  update: source({
    mock: (id, values) => { db = db.map((e) => (e.id === id ? sync({ ...e, ...values, name: values.nameEn ?? e.name }) : e)); return db.find((e) => e.id === id); },
    api: async (id, values, current) => {
      const raw = current?.raw || await http(`/admin/events/${id}`);
      const patch = diffBody(toBody(values, raw), raw);
      const before = toFormValues(current || adaptEvent({ ...raw, languages: [] }));
      if (['hours', 'dateFormat', 'contentLanguages'].every((k) => before[k] === values[k])) delete patch.settings;
      if (!Object.keys(patch).length) return adaptEvent({ ...raw, languages: [] });
      return adaptEvent({ ...(await http(`/admin/events/${id}`, { method: 'PATCH', body: patch })), languages: [] });
    },
  }),
  setStatus: source({
    mock: (id, status) => { db = db.map((e) => (e.id === id ? { ...e, status } : e)); return db.find((e) => e.id === id); },
    api: (id, status) => http(`/admin/events/${id}/status`, { method: 'POST', body: { to: status.toLowerCase() } }),
  }),
};

/** Map an event record to the flat form values used by the create/edit forms. */
export const toFormValues = (e) => ({
  nameEn: e.nameEn ?? e.name, nameAr: e.nameAr || '', type: e.type || '', org: e.org, shortEn: e.shortEn || '', shortAr: e.shortAr || '',
  startDate: e.startDate, endDate: e.endDate, timezone: e.timezone, hours: e.hours || '', slug: e.slug || '',
  venueName: e.venueName || '', city: e.city || '', floors: String(e.floors ?? ''), tracks: e.tracks || '',
  contentLanguages: e.contentLanguages, fallback: e.fallback, currency: e.currency, dateFormat: e.dateFormat,
  termsEn: e.termsEn, termsAr: e.termsAr, privacyEn: e.privacyEn, privacyAr: e.privacyAr,
});

export const emptyFormValues = () => ({
  nameEn: '', nameAr: '', type: '', org: sessionStore.load()?.memberships?.[0]?.org || 'Transformix Events', shortEn: '', shortAr: '', startDate: '', endDate: '', timezone: 'Africa/Cairo', hours: '09:00 – 18:00', slug: '',
  venueName: '', city: '', floors: '1', tracks: '',
  contentLanguages: 'English, Arabic', fallback: 'none', currency: 'EGP', dateFormat: '12 Mar 2026 · 24-hour',
  termsEn: '', termsAr: '', privacyEn: '', privacyAr: '',
});
