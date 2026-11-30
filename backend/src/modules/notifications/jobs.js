'use strict';

const delivery = require('./delivery.service');
const reminders = require('./reminders.service');

module.exports = [
  /** Idempotent: claims work with FOR UPDATE SKIP LOCKED, so several API instances may run it (OP-003). */
  { name: 'notifications.dispatch', run: () => delivery.dispatchDue() },
  /** M-16a: «تبدأ جلستك بعد 15 دقيقة». Idempotent: one reminder per (session, user, start time) by unique key. */
  { name: 'notifications.session-reminders', run: () => reminders.sendSessionReminders() },
];
