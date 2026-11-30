'use strict';

/**
 * Column helpers that keep every model definition short and consistent.
 *
 *   const { col } = require('../../shared/modelHelpers');
 *   Event.init({ id: col.pk(), name: col.json({}), status: col.enum(EVENT_STATUS, 'draft') }, { sequelize, ... })
 *
 * Enumerations are stored as VARCHAR + `isIn` validation (NOT native Postgres ENUM types) so adding a
 * state never requires an `ALTER TYPE` migration.
 */
const { DataTypes } = require('sequelize');

const col = {
  /** UUID primary key. */
  pk: () => ({ type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true }),
  /** UUID foreign key column (association constraints are declared in `associate`). */
  fk: (allowNull = false) => ({ type: DataTypes.UUID, allowNull }),
  str: (len = 255, opts = {}) => ({ type: DataTypes.STRING(len), allowNull: true, ...opts }),
  strReq: (len = 255, opts = {}) => ({ type: DataTypes.STRING(len), allowNull: false, ...opts }),
  text: (opts = {}) => ({ type: DataTypes.TEXT, allowNull: true, ...opts }),
  int: (defaultValue = 0, opts = {}) => ({ type: DataTypes.INTEGER, allowNull: false, defaultValue, ...opts }),
  intNull: (opts = {}) => ({ type: DataTypes.INTEGER, allowNull: true, ...opts }),
  bool: (defaultValue = false) => ({ type: DataTypes.BOOLEAN, allowNull: false, defaultValue }),
  date: (opts = {}) => ({ type: DataTypes.DATE, allowNull: true, ...opts }),
  dateReq: (opts = {}) => ({ type: DataTypes.DATE, allowNull: false, ...opts }),
  json: (defaultValue = {}, opts = {}) => ({ type: DataTypes.JSONB, allowNull: false, defaultValue, ...opts }),
  jsonNull: (opts = {}) => ({ type: DataTypes.JSONB, allowNull: true, ...opts }),
  /** Enumerated string column validated against the values of a constants object. */
  enum: (constantsObject, defaultValue, opts = {}) => ({
    type: DataTypes.STRING(40),
    allowNull: false,
    ...(defaultValue !== undefined ? { defaultValue } : {}),
    validate: { isIn: [Object.values(constantsObject)] },
    ...opts,
  }),
};

/** Default model options: explicit table name, snake_case columns (set globally in database/options.js). */
const opts = (sequelize, modelName, tableName, extra = {}) => ({ sequelize, modelName, tableName, ...extra });

/**
 * Columns shared by every publishable CMS record (EV-006: authored source, edited-by, version,
 * publication timestamps): speakers, partners, FAQ, pages, venues, sessions…
 */
const cmsColumns = () => {
  const C = require('./constants');
  return {
    status: col.enum(C.CONTENT_STATUS, 'draft'),
    version: col.int(1),
    createdBy: col.fk(true),
    updatedBy: col.fk(true),
    publishedBy: col.fk(true),
    publishedAt: col.date(),
  };
};

module.exports = { DataTypes, col, opts, cmsColumns };
