'use strict';

/**
 * Directory module: speakers, partners/booths, content import, FAQ & pages, attendee-facing content.
 */
const express = require('express');

const router = express.Router();
router.use(require('./admin.routes'));
router.use(require('./content.routes'));
router.use(require('./public.routes'));

module.exports = router;
