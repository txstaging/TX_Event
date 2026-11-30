'use strict';

/**
 * Atomic named counters for human-readable numbers: order #10391, refund RF-0091, sync batch SB-1182.
 * The UPSERT ... RETURNING is a single atomic statement, so concurrent callers never get the same number.
 * Pass the active transaction so a rolled-back operation can reuse its number only if it was never committed.
 *
 *   const n = await counter.next(`order:${eventId}`, { start: 10001, transaction: t });
 */
const { sequelize } = require('../../database');

async function next(name, { start = 1, transaction } = {}) {
  const [rows] = await sequelize.query(
    `INSERT INTO counters (name, value) VALUES (:name, :start)
     ON CONFLICT (name) DO UPDATE SET value = counters.value + 1
     RETURNING value`,
    { replacements: { name, start }, transaction },
  );
  return rows[0].value;
}

module.exports = { next };
