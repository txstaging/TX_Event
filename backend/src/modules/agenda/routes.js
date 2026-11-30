'use strict';

/**
 * Agenda module.
 *  Admin:    /v1/admin/events/:eventId/{session-types,sessions,agenda/grid,agenda/reference,preview/agenda}
 *  Attendee: /v1/events/:eventId/{agenda,sessions/:id,sessions/:id/book}, /v1/me/agenda
 */
const express = require('express');

const router = express.Router();
router.use(require('./admin.routes'));
router.use(require('./public.routes'));

module.exports = router;
