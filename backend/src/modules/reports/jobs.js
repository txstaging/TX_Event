'use strict';

const exportsService = require('./exports.service');

module.exports = [
  { name: 'reports.exports.generate', run: () => exportsService.runQueued() },
  { name: 'reports.exports.expire', run: () => exportsService.expireOld() },
];
