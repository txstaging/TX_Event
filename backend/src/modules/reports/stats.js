'use strict';

/** Small shared helpers for dashboard and reports: date ranges, daily series, percentages. */
const { sequelize } = require('../../database');
const { unprocessable } = require('../../shared/errors');

const DAY = 86_400_000;
const MAX_RANGE_DAYS = 366;

const isoDay = (d) => new Date(d).toISOString().slice(0, 10);
const startOfDay = (d) => new Date(`${isoDay(d)}T00:00:00.000Z`);
const pct = (n, d) => (d ? Math.round((n / d) * 1000) / 10 : 0);

/** `?from=&to=` (inclusive days, UTC); defaults to the last 30 days. */
function parseRange(query, now = new Date()) {
  const to = query.to ? new Date(query.to) : now;
  const from = query.from ? new Date(query.from) : new Date(to.getTime() - 29 * DAY);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) throw unprocessable('Invalid date range', 'INVALID_RANGE');
  if (from > to) throw unprocessable('"from" must be before "to"', 'INVALID_RANGE');
  if ((to - from) / DAY > MAX_RANGE_DAYS) throw unprocessable(`Range is limited to ${MAX_RANGE_DAYS} days`, 'INVALID_RANGE');
  const start = startOfDay(from);
  const end = new Date(startOfDay(to).getTime() + DAY); // exclusive upper bound = end of the "to" day
  return { from: start, to: end, fromDate: isoDay(start), toDate: isoDay(to) };
}

/** Run a raw SELECT with named replacements and return rows. */
const rows = (sql, replacements) => sequelize.query(sql, { replacements, type: sequelize.QueryTypes.SELECT });

/**
 * Daily counts from a query returning (day, <columns>). Missing days are zero-filled so charts have no gaps.
 * `defaults` names the numeric columns, e.g. { count: 0, revenue: 0 }.
 */
function fillDays(data, { from, to }, defaults = { count: 0 }) {
  const byDay = new Map(data.map((r) => [isoDay(r.day), r]));
  const out = [];
  for (let t = from.getTime(); t < to.getTime(); t += DAY) {
    const key = isoDay(t);
    const r = byDay.get(key);
    out.push({ date: key, ...Object.fromEntries(Object.keys(defaults).map((k) => [k, r ? Number(r[k]) : defaults[k]])) });
  }
  return out;
}

/** Change vs the previous window: { current, previous, deltaPct } (deltaPct null when there is no baseline). */
const delta = (current, previous) => ({ current, previous, deltaPct: previous ? Math.round(((current - previous) / previous) * 1000) / 10 : null });

module.exports = { DAY, isoDay, startOfDay, pct, parseRange, rows, fillDays, delta };
