'use strict';

const service = require('./news.service');

/** Publish scheduled items whose time has come (NH-004). Idempotent: rows are claimed with SKIP LOCKED. */
module.exports = [{ name: 'news.publish-due', run: () => service.publishDue() }];
