import { http, httpList, source } from '@/lib/api';
import { eventInfo, stamp, txt } from '@/lib/eventInfo';
import { deliveryMock, messagesMock } from './mock';

// ── mock mode ─────────────────────────────────────────────────────────────────────────────────
const messages = messagesMock.map((m) => ({ ...m }));
const later = (fn) => new Promise((resolve) => setTimeout(() => resolve(fn()), 300));

// ── adapters: backend shape -> shape the pages render ─────────────────────────────────────────
const STATUS = { draft: 'Draft', scheduled: 'Scheduled', sending: 'Sending', sent: 'Sent', cancelled: 'Cancelled', failed: 'Needs attention' };
const CHANNEL = { push: 'Push', email: 'Email', sms: 'SMS' };
const SEGMENT = { marketing_consent: 'Marketing consent', networking_consent: 'Networking consent' };
const channelLabel = (list = []) => list.map((c, i) => (i ? (CHANNEL[c] || c).toLowerCase() : CHANNEL[c] || c)).join(' + ');
const n = (v) => Number(v || 0).toLocaleString('en-US');

function audienceLabel(a = {}, passNames = new Map()) {
  const parts = [];
  if (a.passTypeIds?.length) parts.push(`Pass: ${a.passTypeIds.map((id) => passNames.get(id) || 'Unknown pass').join(', ')}`);
  if (a.segment) parts.push(SEGMENT[a.segment] || a.segment);
  if (!parts.length) parts.push(a.userIds ? 'Specific attendees' : 'All attendees');
  if (a.operational) parts.push('operational');
  return parts.join(' · ');
}

const sentWhen = (m, tz) => (m.sentAt ? stamp(m.sentAt, tz) : m.scheduledAt && m.status === 'scheduled' ? stamp(m.scheduledAt, tz) : m.trigger ? 'automatic' : '—');

function adaptRow(m, tz, passNames) {
  const auto = m.kind === 'system';
  const failed = m.stats?.failed || 0;
  const attention = !auto && failed > 0;
  return {
    id: m.id, kind: auto ? 'automatic' : 'announcement', needsAttention: attention,
    title: txt(m.title) || '(untitled)', channel: channelLabel(m.channels), channels: m.channels,
    audience: auto ? (m.trigger ? String(m.trigger).replace(/_/g, ' ') : 'System') : audienceLabel(m.audience, passNames),
    recipients: m.recipientCount, status: auto ? 'Active' : (STATUS[m.status] || m.status), rawStatus: m.status,
    delivered: m.deliveredPct == null ? null : Math.round(m.deliveredPct), failed, queued: m.stats?.queued || 0, when: sentWhen(m, tz),
  };
}

async function passNames(eventId) {
  try { return new Map((await http(`/admin/events/${eventId}/passes`)).map((p) => [p.id, txt(p.name)])); } catch { return new Map(); }
}

async function list(eventId, query = {}) {
  const [info, names] = await Promise.all([eventInfo(eventId), passNames(eventId)]);
  const out = [];
  for (let page = 1; page <= 10; page += 1) {
    const res = await httpList(`/admin/events/${eventId}/notifications`, { query: { ...query, page, pageSize: 100 } });
    out.push(...res.items);
    if (page >= (res.meta?.totalPages || 1)) break;
  }
  return out.map((m) => adaptRow(m, info.timezone, names));
}

async function get(eventId, id) {
  const [m, info, names] = await Promise.all([http(`/admin/events/${eventId}/notifications/${id}`), eventInfo(eventId), passNames(eventId)]);
  const tz = info.timezone;
  const t = m.stats;
  const when = m.sentAt ? `Sent ${stamp(m.sentAt, tz)}` : m.status === 'scheduled' ? `Scheduled for ${stamp(m.scheduledAt, tz)}` : m.status === 'cancelled' ? `Cancelled ${stamp(m.cancelledAt, tz)}` : 'Not sent yet';
  const sentOf = (c) => c.delivered + c.queued + c.failed;
  return {
    id: m.id, rawStatus: m.status, title: txt(m.title) || '(untitled)', body: m.body,
    meta: `${when} · ${channelLabel(m.channels)} · ${n(m.recipientCount)} recipients · ${audienceLabel(m.audience, names)}`,
    status: STATUS[m.status] || m.status, delivered: n(t.delivered), queued: n(t.queued), failed: n(t.failed), suppressed: n(t.suppressed),
    suppressedReasons: Object.entries(m.suppressedReasons || {}).map(([k, v]) => ({ reason: String(k).replace(/_/g, ' '), count: v })),
    channels: Object.entries(m.perChannel).map(([c, v]) => ({ channel: CHANNEL[c] || c, sent: n(sentOf(v)), delivered: n(v.delivered), failed: n(v.failed), suppressed: n(v.suppressed) })),
  };
}

/** Audience / channels from the compose form → backend audience body. */
const audienceBody = ({ passTypeId, segment, operational }) => ({
  all: !passTypeId && !segment,
  ...(passTypeId ? { passTypeIds: [passTypeId] } : {}),
  segment: segment || null,
  ...(operational ? { operational: true } : {}),
});
const composeBody = (v, scheduledAt) => ({
  title: { en: v.titleEn.trim(), ar: v.titleAr.trim() },
  body: { en: v.bodyEn.trim(), ar: v.bodyAr.trim() },
  channels: v.channels,
  audience: audienceBody(v),
  ...(scheduledAt ? { scheduledAt } : {}),
});

/** NOTE: `mode`: 'draft' | 'send' | 'schedule'. `draftId` re-uses a draft saved by an earlier failed attempt. */
async function create(eventId, v, mode, when, draftId) {
  const base = `/admin/events/${eventId}/notifications`;
  const body = composeBody(v);
  const saved = draftId ? await http(`${base}/${draftId}`, { method: 'PATCH', body }) : await http(base, { method: 'POST', body });
  if (mode === 'draft') return { id: saved.id, status: 'Draft' };
  try {
    if (mode === 'send') { const r = await http(`${base}/${saved.id}/send`, { method: 'POST' }); return { id: saved.id, status: 'Sent', recipients: r.recipientCount }; }
    const r = await http(`${base}/${saved.id}/schedule`, { method: 'POST', body: { scheduledAt: new Date(when).toISOString() } });
    return { id: saved.id, status: 'Scheduled', recipients: r.recipientCount };
  } catch (err) { err.draftId = saved.id; throw err; }
}

export const notificationsApi = {
  /** query: { channel: 'push'|'email', status: 'draft,sent…' } – all pages are loaded; the page filters by tab / search. */
  list: source({ mock: () => messages.map((m) => ({ ...m })), api: list }),
  get: source({
    mock: (_eventId, id) => deliveryMock[id] || { ...deliveryMock.n1, ...(messages.find((m) => m.id === id) && { title: messages.find((m) => m.id === id).title }) },
    api: get,
  }),
  /** Passes selectable as audience: [{ id, name }]. */
  passes: source({
    mock: () => ['Engage', 'Business', 'Investor', 'Speaker'].map((name) => ({ id: name, name })),
    api: async (eventId) => [...(await passNames(eventId))].map(([id, name]) => ({ id, name })),
  }),
  /** Recipient counts after consent and duplicate filters. */
  preview: source({
    mock: (_e, { channels }) => ({ matching: 412, withoutConsent: 62, duplicatesRemoved: 0, willReceive: channels.length ? 350 : 0 }),
    api: (eventId, v) => http(`/admin/events/${eventId}/notifications/preview-recipients`, { method: 'POST', body: { audience: audienceBody(v), channels: v.channels } }),
  }),
  create: source({
    mock: (eventId, payload, mode, when) => later(() => {
      const status = { draft: 'Draft', send: 'Sending', schedule: 'Scheduled' }[mode];
      const msg = { id: `n${messages.length + 10}`, kind: 'announcement', title: payload.titleEn, channel: payload.channels.join(' + '), audience: payload.segment || 'All attendees', recipients: payload.recipients, status, delivered: null, when: when || (mode === 'send' ? 'now' : '—') };
      messages.unshift(msg);
      return msg;
    }),
    api: create,
  }),
  send: source({ mock: () => later(() => true), api: (eventId, id) => http(`/admin/events/${eventId}/notifications/${id}/send`, { method: 'POST' }) }),
  cancel: source({ mock: () => later(() => true), api: (eventId, id) => http(`/admin/events/${eventId}/notifications/${id}/cancel`, { method: 'POST' }) }),
};
