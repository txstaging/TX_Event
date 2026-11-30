'use strict';

/** DB-01 Dashboard Overview (OP-005): KPI cards with 7-day deltas, series, next sessions, recent activity. */
const { Op, fn, col: sqlCol } = require('sequelize');
const { models } = require('../../database');
const C = require('../../shared/constants');
const access = require('../commerce/access.service');
const { DAY, pct, rows, fillDays, delta, startOfDay } = require('./stats');

const between = (from, to) => ({ [Op.gte]: from, [Op.lt]: to });
const PAID_STATUSES = [C.ORDER_STATUS.PAID, C.ORDER_STATUS.PARTIALLY_REFUNDED, C.ORDER_STATUS.REFUNDED];

/** Compute the same metric for the last 7 days and the 7 days before (the "vs previous 7 days" chip). */
async function weekOverWeek(metric, now) {
  const w1 = [new Date(now.getTime() - 7 * DAY), now];
  const w0 = [new Date(now.getTime() - 14 * DAY), w1[0]];
  const [current, previous] = await Promise.all([metric(...w1), metric(...w0)]);
  return delta(current, previous);
}

async function kpis(event, { finance }, now) {
  const eventId = event.id;
  const registrations = (a, b) => models.Registration.count({ where: { eventId, status: C.REGISTRATION_STATUS.COMPLETED, completedAt: between(a, b) } });
  const purchases = (a, b) => models.Order.count({ where: { eventId, status: { [Op.in]: PAID_STATUSES }, paidAt: between(a, b) } });
  const revenue = async (a, b) => Number((await models.Order.sum('totalMinor', { where: { eventId, status: { [Op.in]: PAID_STATUSES }, paidAt: between(a, b) } })) || 0);
  const admissions = (a, b) => models.CheckIn.count({ where: { eventId, official: true, sessionId: null, scannedAt: between(a, b) } });
  const scans = (a, b) => models.CheckIn.count({ where: { eventId, scannedAt: between(a, b) } });
  const denied = (a, b) => models.CheckIn.count({ where: { eventId, decision: { [Op.ne]: C.SCAN_DECISION.VALID_ENTRY }, scannedAt: between(a, b) } });
  const meetingsRequested = (a, b) => models.Meeting.count({ where: { eventId, createdAt: between(a, b) } });
  const meetingsConfirmed = (a, b) => models.Meeting.count({ where: { eventId, status: { [Op.in]: ['accepted', 'completed', 'no_show'] }, createdAt: between(a, b) } });
  const content = (a, b) => models.AnalyticsEvent.count({ where: { eventId, name: { [Op.in]: [C.ANALYTICS.NEWS_VIEW, C.ANALYTICS.NEWS_CLICK, C.ANALYTICS.SESSION_SAVED] }, occurredAt: between(a, b) } });

  const [reg, pur, rev, adm, scn, den, mtgReq, mtgOk, cnt, activeTickets, admittedTotal, regTotal] = await Promise.all([
    weekOverWeek(registrations, now),
    weekOverWeek(purchases, now),
    finance ? weekOverWeek(revenue, now) : null,
    weekOverWeek(admissions, now),
    weekOverWeek(scans, now),
    weekOverWeek(denied, now),
    weekOverWeek(meetingsRequested, now),
    weekOverWeek(meetingsConfirmed, now),
    weekOverWeek(content, now),
    models.Ticket.count({ where: { eventId, status: { [Op.in]: access.ACTIVE_TICKET_STATUSES } } }),
    models.CheckIn.count({ where: { eventId, official: true, sessionId: null }, distinct: true, col: 'ticket_id' }),
    models.Registration.count({ where: { eventId, status: C.REGISTRATION_STATUS.COMPLETED } }),
  ]);
  return {
    registrations: { total: regTotal, capacity: event.registrationCapacity, ...reg },
    purchases: { ...pur, revenue: rev, revenueCurrency: event.currency, revenueRestricted: !finance },
    admissions: { admitted: admittedTotal, activeTickets, percent: pct(admittedTotal, activeTickets), ...adm },
    scans: { ...scn, denied: den },
    meetingConversion: { requested: mtgReq, confirmed: mtgOk, percent: pct(mtgOk.current, mtgReq.current) },
    contentActivity: cnt,
  };
}

async function series(event, { finance }, now) {
  const from = startOfDay(new Date(now.getTime() - 29 * DAY));
  const to = new Date(startOfDay(now).getTime() + DAY);
  const range = { from, to };
  const params = { eventId: event.id, from, to };
  const [reg, sales, meetings, decisions] = await Promise.all([
    rows(`SELECT date_trunc('day', completed_at) AS day, COUNT(*) AS count FROM registrations
          WHERE event_id = :eventId AND status = 'completed' AND completed_at >= :from AND completed_at < :to GROUP BY 1`, params),
    rows(`SELECT date_trunc('day', paid_at) AS day, COUNT(*) AS count, COALESCE(SUM(total_minor), 0) AS revenue FROM orders
          WHERE event_id = :eventId AND status IN ('paid','partially_refunded','refunded') AND paid_at >= :from AND paid_at < :to GROUP BY 1`, params),
    rows(`SELECT date_trunc('day', created_at) AS day, COUNT(*) AS requested,
                 COUNT(*) FILTER (WHERE status IN ('accepted','completed','no_show')) AS confirmed FROM meetings
          WHERE event_id = :eventId AND created_at >= :from AND created_at < :to GROUP BY 1`, params),
    models.CheckIn.findAll({ where: { eventId: event.id }, attributes: ['decision', [fn('COUNT', sqlCol('id')), 'count']], group: ['decision'], raw: true }),
  ]);
  const salesSeries = fillDays(sales, range, { count: 0, revenue: 0 }).map((d) => (finance ? d : { date: d.date, count: d.count }));
  return {
    registrations: fillDays(reg, range),
    sales: salesSeries,
    meetings: fillDays(meetings, range, { requested: 0, confirmed: 0 }),
    scansByDecision: decisions.map((r) => ({ decision: r.decision, count: Number(r.count) })),
  };
}

async function nextSessions(event, now) {
  const sessions = await models.Session.findAll({
    where: { eventId: event.id, status: C.SESSION_STATUS.PUBLISHED, startsAt: { [Op.gte]: now, [Op.lte]: new Date(now.getTime() + 3 * 3600_000) } },
    include: [{ model: models.Room, as: 'room', attributes: ['id', 'name'], required: false }],
    order: [['startsAt', 'ASC']],
    limit: 10,
  });
  return sessions.map((s) => ({
    id: s.id,
    title: s.title,
    startsAt: s.startsAt,
    endsAt: s.endsAt,
    room: s.room ? s.room.name : null,
    capacity: s.capacity,
    booked: s.bookedCount,
    fillPercent: s.capacity ? pct(s.bookedCount, s.capacity) : null,
  }));
}

/** "refund.approved" -> "Refund approved": plain wording for the Recent activity list. */
const humanise = (action) => {
  const text = String(action).replace(/[._]+/g, ' ').trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
};

async function recentActivity(event, limit = 10) {
  const items = await models.AuditEvent.findAll({ where: { eventId: event.id }, order: [['createdAt', 'DESC']], limit });
  return items.map((a) => ({
    id: a.id,
    at: a.createdAt,
    actor: a.actorLabel,
    action: a.action,
    result: a.result,
    text: `${a.actorLabel || 'System'} · ${humanise(a.action)}${a.objectLabel ? ` ${a.objectLabel}` : ''}${a.result === 'denied' ? ' (denied)' : ''}`,
  }));
}

async function dashboard(event, { finance }, now = new Date()) {
  const [cards, charts, upcoming, activity] = await Promise.all([kpis(event, { finance }, now), series(event, { finance }, now), nextSessions(event, now), recentActivity(event)]);
  return {
    event: { id: event.id, name: event.name, status: event.status, startsAt: event.startsAt, endsAt: event.endsAt },
    generatedAt: now,
    comparison: 'previous 7 days',
    kpis: cards,
    series: { registrations: charts.registrations, sales: charts.sales, meetings: charts.meetings },
    scansByDecision: charts.scansByDecision,
    nextSessions: upcoming,
    recentActivity: activity,
  };
}

module.exports = { dashboard, humanise, recentActivity };
