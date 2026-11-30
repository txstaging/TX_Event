'use strict';

/**
 * Explicit confirmation of Copilot-proposed actions (AIC-008, AIC-009). The proposal only stores a hashed token;
 * nothing happens until the user confirms, and permissions are re-checked at execution time (never trusted from
 * the proposal).
 */
const { models, sequelize } = require('../../database');
const C = require('../../shared/constants');
const access = require('../commerce/access.service');
const analytics = require('../../shared/services/analytics');
const audit = require('../../shared/services/audit');
const { sha256 } = require('../../shared/crypto');
const { notFound, conflict, gone, forbidden, notImplemented } = require('../../shared/errors');

async function saveSession({ user, action, transaction }) {
  const session = await models.Session.findOne({ where: { id: action.payload.sessionId, eventId: action.eventId, status: 'published' }, transaction });
  if (!session) throw notFound('Session');
  const room = session.roomId ? await models.Room.findOne({ where: { id: session.roomId, eventId: action.eventId }, transaction }) : null;
  const rights = (await access.evaluateForUser({ eventId: action.eventId, userId: user.id, sessions: [session], rooms: room ? [room] : [] })).get(session.id);
  if (rights.status === C.ACCESS.PROHIBITED) throw forbidden('Your pass does not give access to this session', rights.reasonCode || 'PASS_PROHIBITED');
  await models.SavedSession.findOrCreate({ where: { userId: user.id, sessionId: session.id }, defaults: { userId: user.id, eventId: action.eventId, sessionId: session.id }, transaction });
  return { sessionId: session.id };
}

const EXECUTORS = {
  save_session: saveSession,
  request_meeting: async () => {
    // Meeting rules (quotas, conflicts, consent) live in the networking module; the Copilot never bypasses them.
    throw notImplemented('Meeting requests cannot be confirmed from the Copilot', 'ACTION_NOT_SUPPORTED');
  },
};

async function confirm({ req, user, token }) {
  const result = await sequelize.transaction(async (transaction) => {
    const action = await models.PendingAction.findOne({ where: { tokenHash: sha256(token), userId: user.id }, transaction, lock: transaction.LOCK.UPDATE });
    if (!action) throw notFound('Action');
    if (action.consumedAt) throw conflict('This action was already confirmed', 'ACTION_ALREADY_CONFIRMED');
    if (action.expiresAt < new Date()) throw gone('This confirmation has expired', 'ACTION_EXPIRED');
    const cfg = await models.AIConfig.findOne({ where: { eventId: action.eventId }, transaction });
    if (!cfg || cfg.answerOnly) throw conflict('Actions from the Copilot are disabled for this event', 'ACTIONS_DISABLED');
    const outcome = await EXECUTORS[action.type]({ user, action, transaction });
    await action.update({ consumedAt: new Date() }, { transaction });
    await audit.record(req, { eventId: action.eventId, action: 'ai.action_confirmed', objectType: action.type, objectId: action.id, after: outcome, transaction });
    return { action, outcome };
  });
  if (result.action.type === 'save_session') analytics.track(C.ANALYTICS.SESSION_SAVED, { eventId: result.action.eventId, userId: user.id, metadata: { source: 'copilot' } });
  return { type: result.action.type, status: 'confirmed', ...result.outcome };
}

module.exports = { confirm };
