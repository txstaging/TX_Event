import { http, source, sessionStore } from '@/lib/api';
import { formatMoney, formatNumber } from '@/lib/format';
import { dashboardMock } from './mock';

const txt = (v) => (typeof v === 'string' ? v : v?.en || v?.ar || '');
const STATUS_LABEL = { draft: 'Draft', published: 'Published', open: 'Open', closed: 'Closed', archived: 'Archived' };
const SCAN_COLORS = { valid_entry: '#15803d', duplicate: '#f5a524', wrong_zone: '#5d1777', wrong_event: '#5d1777', revoked: '#00b3c9', quota_exceeded: '#00b3c9' };
const SCAN_LABELS = { valid_entry: 'Valid entry', duplicate: 'Duplicate', wrong_zone: 'Wrong zone', wrong_event: 'Wrong event', revoked: 'Revoked', quota_exceeded: 'Quota exceeded' };
const humanise = (k) => { const t = String(k).replace(/[._]+/g, ' ').trim(); return t.charAt(0).toUpperCase() + t.slice(1); };

const fmt = (iso, tz, opts) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, ...opts }).format(new Date(iso));
const dayLabel = (isoDate) => fmt(`${isoDate}T12:00:00Z`, 'UTC', { day: 'numeric', month: 'short' });
const initialsOf = (name) => String(name || 'System').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || 'SY';
const sum = (rows, key) => rows.reduce((n, r) => n + (r[key] || 0), 0);

function ago(iso, now) {
  const m = Math.max(0, Math.round((now - new Date(iso)) / 60000));
  if (m < 1) return 'now';
  if (m < 60) return `${m} min`;
  if (m < 1440) return `${Math.round(m / 60)} h`;
  return `${Math.round(m / 1440)} d`;
}

function delta(d) {
  if (!d || d.deltaPct == null) return { text: d && d.current ? 'new' : '–', tone: 'flat' };
  return { text: `${d.deltaPct > 0 ? '+' : ''}${d.deltaPct}%`, tone: d.deltaPct > 0 ? 'up' : d.deltaPct < 0 ? 'down' : 'flat' };
}

function eventDay(ev, now) {
  const start = new Date(ev.startsAt); const end = new Date(ev.endsAt);
  if (now < start) { const d = Math.ceil((start - now) / 86400000); return `Starts in ${d} day${d === 1 ? '' : 's'}`; }
  const total = Math.max(1, Math.round((end - start) / 86400000));
  if (now > end) return 'Ended';
  return `Day ${Math.min(total, Math.floor((now - start) / 86400000) + 1)} of ${total}`;
}

function adapt(d, detail, now = new Date()) {
  const tz = detail?.timezone || 'Africa/Cairo';
  const ev = d.event;
  const k = d.kpis;
  const user = sessionStore.load()?.user;
  const offset = (fmt(ev.startsAt, tz, { timeZoneName: 'shortOffset', hour: 'numeric' }).match(/GMT[+-]?\d*/) || [''])[0];
  const full = { day: 'numeric', month: 'short', year: 'numeric' };
  const sameDay = fmt(ev.startsAt, tz, full) === fmt(ev.endsAt, tz, full);
  const dates = sameDay ? fmt(ev.startsAt, tz, full) : `${fmt(ev.startsAt, tz, { day: 'numeric' })}–${fmt(ev.endsAt, tz, full)}`;
  const status = STATUS_LABEL[ev.status] || humanise(ev.status);
  const meet = d.series.meetings;

  return {
    greeting: { name: (user?.name || '').split(' ')[0] || 'there', eventLine: `${txt(ev.name)} · ${eventDay(ev, now)} · updated ${fmt(d.generatedAt, tz, { hour: '2-digit', minute: '2-digit', hour12: false })}` },
    event: {
      id: ev.id, name: txt(ev.name), status,
      dates: [dates, detail?.venueSummary, offset, detail?.languages && detail.languages.map((l) => l.toUpperCase()).join(' / ')].filter(Boolean).join(' · '),
      day: eventDay(ev, now), sales: ev.status === 'open' ? 'On sale' : 'Not on sale',
      // GAP: AI Copilot / Matchmaking on-off flags are not part of the event or dashboard payload, so the hero shows capacity and time zone instead.
      capacity: detail?.registrationCapacity ? formatNumber(detail.registrationCapacity) : '—',
      timezone: tz,
    },
    kpis: [
      { key: 'registrations', label: 'Registrations', value: formatNumber(k.registrations.total), delta: delta(k.registrations), hint: `${formatNumber(k.registrations.current)} in last 7 days${k.registrations.capacity ? ` · cap ${formatNumber(k.registrations.capacity)}` : ''}`, icon: 'users1', tint: 'navy' },
      { key: 'purchases', label: 'Purchases', value: formatNumber(k.purchases.current), delta: delta(k.purchases), hint: k.purchases.revenue ? `paid orders, 7 days · ${formatMoney(k.purchases.revenue.current, k.purchases.revenueCurrency)}` : 'paid orders, last 7 days', icon: 'cart', tint: 'teal' },
      { key: 'admissions', label: 'Admissions', value: formatNumber(k.admissions.admitted), delta: { text: `${k.admissions.percent}%`, tone: 'flat' }, hint: `of ${formatNumber(k.admissions.activeTickets)} active tickets`, icon: 'door', tint: 'navy' },
      { key: 'scans', label: 'Scans', value: formatNumber(k.scans.current), delta: { text: `${formatNumber(k.scans.denied.current)} denied`, tone: k.scans.denied.current ? 'down' : 'flat' }, hint: 'all attempts · last 7 days', icon: 'scan1', tint: 'purple' },
      { key: 'meetings', label: 'Meeting conversion', value: `${k.meetingConversion.percent}%`, delta: { text: `${k.meetingConversion.confirmed.current} / ${k.meetingConversion.requested.current}`, tone: 'flat' }, hint: 'accepted ÷ requested · 7 days', icon: 'link1', tint: 'navy' },
      { key: 'content', label: 'Content activity', value: formatNumber(k.contentActivity.current), delta: delta(k.contentActivity), hint: 'news views, clicks and saves', icon: 'eye', tint: 'teal' },
    ],
    sales: {
      labels: d.series.registrations.map((r) => dayLabel(r.date)),
      registrations: d.series.registrations.map((r) => r.count),
      tickets: d.series.sales.map((r) => r.count),
    },
    scans: {
      segments: d.scansByDecision.map((s) => ({ name: SCAN_LABELS[s.decision] || humanise(s.decision), value: s.count, color: SCAN_COLORS[s.decision] || '#6b7280' })),
      // GAP: offline devices / queued scans / conflicts are not part of the dashboard payload (check-in module only).
      note: null,
    },
    sessions: d.nextSessions.map((s, i) => {
      const live = new Date(s.startsAt) <= now && new Date(s.endsAt) > now;
      return { id: s.id, time: fmt(s.startsAt, tz, { hour: '2-digit', minute: '2-digit', hour12: false }), title: txt(s.title), room: txt(s.room) || '—', used: s.booked || 0, cap: s.capacity || 0, status: live ? 'Live' : i === 0 ? 'Next' : 'Scheduled' };
    }),
    quickActions: dashboardMock.quickActions,
    meetings: {
      conversion: k.meetingConversion.percent,
      // GAP: declined / cancelled counts are not in the dashboard payload (only in the meetings report).
      totals: [{ label: 'Requested', value: sum(meet, 'requested') }, { label: 'Accepted', value: sum(meet, 'confirmed') }],
      bars: meet.slice(-8).map((m) => ({ label: dayLabel(m.date), value: m.requested })),
    },
    activity: d.recentActivity.map((a) => ({
      id: a.id, who: a.actor || 'System', initials: initialsOf(a.actor),
      text: String(a.text).replace(/^[^·]*·\s*/, '').replace(/^./, (c) => c.toLowerCase()), ago: ago(a.at, now),
    })),
  };
}

export const dashboardApi = {
  get: source({
    mock: dashboardMock,
    api: async (eventId) => {
      const [d, detail] = await Promise.all([http(`/admin/events/${eventId}/dashboard`), http(`/admin/events/${eventId}`).catch(() => null)]);
      return adapt(d, detail);
    },
  }),
};
