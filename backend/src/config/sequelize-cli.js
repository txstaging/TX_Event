'use strict';

/**
 * Configuration consumed by `sequelize-cli` (migrations / seeders).
 * Shares the exact same settings as the running application.
 */
const { buildSequelizeOptions } = require('../database/options');
const config = require('./index');

const options = buildSequelizeOptions(config);
const entry = config.db.url ? { url: config.db.url, ...options } : { ...options };

module.exports = {
  development: entry,
  test: entry,
  production: entry,
};
