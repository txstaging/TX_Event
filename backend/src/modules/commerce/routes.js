'use strict';

/**
 * Commerce module routes (paths relative to /v1). See the sub-routers for the endpoint list:
 *   admin.routes.js     organizer console  (passes, matrix, forms, orders, refunds, tickets, attendees)
 *   public.routes.js    attendee / mobile  (registration, consents, passes, orders, tickets, privacy)
 *   payments.routes.js  gateway webhook + dev simulator
 */
const express = require('express');

const router = express.Router();
router.use(require('./admin.routes'));
router.use(require('./public.routes'));
router.use(require('./payments.routes'));

module.exports = router;
