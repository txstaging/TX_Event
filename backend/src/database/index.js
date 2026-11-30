'use strict';

/**
 * Database bootstrap.
 *
 *  - creates the Sequelize instance
 *  - auto-loads every model file found at  src/modules/<module>/models.js   (each exports `define(sequelize)`)
 *  - runs every `associate(models)` hook after all models exist
 *
 * To add a new table: add a model to the right module's `models.js` and write a migration.
 * Nothing else needs to be registered.
 */
const fs = require('fs');
const path = require('path');
const { Sequelize } = require('sequelize');
const config = require('../config');
const { buildSequelizeOptions } = require('./options');

const options = buildSequelizeOptions(config);
const sequelize = config.db.url ? new Sequelize(config.db.url, options) : new Sequelize(options);

const models = {};
const modulesDir = path.join(__dirname, '..', 'modules');

for (const mod of fs.readdirSync(modulesDir, { withFileTypes: true })) {
  if (!mod.isDirectory()) continue;
  const file = path.join(modulesDir, mod.name, 'models.js');
  if (!fs.existsSync(file)) continue;
  const defined = require(file).define(sequelize);
  for (const model of Object.values(defined)) models[model.name] = model;
}

for (const model of Object.values(models)) {
  if (typeof model.associate === 'function') model.associate(models);
}

module.exports = { sequelize, Sequelize, models };
