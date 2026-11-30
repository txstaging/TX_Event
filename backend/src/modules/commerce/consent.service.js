'use strict';

/**
 * Consents (RG-005, RG-006): append-only ConsentRecord history, exactly one `isCurrent` row per
 * (user, event, purpose). Purposes are independent; only the attendee changes them.
 */
const { models } = require('../../database');
const C = require('../../shared/constants');
const bus = require('../../shared/bus');
const analytics = require('../../shared/services/analytics');

const PURPOSES = Object.values(C.CONSENT_PURPOSE);

async function currentMap(userId, eventId, transaction) {
  const rows = await models.ConsentRecord.findAll({ where: { userId, eventId, isCurrent: true }, transaction });
  return new Map(rows.map((r) => [r.purpose, r]));
}

/**
 * Record the given `{ purpose: boolean }` decisions inside `transaction`.
 * A new row is written when the purpose has no history yet or the decision changed; the previous current row
 * is flipped first so the partial unique index is never violated.
 * Returns the list of real changes (absent history counts as "not granted") for events/analytics after commit.
 */
async function recordDecisions({ userId, eventId, decisions, source, formVersion = null, purposeTexts = {}, ip = null, transaction }) {
  const current = await currentMap(userId, eventId, transaction);
  const changes = [];
  for (const [purpose, granted] of Object.entries(decisions)) {
    const existing = current.get(purpose);
    if (existing && existing.granted === granted) continue;
    if (existing) await existing.update({ isCurrent: false }, { transaction });
    await models.ConsentRecord.create({ userId, eventId, purpose, granted, isCurrent: true, source, formVersion, ip, purposeText: purposeTexts[purpose] || null }, { transaction });
    if (granted !== Boolean(existing && existing.granted)) changes.push({ purpose, granted });
  }
  return changes;
}

/** After commit: `consent.changed` + analytics for every real change (no PII in metadata). */
function announce(transaction, { event, userId, changes, req }) {
  transaction.afterCommit(() => {
    for (const c of changes) {
      bus.emit('consent.changed', { event, userId, purpose: c.purpose, granted: c.granted });
      analytics.track(C.ANALYTICS.CONSENT_CHANGED, { req, eventId: event.id, organizationId: event.organizationId, userId, metadata: { purpose: c.purpose, granted: c.granted } });
    }
  });
}

/** Current state of every purpose for the attendee (screen MA "Privacy & consents"). */
async function getStates(userId, eventId) {
  const current = await currentMap(userId, eventId);
  return PURPOSES.map((purpose) => {
    const r = current.get(purpose);
    return { purpose, granted: Boolean(r && r.granted), since: r ? r.createdAt : null, source: r ? r.source : null, formVersion: r ? r.formVersion : null };
  });
}

module.exports = { PURPOSES, recordDecisions, announce, getStates };
