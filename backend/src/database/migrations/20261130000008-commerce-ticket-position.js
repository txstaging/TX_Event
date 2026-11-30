'use strict';

/**
 * Mobile app v3 — «التذكرة 1، 2، 3» (M-09b, M-10a, M-10c): order lines and tickets keep the order in which the buyer
 * entered them, so the ticket list of an order is stable (creation timestamps of rows written in one transaction can tie).
 *
 * Follow-up to 20261130000003-commerce-mobile. Written with IF [NOT] EXISTS on purpose: an early copy of that
 * migration already created these two columns in some local databases — there this migration changes nothing.
 */
module.exports = {
  async up(q) {
    await q.sequelize.transaction(async (transaction) => {
      await q.sequelize.query('ALTER TABLE order_items ADD COLUMN IF NOT EXISTS position INTEGER NOT NULL DEFAULT 0', { transaction });
      await q.sequelize.query('ALTER TABLE tickets ADD COLUMN IF NOT EXISTS position INTEGER NOT NULL DEFAULT 0', { transaction });
    });
  },

  async down(q) {
    await q.sequelize.transaction(async (transaction) => {
      await q.sequelize.query('ALTER TABLE tickets DROP COLUMN IF EXISTS position', { transaction });
      await q.sequelize.query('ALTER TABLE order_items DROP COLUMN IF EXISTS position', { transaction });
    });
  },
};
