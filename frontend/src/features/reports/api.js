import { ApiError, http, httpList, source, tokens } from '@/lib/api';
import { formatMoney, formatNumber } from '@/lib/format';
import { recentExports, registrationsMock, reportTiles } from './mock';

const txt = (v) => (typeof v === 'string' ? v : v?.en || v?.ar || '');
const humanise = (k) => String(k).replace(/([A-Z])/g, ' $1').replace(/[_-]+/g, ' ').trim().replace(/^./, (c) => c.toUpperCase());

/** Report kind → hub tile look. */
const TILE = {
  registrations: { icon: 'users', tint: 'navy' },
  purchases: { icon: 'ticket', tint: 'teal' },
  'admissions-scans': { icon: 'scan', tint: 'lime' },
  meetings: { icon: 'link', tint: 'purple' },
  'news-content': { icon: 'file', tint: 'warning' },
  'ai-usage': { icon: 'spark', tint: 'purple' },
};
/** Report kind → export kind (the backend exports orders/scans/…; there is no AI-usage export). */
const EXPORT_KIND = { registrations: 'registrations', purchases: 'orders', 'admissions-scans': 'scans', meetings: 'meetings', 'news-content': 'news' };
const EXPORT_LABEL = { registrations: 'Registrations', orders: 'Orders', scans: 'Scans', attendees: 'Attendees', meetings: 'Meetings', news: 'News' };
const MASK_LABEL = { phone: 'Phone', paymentRef: 'Payment refs' };
const EXPORT_STATUS = { queued: 'Processing', running: 'Processing', ready: 'Ready', failed: 'Failed', expired: 'Expired' };

const reportLink = (kind) => (kind === 'registrations' ? '/reports/registrations' : `/reports/registrations?kind=${kind}`);
const date = (iso) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`));
const dateY = (iso) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`));

function expiresIn(iso) {
  if (!iso) return '—';
  const h = (new Date(iso) - Date.now()) / 3600000;
  if (h <= 0) return 'expired';
  return h < 1 ? `in ${Math.max(1, Math.round(h * 60))} min` : `in ${Math.round(h)} h`;
}

const adaptExport = (e) => ({
  id: e.id,
  name: `${EXPORT_LABEL[e.kind] || humanise(e.kind)} · ${new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(new Date(e.createdAt))}`,
  by: e.requestedBy || '—',
  rows: e.rowCount,
  masked: (e.maskedFields || []).map((f) => MASK_LABEL[f] || humanise(f)).join(', ') || '—',
  status: EXPORT_STATUS[e.status] || humanise(e.status),
  expires: e.status === 'ready' ? expiresIn(e.expiresAt) : '—',
  downloadable: e.status === 'ready',
});

let detailCache = { id: null, data: null };
/** Event detail (permissions + time zone), cached per event: drives the masked-field hint in the export dialog. */
async function eventDetail(eventId) {
  if (detailCache.id !== eventId) detailCache = { id: eventId, data: await http(`/admin/events/${eventId}`).catch(() => null) };
  return detailCache.data;
}

const exportInfo = async (eventId, kind, rows) => {
  const perms = new Set((await eventDetail(eventId))?.permissions || []);
  const masked = [];
  if (!perms.has('team.write')) masked.push('Phone');
  if (kind === 'purchases' && !perms.has('reports.finance')) masked.push('Payment refs');
  return { maskedFields: masked.join(', ') || 'None', rows, exportKind: EXPORT_KIND[kind] || null };
};

function formatTotal(key, v) {
  if (v == null) return '—';
  if (/Minor$/.test(key)) return formatMoney(v);
  if (/Rate$|^conversion$|percent/i.test(key)) return `${v}%`;
  if (/Ms$/.test(key)) return `${formatNumber(v)} ms`;
  return typeof v === 'number' ? formatNumber(v) : String(v);
}

const KPI_STYLE = { started: ['users', 'navy', 'registration_started'], completed: ['check', 'lime', 'registration_completed'], paid: ['ticket', 'teal', 'distinct paid buyers'], refunded: ['x', 'warning', 'distinct refunded buyers'] };

async function adaptReport(eventId, kind, r) {
  const tz = (await eventDetail(eventId))?.timezone || 'Africa/Cairo';
  const period = `${dateY(r.period.from)} – ${dateY(r.period.to)} · all passes · times in ${tz}`;
  const definitions = [...r.definitions.map((d) => `${humanise(d.metric)}: ${d.definition}`), ...(r.deduplication || [])];
  const labels = r.daily.map((d) => date(d.date));

  if (r.kind === 'registrations') {
    return {
      kind, title: txt(r.name), period, definitions, labels,
      kpis: ['started', 'completed', 'paid', 'refunded'].map((k) => ({ key: k, label: humanise(k === 'paid' ? 'paid tickets' : k), value: formatNumber(r.totals[k]), hint: KPI_STYLE[k][2], icon: KPI_STYLE[k][0], tint: KPI_STYLE[k][1] })),
      lines: [
        { name: 'Started', color: '#00b3c9', data: r.daily.map((d) => d.started), dashed: true },
        { name: 'Completed', color: '#0a3f8b', data: r.daily.map((d) => d.completed), area: true },
      ],
      byPass: r.byPass.map((p) => ({ pass: txt(p.name), started: p.started, completed: p.completed, conversion: p.conversion, paid: p.paid })),
      exportInfo: await exportInfo(eventId, kind, r.totals.started),
    };
  }

  // Other reports: the totals become KPI tiles, the first numeric daily columns become the chart.
  const totals = Object.entries(r.totals).filter(([, v]) => v == null || typeof v === 'number');
  const cols = Object.keys(r.daily[0] || {}).filter((k) => k !== 'date');
  const colors = ['#0a3f8b', '#00b3c9', '#5d1777'];
  const icons = ['users', 'ticket', 'check', 'spark'];
  return {
    kind, title: txt(r.name), period: period.replace('all passes · ', ''), definitions, labels,
    kpis: totals.slice(0, 8).map(([k, v], i) => ({ key: k, label: humanise(k), value: formatTotal(k, v), icon: icons[i % icons.length], tint: ['navy', 'teal', 'lime', 'purple'][i % 4] })),
    lines: cols.slice(0, 3).map((c, i) => ({ name: humanise(c.replace(/Minor$/, '')), color: colors[i], data: r.daily.map((d) => (/Minor$/.test(c) ? d[c] / 100 : d[c])), area: i === 0, dashed: i > 0 })),
    byPass: null,
    exportInfo: await exportInfo(eventId, kind, null),
  };
}

async function download(eventId, id) {
  const res = await fetch(`/v1/admin/events/${eventId}/exports/${id}/download`, { headers: { authorization: `Bearer ${tokens.get()}` } });
  if (!res.ok) throw new ApiError(res.status, await res.json().catch(() => null));
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') || '')?.[1] || `export-${id}.csv`;
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const reportsApi = {
  hub: source({
    mock: { tiles: reportTiles, exports: recentExports },
    api: async (eventId) => {
      const [hub, exp] = await Promise.all([http(`/admin/events/${eventId}/reports`), httpList(`/admin/events/${eventId}/exports`, { query: { pageSize: 5 } })]);
      return {
        tiles: hub.reports.map((r) => ({ key: r.kind, title: txt(r.name), text: txt(r.description), ...(TILE[r.kind] || { icon: 'file', tint: 'navy' }), to: reportLink(r.kind), available: r.available, requiresFinance: r.requiresFinance })),
        exports: exp.items.map(adaptExport),
      };
    },
  }),
  /** One report by kind (registrations by default); same shape for every kind. */
  report: source({
    mock: () => ({
      ...registrationsMock, kind: 'registrations', title: 'Registrations',
      lines: [
        { name: 'Started', color: '#00b3c9', data: registrationsMock.started, dashed: true },
        { name: 'Completed', color: '#0a3f8b', data: registrationsMock.completed, area: true },
      ],
      exportInfo: { ...registrationsMock.exportInfo, exportKind: 'registrations' },
    }),
    api: async (eventId, kind = 'registrations') => adaptReport(eventId, kind, await http(`/admin/events/${eventId}/reports/${kind}`)),
  }),
  /**
   * Requests an export, waits until the file is built and downloads it. Mock resolves with a queued job.
   * `kind` is the export kind (registrations, orders, scans, meetings, news). Only CSV exists on the backend.
   */
  export: source({
    mock: (eventId, kind, format) => ({ kind, format, status: 'queued' }),
    api: async (eventId, kind) => {
      let rec = await http(`/admin/events/${eventId}/exports`, { method: 'POST', body: { kind, params: {} } });
      for (let i = 0; i < 20 && ['queued', 'running'].includes(rec.status); i += 1) {
        await sleep(700);
        rec = await http(`/admin/events/${eventId}/exports/${rec.id}`);
      }
      if (rec.status === 'failed') throw new Error(rec.error || 'The export failed');
      if (rec.status === 'ready') await download(eventId, rec.id);
      return rec;
    },
  }),
  download: source({ mock: () => null, api: download }),
};
