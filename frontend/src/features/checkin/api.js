import { http, httpList, source } from '@/lib/api';
import { eventInfo, clockMinutes, clockSeconds, txt } from '@/lib/eventInfo';
import { devicesMock, overviewMock, scansMock, syncMock } from './mock';

// ── mock mode: in-memory state so mutations are visible in the UI ─────────────────────────────
const state = { devices: devicesMock.map((d) => ({ ...d })), conflicts: syncMock.conflicts.map((c) => ({ ...c })), scans: scansMock.map((s) => ({ ...s })) };
const later = (fn) => new Promise((resolve) => setTimeout(() => resolve(fn()), 250));

// ── adapters: backend shape -> shape the pages render ─────────────────────────────────────────
/** backend decision code <-> key used by the pages (`decisions` in mock.js). */
const CODE_TO_KEY = { valid_entry: 'admitted', wrong_zone: 'wrongZone', unknown_ticket: 'unknown', wrong_event: 'wrongEvent', quota_reached: 'quotaReached', not_active: 'notActive' };
const KEY_TO_CODE = Object.fromEntries(Object.entries(CODE_TO_KEY).map(([c, k]) => [k, c]));
const keyOf = (code) => CODE_TO_KEY[code] || code;
export const decisionCode = (key) => KEY_TO_CODE[key] || key;

const ZONE_STATUS = { active: 'Live', offline: 'Offline', needs_attention: 'Needs attention', no_devices: 'No devices' };
const DEVICE_STATUS = { active: 'Online', offline: 'Offline', needs_attention: 'Needs attention', unassigned: 'Not assigned', revoked: 'Revoked' };

const dayOf = (info, now = new Date()) => {
  if (!info.startsAt || !info.endsAt) return '';
  const start = new Date(info.startsAt); const end = new Date(info.endsAt);
  if (now < start) return 'Not started yet · ';
  if (now > end) return 'Ended · ';
  const total = Math.max(1, Math.round((end - start) / 86400000));
  return `Day ${Math.min(total, Math.floor((now - start) / 86400000) + 1)} of ${total} · `;
};

async function overview(eventId) {
  const [d, info] = await Promise.all([http(`/admin/events/${eventId}/checkin/overview`), eventInfo(eventId)]);
  const tz = info.timezone;
  const n = (v) => v.toLocaleString('en-US');
  const hint = d.admissions.activeTickets === 1 ? 'of 1 active ticket' : `of ${n(d.admissions.activeTickets)} active tickets`;
  return {
    updated: clockMinutes(new Date().toISOString(), tz),
    day: dayOf(info),
    kpis: [
      { key: 'adm', label: 'Admissions', value: n(d.admissions.admitted), icon: 'users', tint: 'lime', badge: { tone: 'success', text: `${Math.round(d.admissions.percent)}%` }, hint },
      { key: 'scans', label: 'Scans', value: n(d.totalScans), icon: 'scan', tint: 'navy', hint: 'online + synced offline' },
      { key: 'denied', label: 'Denied', value: n(d.denied), icon: 'x', tint: 'warning', badge: d.totalScans ? { tone: d.denied ? 'error' : 'success', text: `${Math.round((d.denied / d.totalScans) * 1000) / 10}%` } : undefined, hint: 'see decision codes' },
      { key: 'conf', label: 'Conflicts to review', value: String(d.openConflicts), icon: 'wifi', tint: 'purple', badge: d.openConflicts ? { tone: 'warning', text: 'Review' } : undefined, hint: d.openConflicts ? 'offline scans need a decision' : 'none open' },
    ],
    codes: d.byDecision.map((r) => ({ key: keyOf(r.decision), count: r.count, last: clockMinutes(r.lastAt, tz) })),
    zones: [
      ...d.byZone.map((z) => ({ zone: `${txt(z.name)} · ${z.code}`, admitted: z.admitted, devices: z.devices, status: ZONE_STATUS[z.status] || z.status })),
      ...d.bySession.map((z) => ({ zone: z.title, admitted: z.admitted, devices: z.devices, status: ZONE_STATUS[z.status] || z.status })),
    ],
    attention: d.devicesNeedingAttention.map((a) => ({
      id: a.id, tone: 'warning', to: a.queuedCount ? '/check-in/sync' : '/check-in/devices', action: a.queuedCount ? 'Resolve' : 'View',
      text: [a.label, a.offlineMinutes != null ? `offline ${a.offlineMinutes} min` : 'never seen', a.queuedCount ? `${a.queuedCount} scans queued locally` : null, a.bundleExpiring && a.bundleExpiresAt ? `bundle expires ${clockMinutes(a.bundleExpiresAt, tz)}` : null].filter(Boolean).join(' · '),
    })),
  };
}

function adaptScan(c, tz) {
  return {
    id: c.id, time: clockSeconds(c.scannedAt, tz), ticket: c.ticketCode || '—', attendee: c.attendee || '—', zone: c.zone ? txt(c.zone.name) : '—',
    device: c.device ? c.device.label : '—', actor: c.actor || '—', decision: keyOf(c.decision), official: c.official, overrideOfId: c.overrideOfId, note: c.overrideReason,
    source: c.source === 'offline_synced' ? 'Offline · synced' : 'Online',
  };
}

async function scans(eventId, query = {}) {
  const { decision, source: src, ...rest } = query;
  const [res, info] = await Promise.all([
    httpList(`/admin/events/${eventId}/checkin/scans`, { query: { ...rest, decision: decision ? decisionCode(decision) : undefined, source: src ? { Online: 'online', Offline: 'offline_synced' }[src] : undefined } }),
    eventInfo(eventId),
  ]);
  return { items: res.items.map((c) => adaptScan(c, info.timezone)), meta: res.meta };
}

async function zones(eventId) {
  const d = await http(`/admin/events/${eventId}/checkin/overview`);
  return d.byZone.map((z) => ({ id: z.zoneId, name: `${txt(z.name)} · ${z.code}`, label: txt(z.name) }));
}

async function devices(eventId) {
  const [d, info] = await Promise.all([http(`/admin/events/${eventId}/devices`), eventInfo(eventId)]);
  return d.devices.map((x) => {
    let bundle = null;
    if (x.bundle.expiresAt && x.status !== 'revoked') {
      bundle = x.bundle.minutesLeft != null && x.bundle.minutesLeft <= 0 ? { tone: 'error', text: 'Expired' }
        : x.bundle.expiring ? { tone: 'warning', text: `Expires in ${x.bundle.minutesLeft} min` } : { tone: 'success', text: `Valid until ${clockMinutes(x.bundle.expiresAt, info.timezone)}` };
    }
    return {
      id: x.id, label: x.label, zoneId: x.zone?.id || '', zone: x.zone ? `${txt(x.zone.name)} · ${x.zone.code}` : x.session ? x.session.title : null,
      staffId: x.staff?.id || '', staff: x.staff?.fullName || null, bundle, queued: x.status === 'unassigned' || x.status === 'revoked' ? null : x.queuedCount,
      offlineMinutes: x.offlineMinutes, status: DEVICE_STATUS[x.displayStatus] || x.displayStatus, revoked: x.status === 'revoked',
    };
  });
}

/** Gate staff of this event (for the assignment dialog). Empty when the signed-in role may not read the team. */
async function staff(eventId) {
  try {
    const team = await http(`/admin/events/${eventId}/team`);
    return team.filter((u) => u.roles.some((r) => r.role === 'gate_staff')).map((u) => ({ id: u.userId, name: u.fullName }));
  } catch { return []; }
}

const CONFLICT_TEXT = { double_admission: 'Same ticket admitted on two offline devices', revoked_offline: 'Scanned offline after ticket was revoked', refunded_offline: 'Scanned offline after refund' };

async function sync(eventId) {
  const [c, b, info] = await Promise.all([
    httpList(`/admin/events/${eventId}/checkin/conflicts`, { query: { status: 'open', pageSize: 100 } }),
    httpList(`/admin/events/${eventId}/checkin/sync-batches`, { query: { pageSize: 20 } }),
    eventInfo(eventId),
  ]);
  const tz = info.timezone;
  return {
    conflicts: c.items.map((x) => ({
      id: x.id, ticket: x.ticketCode || '—', text: CONFLICT_TEXT[x.type] || x.type,
      devices: x.devices.map((d) => d.label || '—').join(', ') || '—', times: (x.originalTimes || []).map((t) => clockMinutes(t, tz)).join(' · ') || '—', status: 'Open',
    })),
    batches: b.items.map((x) => {
      const r = x.result || {};
      const parts = [r.admitted && `${r.admitted} admitted`, r.conflicts && `${r.conflicts} conflict${r.conflicts > 1 ? 's' : ''}`, r.denied && `${r.denied} denied`].filter(Boolean);
      return { id: String(x.batchNumber), device: x.device?.label || '—', scans: x.scanCount, received: clockMinutes(x.receivedAt, tz), result: parts.join(' · ') || '—' };
    }),
  };
}

const MOCK_ZONES = ['Main entrance · Z1', 'Investor lounge', 'Workshop Lab 1', 'Startup tent'];

export const checkinApi = {
  overview: source({ mock: overviewMock, api: overview }),
  /** query: { q, decision (page key), zoneId, source ('Online'|'Offline'), page, pageSize } → { items, meta } */
  scans: source({ mock: (_e, q = {}) => ({ items: state.scans.map((s) => ({ ...s })).filter((s) => !q.decision || s.decision === q.decision), meta: null }), api: scans }),
  zones: source({ mock: () => MOCK_ZONES.map((n) => ({ id: n, name: n, label: n })), api: zones }),
  staff: source({ mock: () => ['Gate staff 02', 'Gate staff 05', 'Gate staff 06', 'Gate staff 07', 'Gate staff 11'].map((n) => ({ id: n, name: n })), api: staff }),
  devices: source({ mock: () => state.devices.map((d) => ({ ...d, label: d.id, zoneId: d.zone || '', staffId: d.staff || '' })), api: devices }),
  sync: source({ mock: () => ({ conflicts: state.conflicts.map((c) => ({ ...c })), batches: syncMock.batches }), api: sync }),
  /** form: { id? (device uuid → edit), label, zoneId, staffId } */
  assignDevice: source({
    mock: (_e, { label, zoneId, staffId }) => later(() => {
      let d = state.devices.find((x) => x.id === label);
      if (!d) { d = { id: label, queued: 0 }; state.devices.push(d); }
      Object.assign(d, { zone: zoneId, staff: staffId || null, status: 'Online', bundle: { tone: 'success', text: 'Valid until 16:00' }, queued: d.queued || 0 });
      return d;
    }),
    api: (eventId, { id, label, zoneId, staffId }) => {
      const body = { label, zoneId: zoneId || null, staffUserId: staffId || null };
      return id ? http(`/admin/events/${eventId}/devices/${id}`, { method: 'PATCH', body }) : http(`/admin/events/${eventId}/devices`, { method: 'POST', body });
    },
  }),
  overrideScan: source({
    mock: (_e, { id, reason }) => later(() => { const s = state.scans.find((x) => x.id === id); if (s) Object.assign(s, { decision: 'admitted', note: reason }); return s; }),
    api: (eventId, { id, reason }) => http(`/admin/events/${eventId}/scans/${id}/override`, { method: 'POST', body: { reason } }),
  }),
  /** resolution: 'accepted' | 'rejected' | 'dismissed' */
  resolveConflict: source({
    mock: (_e, id) => later(() => { state.conflicts = state.conflicts.filter((c) => c.id !== id); return true; }),
    api: (eventId, id, { resolution, note }) => http(`/admin/events/${eventId}/checkin/conflicts/${id}/resolve`, { method: 'POST', body: { resolution, note: note || null } }),
  }),
};
