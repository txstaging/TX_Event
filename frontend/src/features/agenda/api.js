import { http, httpList, adminPath, source } from '@/lib/api';
import { localDate, localTime, zonedToIso, dayLabel, dayShort } from '@/lib/tz';
import { DAYS, store, findConflicts } from './mock';

// The pages work with a flat, display-ready shape (see mock.js). Everything below translates the backend shape to it
// and the page's form values back into request bodies.

const text = (v) => (v && typeof v === 'object' ? v.en || v.ar || '' : v || '');
const RULE_LABEL = { first_come: 'First-come', booking_required: 'Booking required', invite_only: 'Invite only' };
const RULE_TONE = { first_come: 'neutral', booking_required: 'warning', invite_only: 'success' };
export const BOOKING_RULES = Object.entries(RULE_LABEL).map(([value, label]) => ({ value, label }));
const SPEAKER_ROLE = { speaker: 'Speaker', mentor: 'Mentor', investor: 'Investor', jury: 'Jury', moderator: 'Moderator' };
const STATUS = { published: 'Published', draft: 'Draft', cancelled: 'Cancelled' };
/** 'main_stage' -> 'Main stage' (access groups are free keys on the backend). */
export const accessLabel = (g) => (g ? g.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) : 'All passes');

let zoneFor = null; let zonePromise = null;
/** The event's time zone (cached per event). */
function eventZone() {
  const path = adminPath();
  if (zoneFor !== path) { zoneFor = path; zonePromise = http(path).then((e) => e.timezone || 'Africa/Cairo').catch(() => 'Africa/Cairo'); }
  return zonePromise;
}

/** Backend session (list or detail shape) -> page shape. */
function adaptSession(s, tz, ctx = {}) {
  const speakerList = (s.speakers || []).map((sp) => ({ speakerId: sp.speakerId || sp.id, role: sp.role, name: text(sp.fullName) || '—', roleLabel: SPEAKER_ROLE[sp.role] || sp.role }));
  const names = speakerList.map((x) => x.name);
  const trackId = s.trackId ?? s.track?.id ?? null;
  const typeId = s.sessionTypeId ?? s.type?.id ?? null;
  return {
    id: s.id, title: text(s.title), titleEn: s.title?.en || '', titleAr: s.title?.ar || '', description: text(s.description),
    day: localDate(s.startsAt, tz), start: localTime(s.startsAt, tz), end: localTime(s.endsAt, tz),
    roomId: s.roomId ?? s.room?.id ?? '', trackId: trackId || '', typeId: typeId || '',
    track: s.track ? text(s.track.name) : ctx.tracks?.find((t) => t.id === trackId)?.name || '',
    type: s.type ? text(s.type.name) : ctx.types?.find((t) => t.id === typeId)?.name || '',
    speakers: names.length ? (names.length > 2 ? String(names.length) : names.join(', ')) : '—', speakerNames: names.join(' '), speakerList,
    capacity: s.capacity ?? null, booked: s.bookedCount ?? 0, capLabel: s.capacity == null ? 'Open' : undefined,
    access: accessLabel(s.accessGroup), accessGroup: s.accessGroup || '', bookingRule: s.bookingRule,
    status: STATUS[s.status] || s.status, note: s.capacity ? `${s.capacity.toLocaleString('en-US')} seats` : '',
    version: s.version, updatedAt: s.updatedAt, saved: s.savedBy,
  };
}

const adaptReference = (ref) => ({
  tracks: ref.tracks.map((t) => ({ id: t.id, name: text(t.name), color: t.color, sessions: t.sessions })),
  rooms: ref.rooms.map((r) => ({
    id: r.id, name: text(r.name), track: null, sessions: r.sessions,
    zone: r.zone ? `${r.zone.floor || r.floor || ''} · ${r.zone.code}`.replace(/^ · /, '') : (r.floor || '—'),
    cap: r.capacity != null ? r.capacity.toLocaleString('en-US') : '—',
  })),
  types: ref.sessionTypes.map((t) => ({ id: t.id, key: t.key, name: text(t.name), rule: RULE_LABEL[t.defaultBookingRule] || t.defaultBookingRule, tone: RULE_TONE[t.defaultBookingRule] || 'neutral', sessions: t.sessions })),
});

/** Every session of the event (the console works on the whole schedule: grid, conflicts, filters). */
async function allSessions() {
  const q = (page) => httpList(adminPath('/sessions'), { query: { pageSize: 200, page } });
  const first = await q(1);
  let items = first.items;
  for (let p = 2; p <= (first.meta?.totalPages || 1); p += 1) items = items.concat((await q(p)).items);
  return items;
}

async function overviewApi() {
  const [tz, ref, grid, list] = await Promise.all([eventZone(), http(adminPath('/agenda/reference')), http(adminPath('/agenda/grid')), allSessions()]);
  const refs = adaptReference(ref);
  const sessions = list.map((s) => adaptSession(s, tz, refs));
  const live = sessions.filter((s) => s.status !== 'Cancelled');
  return {
    ...refs, timezone: tz, summary: grid.summary,
    days: grid.days.map((d) => ({ value: d, date: dayShort(d), label: dayLabel(d) })),
    sessions: sessions.map((s) => ({ ...s, conflicts: s.status === 'Cancelled' ? [] : findConflicts(s, live) })),
  };
}

const snap = () => {
  const { sessions, rooms, tracks, types } = store.get();
  return {
    sessions: sessions.map((s) => ({ ...s, trackId: tracks.find((t) => t.name === s.track)?.id || "", typeId: types.find((t) => t.name === s.type)?.id || "", conflicts: findConflicts(s, sessions) })), rooms, tracks, types, days: DAYS, timezone: 'Africa/Cairo',
    summary: `${sessions.length} sessions · ${tracks.length} tracks · ${rooms.length} rooms`,
  };
};

/** Form values -> request body. */
function sessionBody(f, tz) {
  return {
    title: { en: f.title.trim() || null, ar: f.titleAr?.trim() || null },
    startsAt: zonedToIso(f.day, f.start, tz), endsAt: zonedToIso(f.day, f.end, tz),
    trackId: f.trackId || null, roomId: f.roomId || null, sessionTypeId: f.typeId || null,
    capacity: f.capacity === '' || f.capacity == null ? null : Number(f.capacity),
    bookingRule: f.bookingRule || undefined, accessGroup: f.accessGroup || null,
    speakers: (f.speakerList || []).map((x) => ({ speakerId: x.speakerId, role: x.role || 'speaker' })),
  };
}

export const agendaApi = {
  overview: source({ mock: snap, api: overviewApi }),

  getSession: source({
    mock: (id) => snap().sessions.find((s) => s.id === id) || null,
    api: async (id) => { const [tz, s] = await Promise.all([eventZone(), http(adminPath(`/sessions/${id}`))]); return adaptSession(s, tz); },
  }),

  ruleChanges: source({ mock: () => [], api: (id) => http(adminPath(`/sessions/${id}/rule-changes`)) }),

  /** Create or update a session (`publish` also publishes it). Resolves with the saved id. */
  saveSession: source({
    mock: (s) => { const st = store.get(); const id = s.id || `s${Date.now()}`; store.saveSession({ ...s, id, track: st.tracks.find((t) => t.id === s.trackId)?.name || '', type: st.types.find((t) => t.id === s.typeId)?.name || '', access: accessLabel(s.accessGroup) }); return { id }; },
    api: async (f, { publish = false } = {}) => {
      const body = sessionBody(f, await eventZone());
      const saved = f.id ? await http(adminPath(`/sessions/${f.id}`), { method: 'PATCH', body }) : await http(adminPath('/sessions'), { method: 'POST', body });
      if (publish && saved.status !== 'published') await http(adminPath(`/sessions/${saved.id}/publish`), { method: 'POST' });
      return { id: saved.id };
    },
  }),

  removeSession: source({ mock: (id) => { store.removeSession(id); }, api: (id) => http(adminPath(`/sessions/${id}`), { method: 'DELETE' }) }),
  unpublishSession: source({ mock: () => null, api: (id) => http(adminPath(`/sessions/${id}/unpublish`), { method: 'POST' }) }),
  cancelSession: source({ mock: () => null, api: (id, reason) => http(adminPath(`/sessions/${id}/cancel`), { method: 'POST', body: { reason } }) }),

  /** Published speakers that can be attached to a session. */
  speakerOptions: source({
    mock: () => [],
    api: async () => {
      const { items } = await httpList(adminPath('/speakers'), { query: { status: 'published', pageSize: 200 } });
      return items.map((s) => ({ speakerId: s.id, name: text(s.fullName), role: s.role, roleLabel: SPEAKER_ROLE[s.role] || s.role, sub: [text(s.title), s.company].filter(Boolean).join(', ') }));
    },
  }),

  // ── reference data (AG-02) ───────────────────────────────
  venues: source({ mock: () => [], api: async () => (await http(adminPath('/venues'))).map((v) => ({ id: v.id, name: text(v.name) })) }),
  zones: source({ mock: () => [], api: async (venueId) => (await http(adminPath('/zones'), { query: { venueId } })).map((z) => ({ id: z.id, name: `${z.code} · ${text(z.name)}` })) }),
  add: source({
    mock: (kind, item) => { store.add(kind, item); return item; },
    api: async (kind, v) => {
      const name = { en: v.name.trim() || null, ar: v.nameAr?.trim() || null };
      if (kind === 'tracks') return http(adminPath('/tracks'), { method: 'POST', body: { name } });
      if (kind === 'rooms') return http(adminPath('/rooms'), { method: 'POST', body: { name, venueId: v.venueId, zoneId: v.zoneId || null, capacity: v.capacity ? Number(v.capacity) : null } });
      const key = (v.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || `type_${Date.now()}`).slice(0, 40);
      return http(adminPath('/session-types'), { method: 'POST', body: { key, name, defaultBookingRule: v.rule || 'first_come' } });
    },
  }),
};
