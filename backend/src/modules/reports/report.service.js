'use strict';

/**
 * Reports hub + individual reports (OP-005, §13.2, screens RP-01/RP-02). Each report returns its numbers AND the
 * metric definitions / de-duplication rules, so the screen can show "how is this counted" (§13.2).
 */
const { Op, fn, col: sqlCol } = require('sequelize');
const { models } = require('../../database');
const C = require('../../shared/constants');
const { forbidden, notFound } = require('../../shared/errors');
const { P } = require('../../shared/permissions');
const audit = require('../../shared/services/audit');
const { pct, rows, fillDays } = require('./stats');

const PAID = ['paid', 'partially_refunded', 'refunded'];

const CATALOG = [
  { kind: 'registrations', name: { en: 'Registrations', ar: 'التسجيلات' }, description: { en: 'Started, completed, paid and refunded registrations by day and pass.', ar: 'التسجيلات المبدوءة والمكتملة والمدفوعة والمستردة حسب اليوم ونوع التذكرة.' }, finance: false },
  { kind: 'purchases', name: { en: 'Purchases', ar: 'المشتريات' }, description: { en: 'Orders, revenue and refunds.', ar: 'الطلبات والإيرادات والمبالغ المستردة.' }, finance: true },
  { kind: 'admissions-scans', name: { en: 'Admissions & scans', ar: 'الدخول والمسح' }, description: { en: 'Admissions against active tickets and scan decisions.', ar: 'الدخول مقابل التذاكر الفعالة وقرارات المسح.' }, finance: false },
  { kind: 'meetings', name: { en: 'Meetings', ar: 'الاجتماعات' }, description: { en: 'Meeting requests, acceptance and completion.', ar: 'طلبات الاجتماعات وقبولها وإتمامها.' }, finance: false },
  { kind: 'news-content', name: { en: 'News & content', ar: 'الأخبار والمحتوى' }, description: { en: 'Published news, views and clicks.', ar: 'الأخبار المنشورة والمشاهدات والنقرات.' }, finance: false },
  { kind: 'ai-usage', name: { en: 'AI usage', ar: 'استخدام الذكاء الاصطناعي' }, description: { en: 'Copilot questions, grounded answers and fallbacks.', ar: 'أسئلة المساعد والإجابات المبنية على مصادر والبدائل.' }, finance: false },
];

const kindsOf = () => CATALOG.map((c) => c.kind);

/** Hub list: reports the caller may open + the most recent exports (RP-01). */
async function hub(event, canFinance) {
  const recentExports = await models.DataExport.findAll({ where: { eventId: event.id }, order: [['createdAt', 'DESC']], limit: 5 });
  return {
    reports: CATALOG.map((c) => ({ kind: c.kind, name: c.name, description: c.description, requiresFinance: c.finance, available: !c.finance || canFinance })),
    recentExports: recentExports.map((e) => ({ id: e.id, kind: e.kind, status: e.status, rowCount: e.rowCount, expiresAt: e.expiresAt, createdAt: e.createdAt })),
  };
}

/** UAT-23: a non-finance caller asking for a finance-bearing report gets 403 and an audit entry. */
async function assertAccess(req, kind) {
  const entry = CATALOG.find((c) => c.kind === kind);
  if (!entry) throw notFound('Report');
  if (entry.finance && !req.ctx.permissions.has(P.REPORTS_FINANCE)) {
    await audit.denied(req, 'report.denied', { objectType: 'report', objectId: kind, objectLabel: kind, reason: 'finance data requires reports.finance' });
    throw forbidden('This report contains finance data', 'FINANCE_REQUIRED');
  }
  return entry;
}

const win = (field, range) => ({ [field]: { [Op.gte]: range.from, [Op.lt]: range.to } });
const sqlParams = (event, range) => ({ eventId: event.id, from: range.from, to: range.to });

async function registrationsReport(event, range) {
  const where = (field, extra = {}) => ({ eventId: event.id, ...win(field, range), ...extra });
  const [started, completed, paidOrders, refundedOrders, dailyStarted, dailyCompleted, passes, paidItems] = await Promise.all([
    models.Registration.count({ where: where('startedAt') }),
    models.Registration.count({ where: where('completedAt', { status: C.REGISTRATION_STATUS.COMPLETED }) }),
    models.Order.count({ where: where('paidAt', { status: { [Op.in]: PAID } }), distinct: true, col: 'buyer_user_id' }),
    models.Order.count({ where: where('paidAt', { status: { [Op.in]: ['refunded', 'partially_refunded'] } }), distinct: true, col: 'buyer_user_id' }),
    rows(`SELECT date_trunc('day', started_at) AS day, COUNT(*) AS started FROM registrations WHERE event_id = :eventId AND started_at >= :from AND started_at < :to GROUP BY 1`, sqlParams(event, range)),
    rows(`SELECT date_trunc('day', completed_at) AS day, COUNT(*) AS completed FROM registrations WHERE event_id = :eventId AND status = 'completed' AND completed_at >= :from AND completed_at < :to GROUP BY 1`, sqlParams(event, range)),
    models.PassType.findAll({ where: { eventId: event.id }, attributes: ['id', 'key', 'name'], order: [['sortOrder', 'ASC']] }),
    rows(`SELECT oi.pass_type_id AS "passTypeId", COALESCE(SUM(oi.quantity), 0) AS paid FROM order_items oi JOIN orders o ON o.id = oi.order_id
          WHERE o.event_id = :eventId AND o.status IN ('paid','partially_refunded','refunded') AND o.paid_at >= :from AND o.paid_at < :to GROUP BY 1`, sqlParams(event, range)),
  ]);
  const byPassRows = await models.Registration.findAll({
    where: where('startedAt'), attributes: ['passTypeId', 'status', [fn('COUNT', sqlCol('id')), 'count']], group: ['pass_type_id', 'status'], raw: true,
  });
  const paidBy = new Map(paidItems.map((r) => [r.passTypeId, Number(r.paid)]));
  const byPass = passes.map((p) => {
    const mine = byPassRows.filter((r) => r.passTypeId === p.id);
    const s = mine.reduce((n, r) => n + Number(r.count), 0);
    const c = mine.filter((r) => r.status === C.REGISTRATION_STATUS.COMPLETED).reduce((n, r) => n + Number(r.count), 0);
    return { passTypeId: p.id, key: p.key, name: p.name, started: s, completed: c, paid: paidBy.get(p.id) || 0, conversion: pct(c, s) };
  });
  return {
    totals: { started, completed, paid: paidOrders, refunded: refundedOrders, conversion: pct(completed, started) },
    daily: fillDays(dailyStarted, range, { started: 0 }).map((d, i) => ({ ...d, completed: fillDays(dailyCompleted, range, { completed: 0 })[i].completed })),
    byPass,
    definitions: [
      { metric: 'started', definition: 'Registrations whose form was started in the period (one per attendee per event).' },
      { metric: 'completed', definition: 'Registrations submitted successfully in the period, counted on the completion date.' },
      { metric: 'paid', definition: 'Distinct buyers with a paid order settled in the period.' },
      { metric: 'refunded', definition: 'Distinct buyers whose paid order was fully or partially refunded.' },
      { metric: 'conversion', definition: 'completed / started for the same registrations window.' },
    ],
    deduplication: ['An attendee has at most one registration per event.', 'Paid and refunded count people, not tickets: a buyer with several orders counts once.', 'Pending, failed and cancelled orders are excluded.'],
  };
}

async function purchasesReport(event, range) {
  const params = sqlParams(event, range);
  const [daily, byPass, byStatus] = await Promise.all([
    rows(`SELECT date_trunc('day', paid_at) AS day, COUNT(*) AS orders, COALESCE(SUM(total_minor), 0) AS gross, COALESCE(SUM(refunded_minor), 0) AS refunded FROM orders
          WHERE event_id = :eventId AND status IN ('paid','partially_refunded','refunded') AND paid_at >= :from AND paid_at < :to GROUP BY 1`, params),
    rows(`SELECT oi.pass_type_id AS "passTypeId", COALESCE(SUM(oi.quantity), 0) AS tickets, COALESCE(SUM(oi.total_minor), 0) AS revenue FROM order_items oi JOIN orders o ON o.id = oi.order_id
          WHERE o.event_id = :eventId AND o.status IN ('paid','partially_refunded','refunded') AND o.paid_at >= :from AND o.paid_at < :to GROUP BY 1`, params),
    rows(`SELECT status, COUNT(*) AS count FROM orders WHERE event_id = :eventId AND created_at >= :from AND created_at < :to GROUP BY 1`, params),
  ]);
  const passes = new Map((await models.PassType.findAll({ where: { eventId: event.id }, attributes: ['id', 'name'] })).map((p) => [p.id, p.name]));
  const series = fillDays(daily, range, { orders: 0, gross: 0, refunded: 0 });
  const sum = (k) => series.reduce((n, d) => n + d[k], 0);
  const orders = sum('orders');
  return {
    currency: event.currency,
    totals: { orders, grossMinor: sum('gross'), refundedMinor: sum('refunded'), netMinor: sum('gross') - sum('refunded'), averageOrderMinor: orders ? Math.round(sum('gross') / orders) : 0 },
    daily: series.map((d) => ({ date: d.date, orders: d.orders, grossMinor: d.gross, refundedMinor: d.refunded })),
    byPass: byPass.map((r) => ({ passTypeId: r.passTypeId, name: passes.get(r.passTypeId) || null, tickets: Number(r.tickets), revenueMinor: Number(r.revenue) })),
    byStatus: byStatus.map((r) => ({ status: r.status, count: Number(r.count) })),
    definitions: [
      { metric: 'orders', definition: 'Orders with a verified payment settled in the period (paid, partially refunded or refunded).' },
      { metric: 'grossMinor', definition: 'Sum of order totals in minor units, before refunds.' },
      { metric: 'refundedMinor', definition: 'Refunded amount recorded on those orders.' },
      { metric: 'netMinor', definition: 'grossMinor - refundedMinor.' },
    ],
    deduplication: ['Each order counts once, on the date its payment was verified.', 'Payment retries and duplicate webhooks never create extra orders.'],
  };
}

async function admissionsReport(event, range) {
  const params = sqlParams(event, range);
  const [activeTickets, admitted, daily, byDecision, bySource, openConflicts] = await Promise.all([
    models.Ticket.count({ where: { eventId: event.id, status: { [Op.in]: ['active', 'checked_in'] } } }),
    models.CheckIn.count({ where: { eventId: event.id, official: true, sessionId: null, ...win('scannedAt', range) }, distinct: true, col: 'ticket_id' }),
    rows(`SELECT date_trunc('day', scanned_at) AS day, COUNT(*) AS scans, COUNT(*) FILTER (WHERE official AND session_id IS NULL) AS admitted,
                 COUNT(*) FILTER (WHERE decision <> 'valid_entry') AS denied FROM check_ins
          WHERE event_id = :eventId AND scanned_at >= :from AND scanned_at < :to GROUP BY 1`, params),
    models.CheckIn.findAll({ where: { eventId: event.id, ...win('scannedAt', range) }, attributes: ['decision', [fn('COUNT', sqlCol('id')), 'count']], group: ['decision'], raw: true }),
    models.CheckIn.findAll({ where: { eventId: event.id, ...win('scannedAt', range) }, attributes: ['source', [fn('COUNT', sqlCol('id')), 'count']], group: ['source'], raw: true }),
    models.ScanConflict.count({ where: { eventId: event.id, status: C.CONFLICT_STATUS.OPEN } }),
  ]);
  const series = fillDays(daily, range, { scans: 0, admitted: 0, denied: 0 });
  const total = (k) => series.reduce((n, d) => n + d[k], 0);
  return {
    totals: { activeTickets, admitted, admissionRate: pct(admitted, activeTickets), scans: total('scans'), denied: total('denied'), openConflicts },
    daily: series,
    byDecision: byDecision.map((r) => ({ decision: r.decision, count: Number(r.count) })),
    bySource: bySource.map((r) => ({ source: r.source, count: Number(r.count) })),
    definitions: [
      { metric: 'admitted', definition: 'Distinct tickets with an official gate admission in the period.' },
      { metric: 'admissionRate', definition: 'admitted / tickets currently active or checked in.' },
      { metric: 'scans', definition: 'Every scan attempt, including denied and offline-synced scans (counted on original scan time).' },
      { metric: 'denied', definition: 'Scan attempts whose decision is not valid_entry.' },
    ],
    deduplication: ['A ticket has one official admission; re-scans and second-device scans are counted as scans but not as admissions.', 'Session-level scans are excluded from gate admissions.'],
  };
}

async function meetingsReport(event, range) {
  const params = sqlParams(event, range);
  const [byStatus, bySource, daily] = await Promise.all([
    models.Meeting.findAll({ where: { eventId: event.id, ...win('createdAt', range) }, attributes: ['status', [fn('COUNT', sqlCol('id')), 'count']], group: ['status'], raw: true }),
    models.Meeting.findAll({ where: { eventId: event.id, ...win('createdAt', range) }, attributes: ['source', [fn('COUNT', sqlCol('id')), 'count']], group: ['source'], raw: true }),
    rows(`SELECT date_trunc('day', created_at) AS day, COUNT(*) AS requested, COUNT(*) FILTER (WHERE status IN ('accepted','completed','no_show')) AS accepted,
                 COUNT(*) FILTER (WHERE status = 'completed') AS completed FROM meetings WHERE event_id = :eventId AND created_at >= :from AND created_at < :to GROUP BY 1`, params),
  ]);
  const count = (s) => Number((byStatus.find((r) => r.status === s) || {}).count || 0);
  const requested = byStatus.reduce((n, r) => n + Number(r.count), 0);
  const accepted = count('accepted') + count('completed') + count('no_show');
  return {
    totals: { requested, accepted, declined: count('declined'), cancelled: count('cancelled'), completed: count('completed'), noShow: count('no_show'), acceptanceRate: pct(accepted, requested), completionRate: pct(count('completed'), accepted) },
    bySource: bySource.map((r) => ({ source: r.source, count: Number(r.count) })),
    daily: fillDays(daily, range, { requested: 0, accepted: 0, completed: 0 }),
    definitions: [
      { metric: 'requested', definition: 'Meeting requests created in the period.' },
      { metric: 'accepted', definition: 'Requests later accepted (including completed and no-show meetings).' },
      { metric: 'acceptanceRate', definition: 'accepted / requested.' },
      { metric: 'completionRate', definition: 'completed / accepted.' },
    ],
    deduplication: ['One row per meeting; a rescheduled or re-requested meeting is a new request.', 'Declined and cancelled requests stay in "requested".'],
  };
}

async function newsReport(event, range) {
  const params = sqlParams(event, range);
  const [byStatus, urgent, events, daily] = await Promise.all([
    models.NewsItem.findAll({ where: { eventId: event.id, ...win('createdAt', range) }, attributes: ['status', [fn('COUNT', sqlCol('id')), 'count']], group: ['status'], raw: true }),
    models.NewsItem.count({ where: { eventId: event.id, isUrgent: true, ...win('publishedAt', range) } }),
    models.AnalyticsEvent.findAll({ where: { eventId: event.id, name: { [Op.in]: [C.ANALYTICS.NEWS_VIEW, C.ANALYTICS.NEWS_CLICK, C.ANALYTICS.SESSION_SAVED] }, ...win('occurredAt', range) }, attributes: ['name', [fn('COUNT', sqlCol('id')), 'count'], [fn('COUNT', fn('DISTINCT', sqlCol('actor_pseudonym'))), 'people']], group: ['name'], raw: true }),
    rows(`SELECT date_trunc('day', occurred_at) AS day, COUNT(*) FILTER (WHERE name = 'news_view') AS views, COUNT(*) FILTER (WHERE name = 'news_click') AS clicks
          FROM analytics_events WHERE event_id = :eventId AND occurred_at >= :from AND occurred_at < :to GROUP BY 1`, params),
  ]);
  const metric = (name) => events.find((r) => r.name === name) || { count: 0, people: 0 };
  const views = Number(metric(C.ANALYTICS.NEWS_VIEW).count);
  const clicks = Number(metric(C.ANALYTICS.NEWS_CLICK).count);
  return {
    totals: {
      published: byStatus.filter((r) => C.NEWS_LIVE_STATUSES.includes(r.status)).reduce((n, r) => n + Number(r.count), 0),
      urgent,
      views, uniqueViewers: Number(metric(C.ANALYTICS.NEWS_VIEW).people), clicks, clickThroughRate: pct(clicks, views),
      sessionsSaved: Number(metric(C.ANALYTICS.SESSION_SAVED).count),
    },
    byStatus: byStatus.map((r) => ({ status: r.status, count: Number(r.count) })),
    daily: fillDays(daily, range, { views: 0, clicks: 0 }),
    definitions: [
      { metric: 'views', definition: 'news_view analytics events (one per item opened per attendee session).' },
      { metric: 'uniqueViewers', definition: 'Distinct pseudonymous attendees with at least one news_view; no personal data is stored.' },
      { metric: 'clickThroughRate', definition: 'news_click / news_view.' },
    ],
    deduplication: ['Viewer identity is a one-way pseudonym; the same attendee counts once in uniqueViewers.', 'Retracted items keep their historical views.'],
  };
}

async function aiReport(event, range, canFinance) {
  const params = sqlParams(event, range);
  const [totals] = await rows(`SELECT COUNT(*) AS queries, COUNT(DISTINCT user_id) AS users, COALESCE(AVG(latency_ms), 0) AS latency, COUNT(*) FILTER (WHERE confidence = 'grounded') AS grounded,
       COUNT(*) FILTER (WHERE confidence = 'partial') AS partial, COUNT(*) FILTER (WHERE confidence = 'unsupported') AS unsupported,
       COUNT(*) FILTER (WHERE fallback_reason IS NOT NULL) AS fallbacks, COUNT(*) FILTER (WHERE handoff) AS handoffs, COUNT(*) FILTER (WHERE flagged) AS flagged,
       AVG(rating) AS rating, COALESCE(SUM(cost_minor), 0) AS cost FROM copilot_queries WHERE event_id = :eventId AND created_at >= :from AND created_at < :to`, params);
  const [daily, fallbacks] = await Promise.all([
    rows(`SELECT date_trunc('day', created_at) AS day, COUNT(*) AS queries, COUNT(*) FILTER (WHERE confidence = 'grounded') AS grounded
          FROM copilot_queries WHERE event_id = :eventId AND created_at >= :from AND created_at < :to GROUP BY 1`, params),
    rows(`SELECT fallback_reason AS reason, COUNT(*) AS count FROM copilot_queries WHERE event_id = :eventId AND fallback_reason IS NOT NULL AND created_at >= :from AND created_at < :to GROUP BY 1`, params),
  ]);
  const n = Number(totals.queries);
  return {
    totals: {
      queries: n, uniqueUsers: Number(totals.users), groundedRate: pct(Number(totals.grounded), n), partial: Number(totals.partial), unsupported: Number(totals.unsupported),
      fallbackRate: pct(Number(totals.fallbacks), n), handoffs: Number(totals.handoffs), flagged: Number(totals.flagged),
      averageLatencyMs: Math.round(Number(totals.latency)), averageRating: totals.rating === null ? null : Math.round(Number(totals.rating) * 10) / 10,
      costMinor: canFinance ? Number(totals.cost) : null,
    },
    fallbackReasons: fallbacks.map((r) => ({ reason: r.reason, count: Number(r.count) })),
    daily: fillDays(daily, range, { queries: 0, grounded: 0 }),
    definitions: [
      { metric: 'groundedRate', definition: 'Share of answers fully supported by approved sources (confidence = grounded).' },
      { metric: 'fallbackRate', definition: 'Share of questions answered with a fallback (timeout, budget, no source, ...).' },
      { metric: 'costMinor', definition: 'Provider cost in minor units; visible to finance roles only.' },
    ],
    deduplication: ['Each question counts once even if the answer was retried.', 'Question and answer text are not stored unless transcripts are enabled, and never appear in reports.'],
  };
}

const BUILDERS = {
  registrations: registrationsReport,
  purchases: purchasesReport,
  'admissions-scans': admissionsReport,
  meetings: meetingsReport,
  'news-content': newsReport,
  'ai-usage': aiReport,
};

async function build(req, kind, range) {
  const entry = await assertAccess(req, kind);
  const body = await BUILDERS[kind](req.ctx.event, range, req.ctx.permissions.has(P.REPORTS_FINANCE));
  return { kind, name: entry.name, period: { from: range.fromDate, to: range.toDate }, generatedAt: new Date(), ...body };
}

module.exports = { hub, build, kindsOf, CATALOG };
