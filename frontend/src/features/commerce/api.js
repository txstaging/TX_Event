import { adminPath, http, httpList, newIdempotencyKey, source } from '@/lib/api';
import { ago, fmtDateTime, fmtDay, fmtDayTime, humanize, tx } from '@/lib/txAdapt';
import { formatMoney } from '@/lib/format';
import { passTypesMock, matrixMock, passDetailMock, ordersMock, ORDERS_TOTAL, refundsMock } from './mock';

// ── enum maps (backend lowercase snake_case ⇄ the labels the screens show) ───────────────────────────
const PASS_STATUS = { draft: 'Draft', on_sale: 'On sale', paused: 'Paused', sold_out: 'Sold out', archived: 'Archived' };
export const PASS_STATUS_OPTIONS = Object.entries(PASS_STATUS).map(([value, label]) => ({ value, label }));
const PASS_STATUS_FILTER = Object.fromEntries(Object.entries(PASS_STATUS).map(([k, v]) => [v, k]));
const ORDER_STATUS = { pending: 'Pending', paid: 'Paid', failed: 'Failed', cancelled: 'Cancelled', refunded: 'Refunded', partially_refunded: 'Partially refunded' };
export const ORDER_STATUS_LABELS = Object.values(ORDER_STATUS);
const ORDER_STATUS_FILTER = Object.fromEntries(Object.entries(ORDER_STATUS).map(([k, v]) => [v, k]));
const TICKET_STATUS = { pending: 'Pending', active: 'Active', checked_in: 'Checked in', refunded: 'Refunded', revoked: 'Revoked', expired: 'Expired' };
const ATTEMPT_STATUS = { initiated: 'Pending', settled: 'Paid', failed: 'Failed' };
const REFUND_STATUS = { awaiting_approval: 'Awaiting approval', gateway_pending: 'Gateway pending', refunded: 'Refunded', rejected: 'Rejected', failed: 'Failed' };
export const REFUND_STATUS_LABELS = Object.values(REFUND_STATUS);
const REFUND_STATUS_FILTER = Object.fromEntries(Object.entries(REFUND_STATUS).map(([k, v]) => [v, k]));
const REFUND_STEP = { owner_approval: 'Owner approval', gateway: 'Gateway', done: 'Completed' };
const ACCESS_CELL = { included: 'y', booking_required: 'b', waitlisted: 'b', upgrade: 'u', prohibited: 'n' };
const CELL_ACCESS = { y: 'included', b: 'booking_required', u: 'upgrade', n: 'prohibited' };

const slug = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
const bil = (en, ar) => {
  const o = {};
  if (en && en.trim()) o.en = en.trim();
  if (ar && ar.trim()) o.ar = ar.trim();
  return o;
};

// ── pass types ───────────────────────────────────────────────────────────────────────────────────────
/** [1,2,3] → "Day 1–3", [1,3] → "Day 1, 3". */
export function daysLabel(days = []) {
  const d = [...days].sort((a, b) => a - b);
  if (!d.length) return '–';
  if (d.length === 1) return `Day ${d[0]}`;
  if (d.every((n, i) => i === 0 || n === d[i - 1] + 1)) return `Day ${d[0]}–${d[d.length - 1]}`;
  return `Day ${d.join(', ')}`;
}
/** "Day 1–2" / "Day 3" / "Day 1, 3" → [1,2]. */
export function parseDays(label) {
  const m = /Day\s+(\d+)\s*[–-]\s*(\d+)/.exec(label);
  if (m) return Array.from({ length: Number(m[2]) - Number(m[1]) + 1 }, (_, i) => Number(m[1]) + i);
  return (label.match(/\d+/g) || ['1']).map(Number);
}

function adaptPass(p) {
  const zones = (p.zones || []).map((z) => tx(z.name)).filter(Boolean);
  return {
    id: p.id, key: p.key, name: tx(p.name),
    price: p.allocated ? 'Allocated' : p.applicationRequired ? 'By application' : p.priceMinor,
    priceMinor: p.priceMinor, currency: p.currency,
    sold: p.soldCount, held: p.reservedCount, quota: p.quota,
    days: daysLabel(p.days), zones: zones.join(', ') || '–', benefits: (p.benefits || []).map(tx).join(', ') || '–',
    status: PASS_STATUS[p.status] || humanize(p.status), statusKey: p.status, version: p.version,
  };
}

async function listPasses({ q, status } = {}) {
  const rows = await http(adminPath('/passes'), { query: { q: q?.trim() || undefined, status: PASS_STATUS_FILTER[status] } });
  return rows.map(adaptPass);
}

async function getPass(id) {
  const [p, history] = await Promise.all([
    http(adminPath(`/passes/${id}`)),
    http(adminPath(`/passes/${id}/history`)).catch(() => []),
  ]);
  const list = await http(adminPath('/passes')).catch(() => []);
  const withZones = list.find((x) => x.id === id) || p;
  const pass = adaptPass(withZones);
  return {
    pass,
    detail: {
      nameEn: p.name?.en || '', nameAr: p.name?.ar || '',
      price: String(p.priceMinor / 100), quota: p.quota == null ? '' : String(p.quota),
      description: p.description?.en || '', status: p.status,
      days: daysLabel(p.days), zones: pass.zones === '–' ? '' : pass.zones,
      benefits: (p.benefits || []).map(tx).join(', '), upgrade: p.upgradeMessage?.en || '',
      meetingEligible: p.meetingEligible ? 'yes' : 'no', allowReentry: p.allowReentry ? 'yes' : 'no',
      raw: { name: p.name, description: p.description, benefits: p.benefits || [], upgradeMessage: p.upgradeMessage || {}, quota: p.quota },
      history: history.map((h) => `v${h.version} · ${h.editedBy?.name || 'System'} · ${ago(h.createdAt)}${h.note ? ` — ${h.note}` : ''}`),
    },
  };
}

/**
 * Create / edit a pass type. `values` are the form strings; money is entered in EGP and sent as minor units.
 * Editing sends PATCH (no quota); a changed quota goes through PATCH /quota (supervisor permission).
 */
async function savePass(values, existing) {
  const raw = existing?.raw || {};
  const benefitsEn = values.benefits.split(',').map((b) => b.trim()).filter(Boolean);
  const body = {
    name: bil(values.nameEn, values.nameAr),
    description: bil(values.description, raw.description?.ar),
    priceMinor: Math.round(Number(values.price) * 100),
    status: values.status,
    days: parseDays(values.days),
    benefits: benefitsEn.map((en) => (raw.benefits || []).find((b) => b.en === en) || { en }),
    upgradeMessage: bil(values.upgrade, raw.upgradeMessage?.ar),
    meetingEligible: values.meetingEligible === 'yes',
    allowReentry: values.allowReentry === 'yes',
  };
  if (!existing) {
    const created = await http(adminPath('/passes'), { method: 'POST', body: { ...body, key: slug(values.nameEn) || 'pass', quota: Number(values.quota) } });
    return created;
  }
  const saved = await http(adminPath(`/passes/${existing.id}`), { method: 'PATCH', body });
  const quota = Number(values.quota);
  if (quota !== existing.quota) await http(adminPath(`/passes/${existing.id}/quota`), { method: 'PATCH', body: { quota } });
  return saved;
}

// ── entitlement matrix ───────────────────────────────────────────────────────────────────────────────
async function getMatrix() {
  const m = await http(adminPath('/entitlements/matrix'));
  return {
    passes: m.columns.map((c) => c.name),
    passIds: m.columns.map((c) => c.passTypeId),
    rows: m.rows.map((r) => ({
      id: `${r.subjectType}:${r.subjectId || r.subjectKey}`, label: matrixLabel(r),
      subjectType: r.subjectType, subjectId: r.subjectId, subjectKey: r.subjectKey,
      cells: m.columns.map((c) => ACCESS_CELL[r.cells[c.passTypeId]?.access] || 'n'),
      raw: m.columns.map((c) => r.cells[c.passTypeId]?.access || 'prohibited'),
      quotas: m.columns.map((c) => r.cells[c.passTypeId]?.quota ?? null),
    })),
  };
}

const BENEFIT_LABEL = { meetings: '1:1 meetings', workshop_booking: 'Workshop booking' };
function matrixLabel(r) {
  if (r.subjectType === 'session_group') return `Sessions · ${humanize(r.label)}`;
  if (r.subjectType === 'benefit') return `Benefit · ${BENEFIT_LABEL[r.subjectKey] || humanize(r.label)}`;
  return r.label;
}

/** One PUT per pass whose column changed (the backend replaces a pass's whole rule set, atomically per pass). */
async function saveMatrix(rows, matrix) {
  const changed = matrix.passIds.map((id, j) => ({ id, j })).filter(({ j }) => rows.some((r) => ACCESS_CELL[r.raw[j]] !== r.cells[j]));
  for (const { id, j } of changed) {
    const rules = rows
      .map((r) => ({ r, access: ACCESS_CELL[r.raw[j]] === r.cells[j] ? r.raw[j] : CELL_ACCESS[r.cells[j]] }))
      .filter(({ access }) => access !== 'prohibited')
      .map(({ r, access }) => ({
        subjectType: r.subjectType, access, quota: r.quotas[j],
        ...(r.subjectId ? { subjectId: r.subjectId } : { subjectKey: r.subjectKey }),
      }));
    await http(adminPath(`/passes/${id}/entitlements`), { method: 'PUT', body: { rules, note: 'Entitlement matrix updated' } });
  }
  return getMatrix();
}

// ── orders ───────────────────────────────────────────────────────────────────────────────────────────
const orderLabel = (o) => ORDER_STATUS[o.paymentStatus || o.status] || humanize(o.paymentStatus || o.status);

async function listOrders({ q, payment, passTypeId, days, page = 1, pageSize = 10 } = {}) {
  const from = days ? new Date(Date.now() - Number(days) * 86400000).toISOString() : undefined;
  const { items, meta } = await httpList(adminPath('/orders'), {
    query: { q: q?.trim().replace(/^#/, '') || undefined, status: ORDER_STATUS_FILTER[payment], passTypeId: passTypeId || undefined, from, page, pageSize },
  });
  return {
    total: meta?.total ?? items.length,
    rows: items.map((o) => ({
      id: o.id, number: o.orderNumber, buyer: o.buyerLabel || o.buyerName, items: o.itemsSummary, amount: o.amountMinor,
      payment: orderLabel(o), tickets: o.ticketsSummary, created: fmtDay(o.createdAt),
    })),
  };
}

async function getOrder(id) {
  const o = await http(adminPath(`/orders/${id}`));
  const sum = o.summary;
  const history = o.tickets
    .flatMap((t) => t.history.map((h) => ({ ...h, code: t.publicCode })))
    .sort((a, b) => new Date(a.at) - new Date(b.at))
    .map((h) => `${fmtDayTime(h.at)} · ${h.code} · ${h.from} → ${h.to} · ${h.actor || 'system'}${h.reasonCode ? ` (${humanize(h.reasonCode).toLowerCase()})` : ''}`);
  return {
    id: o.id, number: o.orderNumber,
    buyer: o.companyName ? `${o.companyName} · ${o.buyer.name}` : o.buyer.name, buyerEmail: o.buyer.email,
    amount: sum.totalMinor, refunded: sum.refundedMinor, remaining: sum.totalMinor - sum.refundedMinor, currency: sum.currency,
    payment: orderLabel(o), paymentKey: o.status,
    paidAt: o.paidAt ? fmtDateTime(o.paidAt) : null, created: fmtDay(o.createdAt),
    items: o.items.map((i) => `${i.quantity} × ${tx(i.passName)}`).join(', '),
    invoice: o.invoiceNumber || '—',
    fees: sum.feesMinor + sum.taxMinor ? formatMoney(sum.feesMinor + sum.taxMinor, sum.currency) : 'None',
    ticketRows: o.tickets.map((t) => ({ id: t.publicCode, ticketId: t.id, holder: t.holderName || o.buyer.name, pass: tx(t.passName), status: TICKET_STATUS[t.status] || humanize(t.status), statusKey: t.status })),
    attempts: o.paymentAttempts.map((a) => ({
      n: a.number, status: ATTEMPT_STATUS[a.gatewayStatus] || humanize(a.gatewayStatus),
      verified: a.verified || a.signatureValid ? 'Signature OK' : a.gatewayStatus === 'initiated' ? 'Awaiting callback' : 'Not verified',
      amount: a.amountMinor, time: fmtDayTime(a.at),
    })),
    history,
    refunds: o.refunds.map((r) => ({ id: r.id, code: `RF-${String(r.refundNumber).padStart(4, '0')}`, status: REFUND_STATUS[r.status] || humanize(r.status), amount: r.amountMinor })),
  };
}

/** Header counters of the three tabs; a screen the role cannot read just shows no count. */
async function getCounts() {
  const safe = (fn) => fn().catch(() => undefined);
  const [passes, orders, refunds] = await Promise.all([
    safe(async () => (await http(adminPath('/passes'))).length),
    safe(async () => (await httpList(adminPath('/orders'), { query: { pageSize: 1 } })).meta?.total),
    safe(async () => (await httpList(adminPath('/refunds'), { query: { pageSize: 1 } })).meta?.total),
  ]);
  return { passes, orders, refunds };
}

// ── refunds ──────────────────────────────────────────────────────────────────────────────────────────
function adaptRefund(r) {
  return {
    id: r.id, code: r.refundCode, orderId: r.orderId, orderNumber: r.orderNumber, buyer: r.buyerName, amount: r.amountMinor,
    by: `${r.requestedBy?.name || 'Unknown'} · ${ago(r.requestedAt)}`,
    step: REFUND_STEP[r.currentStep] || humanize(r.currentStep), status: REFUND_STATUS[r.status] || humanize(r.status), statusKey: r.status,
    reason: r.reason, note: r.rejectionNote || '',
    steps: (r.steps || []).map((s) => `${humanize(s.step)} · ${s.decision}${s.actorLabel ? ` · ${s.actorLabel}` : ''} · ${fmtDayTime(s.at)}`),
  };
}

async function listRefunds({ q, status, days, page = 1, pageSize = 10 } = {}) {
  const from = days ? new Date(Date.now() - Number(days) * 86400000).toISOString() : undefined;
  const { items, meta, counters } = await httpList(adminPath('/refunds'), {
    query: { q: q?.trim().replace(/^#/, '') || undefined, status: REFUND_STATUS_FILTER[status], from, page, pageSize },
  });
  return {
    rows: items.map(adaptRefund), total: meta?.total ?? items.length,
    counts: { awaiting: counters?.awaiting_approval ?? 0, gateway: counters?.gateway_pending ?? 0, refunded: counters?.refunded ?? 0, rejected: counters?.rejected ?? 0 },
  };
}

// In-memory state so the demo (mock) mutations behave like the real backend would.
const state = {
  matrix: matrixMock.rows.map((r) => ({ ...r, cells: [...r.cells] })),
  refunds: refundsMock.map((r) => ({ ...r })),
  orderStatus: {},
};
const passOf = (o) => o.items.split('× ')[1];
function ticketsFor(o) {
  const n = parseInt(o.tickets, 10);
  if (o.id === '10391') return [{ id: 'TKT-8F3A…', holder: 'Ahmed Samir', pass: 'Business', status: 'Active' }];
  if (!Number.isNaN(n)) return Array.from({ length: n }, (_, i) => ({ id: `TKT-${o.id.slice(-2)}${i}C…`, holder: o.buyer, pass: passOf(o), status: 'Active' }));
  if (o.tickets === 'Revoked') return [{ id: `TKT-${o.id.slice(-2)}9D…`, holder: o.buyer, pass: passOf(o), status: 'Revoked' }];
  return [];
}
function orderDetail(id) {
  const o = ordersMock.find((x) => x.id === id);
  if (!o) return null;
  const payment = state.orderStatus[id] || o.payment;
  const paid = Boolean(o.paidAt);
  const attempts = o.id === '10391'
    ? [{ n: 1, status: 'Failed', verified: 'Signature OK', amount: o.amount, time: '2 Feb 14:12' }, { n: 2, status: 'Paid', verified: 'Signature OK', amount: o.amount, time: '2 Feb 14:21' }]
    : [{ n: 1, status: payment === 'Failed' ? 'Failed' : payment === 'Pending' ? 'Pending' : 'Paid', verified: payment === 'Pending' ? 'Awaiting callback' : 'Signature OK', amount: o.amount, time: `${o.created} 10:00` }];
  const history = o.id === '10391'
    ? ['2 Feb 14:21 · pending → active · system (payment settled)', '12 Mar 09:12 · active → checked_in · Gate A-03']
    : paid ? [`${o.created} · pending → active · system (payment settled)`] : [];
  const paymentKey = { Paid: 'paid', Pending: 'pending', Failed: 'failed', Refunded: 'refunded' }[payment] || 'paid';
  return { ...o, number: o.id, payment, paymentKey: payment === 'Refund requested' ? 'paid' : paymentKey, remaining: o.amount, invoice: paid ? `INV-2026-0${o.id.slice(-4)}` : '—', ticketRows: ticketsFor(o).map((t) => ({ ...t, ticketId: t.id, statusKey: t.status.toLowerCase() })), attempts, history, fees: 'As configured', refunds: [] };
}
const delay = (v) => new Promise((r) => setTimeout(() => r(v), 200));
const refundCounts = () => ({
  awaiting: state.refunds.filter((r) => r.status === 'Awaiting approval').length,
  gateway: state.refunds.filter((r) => r.status === 'Gateway pending').length,
  refunded: state.refunds.filter((r) => r.status === 'Refunded').length,
  rejected: state.refunds.filter((r) => r.status === 'Rejected').length,
});

export const commerceApi = {
  counts: source({ mock: () => ({ passes: passTypesMock.length, orders: ORDERS_TOTAL, refunds: state.refunds.length }), api: getCounts }),
  passTypes: source({ mock: ({ q = '', status } = {}) => passTypesMock.filter((p) => p.name.toLowerCase().includes(q.toLowerCase()) && (!status || p.status === status)), api: listPasses }),
  passType: source({ mock: (id) => ({ pass: passTypesMock.find((p) => p.id === id) || null, detail: passDetailMock[id] || null }), api: getPass }),
  matrix: source({ mock: () => ({ passes: matrixMock.passes, rows: state.matrix }), api: getMatrix }),
  saveMatrix: source({ mock: (rows, m) => { state.matrix = rows.map((r) => ({ ...r, cells: [...r.cells] })); return delay({ passes: m.passes, rows: state.matrix }); }, api: saveMatrix }),
  savePassType: source({ mock: (values, existing) => delay({ id: existing?.id || 'pt-new', ...values }), api: savePass }),
  orders: source({ mock: () => ({ rows: ordersMock.map((o) => ({ ...o, number: o.id, payment: state.orderStatus[o.id] || o.payment })), total: ORDERS_TOTAL }), api: listOrders }),
  order: source({ mock: (id) => orderDetail(id), api: getOrder }),
  refunds: source({ mock: () => ({ rows: state.refunds.map((r) => ({ ...r, code: r.id, orderNumber: r.orderId, steps: [] })), total: state.refunds.length, counts: refundCounts() }), api: listRefunds }),
  exportOrders: source({ mock: () => delay({}), api: () => http(adminPath('/exports'), { method: 'POST', body: { kind: 'orders' } }) }),
  /** amount in minor units; reason = the chosen reason (+ note). Backend: POST /orders/:id/refunds (refunds.request). */
  requestRefund: source({
    mock: ({ orderId, buyer, amount, reason }) => {
      const n = 92 + state.refunds.length - 3;
      const item = { id: `RF-0${String(n).padStart(3, '0')}`, orderId, buyer, amount, by: 'Sara M. · just now', step: 'Owner approval', status: 'Awaiting approval', reason };
      state.refunds = [item, ...state.refunds];
      state.orderStatus[orderId] = 'Refund requested';
      return delay(item);
    },
    api: ({ orderId, amount, reason }) => http(adminPath(`/orders/${orderId}/refunds`), { method: 'POST', body: { amountMinor: amount, reason }, headers: { 'Idempotency-Key': newIdempotencyKey() } }),
  }),
  /** decision: 'approve' | 'reject'. Approve (owner only) starts the gateway refund; the gateway then confirms it. */
  decideRefund: source({
    mock: (id, decision) => {
      state.refunds = state.refunds.map((r) => {
        if (r.id !== id) return r;
        if (decision === 'reject') return { ...r, status: 'Rejected', step: 'Closed' };
        return r.step === 'Gateway' ? { ...r, status: 'Refunded', step: 'Completed' } : { ...r, status: 'Gateway pending', step: 'Gateway' };
      });
      const r = state.refunds.find((x) => x.id === id);
      if (r?.status === 'Refunded') state.orderStatus[r.orderId] = 'Refunded';
      return delay(r);
    },
    api: async (id, decision, note) => adaptRefund(await http(adminPath(`/refunds/${id}/${decision}`), { method: 'POST', body: decision === 'reject' ? { note: note?.trim() || undefined } : undefined })),
  }),
  /** action: 'revoke' | 'reissue'. Backend: POST /tickets/:id/<action> (tickets.manage). */
  ticketAction: source({
    mock: () => delay({}),
    api: (ticketId, action, { reasonCode, note }) => http(adminPath(`/tickets/${ticketId}/${action}`), { method: 'POST', body: { reasonCode, note: note?.trim() || undefined } }),
  }),
};
