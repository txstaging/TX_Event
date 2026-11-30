import { http, httpList, source, adminPath, sessionStore } from '@/lib/api';
import { dateTimeIn, timeAgo, timeIn } from '@/lib/datetime';
import { teamMock, rolesMock, auditMock, settingsMock } from './mock';

const page = (items, { page: p = 1, pageSize = 5 } = {}) => items.slice((p - 1) * pageSize, p * pageSize);

// ───────────────────────── real-backend adapters ─────────────────────────
/** UI role label ↔ backend role key. */
export const ROLE_KEYS = { 'Organizer owner': 'owner', 'Event manager / editor': 'event_manager', 'Registration / finance': 'finance', 'Gate / room staff': 'gate_staff' };
const ROLE_LABELS = Object.fromEntries(Object.entries(ROLE_KEYS).map(([l, k]) => [k, l]));
export const roleLabel = (k) => ROLE_LABELS[k] || String(k || '').replace(/_/g, ' ');
/** Extra permissions offered in the create dialog (UI key → backend key). */
export const EXTRA_KEYS = { create: 'content_create', emergency: 'emergency_publishing', supervisor: 'supervisor' };
const EXTRA_BADGES = {
  supervisor: { label: 'Supervisor', tone: 'neutral' },
  emergency_publishing: { label: 'Emergency Publishing', tone: 'neutral' },
  finance_access: { label: 'Finance access', tone: 'neutral' },
  content_create: { label: 'Create events (delegated)', tone: 'neutral' },
};

const eventTz = () => sessionStore.load()?.event?.timezone || 'Africa/Cairo';
const me = () => sessionStore.load()?.user?.id;

function adaptMember(m) {
  const own = m.roles.find((r) => !r.orgWide) || m.roles[0];
  const orgWide = m.roles.some((r) => r.orgWide);
  const isOwner = m.roles.some((r) => r.role === 'owner');
  const badges = isOwner ? [{ label: 'All permissions', tone: 'navy' }] : m.permissions.map((p) => EXTRA_BADGES[p] || { label: p.replace(/_/g, ' '), tone: 'neutral' });
  return {
    id: m.userId, name: m.fullName, email: m.email, status: m.status, role: roleLabel(m.role), roleKey: m.role,
    extra: badges.length ? { list: badges } : { label: 'No extra permissions', none: true },
    permissions: m.permissions, assignmentId: own?.assignmentId, orgWide, isOwner, isSelf: m.userId === me(),
    other: String(m.otherEvents ?? 0), last: m.lastActiveAt ? timeAgo(m.lastActiveAt) : '—',
  };
}

/** Group the flat permission list into one row per module with the actions each role may do. */
function adaptMatrix(m) {
  const MODULES = { events: 'Events', content: 'Content (agenda, speakers, partners)', passes: 'Passes', forms: 'Registration forms', orders: 'Orders', refunds: 'Refunds', tickets: 'Tickets', quotas: 'Ticket quotas', attendees: 'Attendees', checkin: 'Check-in', devices: 'Scanner devices', news: 'News & Editorial', ai: 'AI Copilot', matching: 'Matchmaking', notifications: 'Notifications', reports: 'Reports', exports: 'Exports', audit: 'Audit log', team: 'Team & roles', supervisor: 'Extra permissions', settings: 'Settings' };
  const groups = new Map();
  m.permissions.forEach((p) => {
    const [mod, ...rest] = p.permission.split('.');
    groups.set(mod, [...(groups.get(mod) || []), { action: rest.join(' ') || 'access', roles: p.roles }]);
  });
  const cols = m.roles;
  const rows = [...groups.entries()].map(([mod, perms]) => [
    MODULES[mod] || mod,
    ...cols.map((r) => {
      const allowed = perms.filter((x) => x.roles.includes(r)).map((x) => x.action);
      if (!allowed.length) return '—';
      return allowed.length === perms.length && perms.length > 1 ? 'Full' : allowed.join(' · ');
    }),
  ]);
  const extras = m.extraPermissions || [];
  return {
    columns: cols.map((r) => roleLabel(r)),
    rows,
    extras: extras.map((e) => ({ name: e.name.replace(/_/g, ' '), grants: e.grants })),
    supervisor: rolesMock.supervisor, // GAP: descriptive copy only — the API returns the grants, not the wording
  };
}

const RESULT = { success: 'Success', denied: 'Denied (403)', failed: 'Failed' };
const humanize = (a = '') => { const t = a.replace(/[._]/g, ' ').replace(/\+/g, ' + '); return t.charAt(0).toUpperCase() + t.slice(1); };

function adaptAudit(a) {
  const tz = eventTz();
  const obj = (a.objectLabel || a.objectId || a.objectType || '—').replace(/\/v1\/admin\/events\/[0-9a-f-]{36}/, '');
  return {
    id: a.id, time: timeIn(a.at, tz), actor: a.actor || 'System', actorFull: `${a.actor || 'System'}${a.actorRole ? ` · ${roleLabel(a.actorRole)}` : ''}`,
    action: humanize(a.action), actionKey: a.action, object: obj, objectFull: `${a.objectType || ''}${a.objectLabel ? ` · ${a.objectLabel}` : ''}${a.reason ? ` — ${a.reason}` : ''}` || obj,
    change: a.reason || 'No change', result: RESULT[a.result] || a.result, when: dateTimeIn(a.at, tz), cid: a.correlationId || '—', at: a.at,
  };
}

const flat = (o) => (o && typeof o === 'object' && !Array.isArray(o) ? o : {});
function describeChange(before, after) {
  if (Array.isArray(before) || Array.isArray(after)) return `${before ? JSON.stringify(before) : '—'} → ${after ? JSON.stringify(after) : '—'}`;
  const b = flat(before); const a = flat(after);
  const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])].filter((k) => JSON.stringify(b[k]) !== JSON.stringify(a[k]));
  if (!keys.length) return null;
  const show = (v) => (v === undefined || v === null ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v));
  return keys.slice(0, 6).map((k) => `${k}: ${show(b[k])} → ${show(a[k])}`).join('; ');
}

const LANG = { 'en|ar': 'English, Arabic', 'ar|en': 'Arabic, English', 'en|en': 'English only', 'ar|ar': 'Arabic only' };
const LANG_REV = Object.fromEntries(Object.entries(LANG).map(([k, v]) => [v, k.split('|')]));
// The session does not carry the organization id; the current event does.
const orgId = async () => (await http(adminPath())).organizationId;

function adaptSettings(o) {
  const d = o.defaults || {};
  const key = `${d.language || 'en'}|${d.fallbackLanguage || 'ar'}`;
  return {
    nameEn: o.name || '', nameAr: o.nameAr || '',
    languages: LANG[key] || 'English, Arabic', timezone: d.timezone || 'Africa/Cairo', currency: d.currency || 'EGP',
    options: {
      languages: Object.values(LANG),
      timezone: settingsMock.options.timezone.map((l) => ({ value: l.split(' ')[0], label: l })),
      currency: settingsMock.options.currency,
    },
  };
}

export const adminApi = {
  /** → { total, rows } (the backend lists the whole event team; paging is done here). */
  team: source({
    mock: ({ q, role, ...pg } = {}) => {
      let rows = teamMock.items;
      if (q) rows = rows.filter((r) => r.name.toLowerCase().includes(q.toLowerCase()));
      if (role) rows = rows.filter((r) => r.role === role);
      return { total: q || role ? rows.length : teamMock.total, rows: page(rows, pg) };
    },
    api: async ({ q, role, ...pg } = {}) => {
      const list = await http(adminPath('/team'), { query: { q: q?.trim() || undefined, role: role ? ROLE_KEYS[role] : undefined } });
      const rows = list.map(adaptMember);
      return { total: rows.length, rows: page(rows, pg) };
    },
  }),
  createMember: source({
    mock: (body) => Promise.resolve({ ok: true, body }),
    api: (f) => http(adminPath('/team'), { method: 'POST', body: { fullName: f.fullName.trim(), email: f.email.trim(), role: ROLE_KEYS[f.role], permissions: f.extras.map((k) => EXTRA_KEYS[k]) } }),
  }),
  grantSupervisor: source({
    mock: (m) => Promise.resolve({ ok: true, id: m.id }),
    api: (m) => http(adminPath(`/team/${m.id}`), { method: 'PATCH', body: { permissions: [...new Set([...m.permissions, 'supervisor'])], assignmentId: m.assignmentId } }),
  }),
  changeRole: source({
    mock: (m) => Promise.resolve({ ok: true, id: m.id }),
    api: (m, role) => http(adminPath(`/team/${m.id}`), { method: 'PATCH', body: { role: ROLE_KEYS[role], assignmentId: m.assignmentId } }),
  }),
  removeMember: source({
    mock: (m) => Promise.resolve({ ok: true, id: m.id }),
    api: (m) => http(adminPath(`/team/${m.id}`), { method: 'DELETE' }),
  }),
  roles: source({ mock: rolesMock, api: async () => adaptMatrix(await http(adminPath('/roles/matrix'))) }),
  /** → { total, rows } server-side filtered + paginated. */
  audit: source({
    mock: ({ q, action, ...pg } = {}) => {
      let rows = auditMock.items;
      if (q) rows = rows.filter((r) => `${r.actor} ${r.object} ${r.id}`.toLowerCase().includes(q.toLowerCase()));
      if (action) rows = rows.filter((r) => r.action === action);
      return { total: q || action ? rows.length : auditMock.total, rows: page(rows, pg), actions: [...new Set(auditMock.items.map((r) => r.action))] };
    },
    api: async ({ q, action, actor, range, page: p, pageSize } = {}) => {
      const days = { today: 0, '7d': 7, '30d': 30 }[range];
      let from;
      if (days !== undefined) { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - days); from = d.toISOString(); }
      const res = await httpList(adminPath('/audit'), { query: { q: q?.trim() || undefined, action: action || undefined, actor: actor || undefined, from, page: p, pageSize } });
      return { total: res.meta?.total ?? res.items.length, rows: res.items.map(adaptAudit) };
    },
  }),
  /** Distinct actions and actors seen in the latest entries — used to fill the filter lists. */
  auditFilters: source({
    mock: () => ({ actions: [...new Set(auditMock.items.map((r) => r.action))], actors: [] }),
    api: async () => {
      const res = await httpList(adminPath('/audit'), { query: { pageSize: 100 } });
      const rows = res.items;
      return { actions: [...new Set(rows.map((r) => r.action))].sort().map((a) => ({ value: a, label: humanize(a) })), actors: [...new Set(rows.map((r) => r.actor).filter(Boolean))].sort() };
    },
  }),
  auditEntry: source({
    mock: (r) => Promise.resolve(r),
    api: async (r) => {
      const d = await http(adminPath(`/audit/${r.id}`));
      return { ...r, change: describeChange(d.before, d.after) || r.change, ip: d.ip };
    },
  }),
  settings: source({ mock: settingsMock, api: async () => adaptSettings(await http(`/organizations/${await orgId()}`)) }),
  saveSettings: source({
    mock: () => Promise.resolve({ ok: true }),
    api: async (f) => {
      const [language, fallbackLanguage] = LANG_REV[f.languages] || ['en', 'ar'];
      return http(`/organizations/${await orgId()}`, { method: 'PATCH', body: { name: f.nameEn.trim(), nameAr: f.nameAr.trim() || null, defaults: { language, fallbackLanguage, timezone: f.timezone, currency: f.currency } } });
    },
  }),
};
