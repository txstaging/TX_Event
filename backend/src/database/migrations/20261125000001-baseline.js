'use strict';

/**
 * Baseline schema. Executes the frozen SQL file next to this migration.
 *
 * The SQL was generated once from the models (see 0001-baseline.sql). From now on NEVER edit it —
 * create a new migration for every schema change:
 *
 *     npm run db:migration:new -- add-something
 *
 * and write `up` / `down` with queryInterface (addColumn, createTable, addIndex, …).
 */
const fs = require('fs');
const path = require('path');

module.exports = {
  async up(queryInterface) {
    const sql = fs.readFileSync(path.join(__dirname, '0001-baseline.sql'), 'utf8');
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.sequelize.query(sql, { transaction, raw: true });
    });
  },

  async down(queryInterface) {
    // Dropping the whole schema is the only safe inverse of a baseline.
    await queryInterface.sequelize.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  },
};
