'use strict';

/**
 * Mobile app v3 — event space, venue map (M-11f):
 *   venues.gates                     [{ code, name { en, ar }, floorLabel }]  entrance gates drawn on the map
 *   rooms.walking_minutes_from_gate  { "<gate code>": minutes }                «3 دقائق سيرًا من البوابة A»
 */
module.exports = {
  async up(q, S) {
    await q.sequelize.transaction(async (transaction) => {
      const o = { transaction };
      await q.addColumn('venues', 'gates', { type: S.JSONB, allowNull: false, defaultValue: [] }, o);
      await q.addColumn('rooms', 'walking_minutes_from_gate', { type: S.JSONB, allowNull: false, defaultValue: {} }, o);
    });
  },

  async down(q) {
    await q.sequelize.transaction(async (transaction) => {
      const o = { transaction };
      await q.removeColumn('rooms', 'walking_minutes_from_gate', o);
      await q.removeColumn('venues', 'gates', o);
    });
  },
};
