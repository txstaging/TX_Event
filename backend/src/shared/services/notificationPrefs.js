'use strict';

/**
 * Per-person notification switches (mobile M-14d), stored in `user.notificationPrefs` as `{ key: boolean }`.
 *
 *   const prefs = require('../../shared/services/notificationPrefs');
 *   if (!prefs.isEnabled(user, C.NOTIFICATION_PREF.EVENT_REMINDERS)) return;   // skip this person
 *
 * Rules: a key the person never touched is ON (except NOTIFICATION_PREF_DEFAULT_OFF, e.g. the weekly news digest); locked keys (payment reminders) are ALWAYS on, whatever is stored.
 * Unknown keys are treated as on, so a notification type without a switch is never silently dropped.
 */
const { NOTIFICATION_PREF, NOTIFICATION_PREF_LOCKED, NOTIFICATION_PREF_DEFAULT_OFF } = require('../constants');

const KEYS = Object.values(NOTIFICATION_PREF);
const isLocked = (key) => NOTIFICATION_PREF_LOCKED.includes(key);

/** `user` may be a model instance, a plain object, or just the stored prefs-carrying row. */
function isEnabled(user, key) {
  if (isLocked(key)) return true;
  const prefs = (user && user.notificationPrefs) || {};
  if (prefs[key] === undefined) return !NOTIFICATION_PREF_DEFAULT_OFF.includes(key);
  return prefs[key] !== false;
}

/** Every switch in screen order: [{ key, enabled, locked }]. */
const list = (user) => KEYS.map((key) => ({ key, enabled: isEnabled(user, key), locked: isLocked(key) }));

module.exports = { KEYS, isEnabled, isLocked, list };
