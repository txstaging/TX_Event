'use strict';

/**
 * Mobile app v3 (Figma `04 — Mobile App UI`, sections 01–11) — shared foundation used by several modules:
 *   users          first/last name, company, bio, attendee-list switch, onboarding, notification preferences
 *   organizations  public organizer profile (M-08e): about, logo, city, verified, founded year
 *   interests      platform catalogue (M-03c, M-14h, Home «استكشف حسب اهتمامك») + links to users and events
 */
const ts = (S) => ({ created_at: { type: S.DATE, allowNull: false }, updated_at: { type: S.DATE, allowNull: false } });

module.exports = {
  async up(q, S) {
    await q.sequelize.transaction(async (transaction) => {
      const o = { transaction };
      await q.addColumn('users', 'first_name', { type: S.STRING(80) }, o);
      await q.addColumn('users', 'last_name', { type: S.STRING(80) }, o);
      await q.addColumn('users', 'company', { type: S.STRING(160) }, o);
      await q.addColumn('users', 'bio', { type: S.STRING(160) }, o);
      await q.addColumn('users', 'attendee_list_visible', { type: S.BOOLEAN, allowNull: false, defaultValue: true }, o);
      await q.addColumn('users', 'onboarding_completed_at', { type: S.DATE }, o);
      await q.addColumn('users', 'notification_prefs', { type: S.JSONB, allowNull: false, defaultValue: {} }, o);
      await q.addColumn('users', 'deleted_at', { type: S.DATE }, o);

      await q.addColumn('organizations', 'about', { type: S.JSONB, allowNull: false, defaultValue: {} }, o);
      await q.addColumn('organizations', 'logo_url', { type: S.STRING(500) }, o);
      await q.addColumn('organizations', 'city', { type: S.STRING(100) }, o);
      await q.addColumn('organizations', 'verified', { type: S.BOOLEAN, allowNull: false, defaultValue: false }, o);
      await q.addColumn('organizations', 'founded_year', { type: S.INTEGER }, o);

      await q.createTable('interests', {
        id: { type: S.UUID, primaryKey: true },
        key: { type: S.STRING(60), allowNull: false, unique: true },
        name: { type: S.JSONB, allowNull: false, defaultValue: {} },
        icon: { type: S.STRING(60) },
        image_url: { type: S.STRING(500) },
        sort_order: { type: S.INTEGER, allowNull: false, defaultValue: 0 },
        active: { type: S.BOOLEAN, allowNull: false, defaultValue: true },
        ...ts(S),
      }, o);
      await q.createTable('user_interests', {
        id: { type: S.UUID, primaryKey: true },
        user_id: { type: S.UUID, allowNull: false, references: { model: 'users', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE' },
        interest_id: { type: S.UUID, allowNull: false, references: { model: 'interests', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE' },
        ...ts(S),
      }, o);
      await q.addIndex('user_interests', ['user_id', 'interest_id'], { unique: true, name: 'user_interests_user_id_interest_id', transaction });
      await q.addIndex('user_interests', ['interest_id'], { name: 'user_interests_interest_id', transaction });
      await q.createTable('event_interests', {
        id: { type: S.UUID, primaryKey: true },
        event_id: { type: S.UUID, allowNull: false, references: { model: 'events', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE' },
        interest_id: { type: S.UUID, allowNull: false, references: { model: 'interests', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE' },
        ...ts(S),
      }, o);
      await q.addIndex('event_interests', ['event_id', 'interest_id'], { unique: true, name: 'event_interests_event_id_interest_id', transaction });
      await q.addIndex('event_interests', ['interest_id'], { name: 'event_interests_interest_id', transaction });
    });
  },

  async down(q) {
    await q.sequelize.transaction(async (transaction) => {
      const o = { transaction };
      for (const t of ['event_interests', 'user_interests', 'interests']) await q.dropTable(t, o);
      for (const c of ['founded_year', 'verified', 'city', 'logo_url', 'about']) await q.removeColumn('organizations', c, o);
      for (const c of ['deleted_at', 'notification_prefs', 'onboarding_completed_at', 'attendee_list_visible', 'bio', 'company', 'last_name', 'first_name']) await q.removeColumn('users', c, o);
    });
  },
};
