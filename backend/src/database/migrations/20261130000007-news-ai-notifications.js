'use strict';

/**
 * Mobile app v3 — section 08 (news, AI events assistant, Copilot help) and the notification inbox (M-16a/b):
 *   news_items        platform-wide editorial items (M-13a/b): `event_id` becomes nullable, `scope` tells them apart
 *   news_categories   editable chips of the News tab («استثمار», «تقنية», …)
 *   copilot_queries   diagnostics of the platform assistants (no event): `event_id` nullable, `kind`, `conversation_id`
 *   copilot_feedback  feedback on those answers: `event_id` nullable
 *   user_notifications per-user system notifications (payment due, session reminder, volunteer decision, reply…)
 */
const crypto = require('crypto');

const ts = (S) => ({ created_at: { type: S.DATE, allowNull: false }, updated_at: { type: S.DATE, allowNull: false } });

const DEFAULT_CATEGORIES = [
  ['investment', { en: 'Investment', ar: 'استثمار' }],
  ['technology', { en: 'Technology', ar: 'تقنية' }],
  ['tips', { en: 'Tips', ar: 'نصائح' }],
  ['uae', { en: 'UAE', ar: 'الإمارات' }],
  ['saudi', { en: 'Saudi Arabia', ar: 'السعودية' }],
  ['egypt', { en: 'Egypt', ar: 'مصر' }],
];

module.exports = {
  async up(q, S) {
    await q.sequelize.transaction(async (transaction) => {
      const o = { transaction };

      await q.changeColumn('news_items', 'event_id', { type: S.UUID, allowNull: true }, o);
      await q.addColumn('news_items', 'scope', { type: S.STRING(40), allowNull: false, defaultValue: 'event' }, o);
      await q.addColumn('news_items', 'category_key', { type: S.STRING(60) }, o);
      await q.addColumn('news_items', 'related_event_id', { type: S.UUID }, o);
      await q.addColumn('news_items', 'related_event_note', { type: S.JSONB, allowNull: false, defaultValue: {} }, o);
      await q.addColumn('news_items', 'read_minutes', { type: S.INTEGER }, o);
      await q.addColumn('news_items', 'featured', { type: S.BOOLEAN, allowNull: false, defaultValue: false }, o);
      await q.addColumn('news_items', 'image_url', { type: S.STRING(500) }, o);
      await q.addIndex('news_items', ['scope', 'status', 'published_at'], { name: 'news_items_scope_status_published_at', transaction });

      await q.createTable('news_categories', {
        id: { type: S.UUID, primaryKey: true },
        key: { type: S.STRING(60), allowNull: false, unique: true },
        name: { type: S.JSONB, allowNull: false, defaultValue: {} },
        sort_order: { type: S.INTEGER, allowNull: false, defaultValue: 0 },
        active: { type: S.BOOLEAN, allowNull: false, defaultValue: true },
        ...ts(S),
      }, o);
      const now = new Date();
      await q.bulkInsert('news_categories', DEFAULT_CATEGORIES.map(([key, name], i) => ({ id: crypto.randomUUID(), key, name: JSON.stringify(name), sort_order: i + 1, active: true, created_at: now, updated_at: now })), o);

      await q.changeColumn('copilot_queries', 'event_id', { type: S.UUID, allowNull: true }, o);
      await q.addColumn('copilot_queries', 'kind', { type: S.STRING(20), allowNull: false, defaultValue: 'copilot' }, o);
      await q.addColumn('copilot_queries', 'conversation_id', { type: S.STRING(40) }, o);
      await q.changeColumn('copilot_feedback', 'event_id', { type: S.UUID, allowNull: true }, o);

      await q.createTable('user_notifications', {
        id: { type: S.UUID, primaryKey: true },
        user_id: { type: S.UUID, allowNull: false, references: { model: 'users', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE' },
        event_id: { type: S.UUID },
        type: { type: S.STRING(40), allowNull: false },
        category: { type: S.STRING(40), allowNull: false },
        title: { type: S.JSONB, allowNull: false, defaultValue: {} },
        body: { type: S.JSONB, allowNull: false, defaultValue: {} },
        action_type: { type: S.STRING(40) },
        action_target_id: { type: S.STRING(80) },
        dedupe_key: { type: S.STRING(200), unique: true },
        read_at: { type: S.DATE },
        ...ts(S),
      }, o);
      await q.addIndex('user_notifications', ['user_id', 'created_at'], { name: 'user_notifications_user_id_created_at', transaction });
      await q.addIndex('user_notifications', ['user_id', 'read_at'], { name: 'user_notifications_user_id_read_at', transaction });
    });
  },

  async down(q, S) {
    await q.sequelize.transaction(async (transaction) => {
      const o = { transaction };
      await q.dropTable('user_notifications', o);

      // Rows without an event cannot exist once `event_id` is NOT NULL again.
      await q.sequelize.query('DELETE FROM copilot_feedback WHERE event_id IS NULL', o);
      await q.sequelize.query('DELETE FROM copilot_queries WHERE event_id IS NULL', o);
      await q.changeColumn('copilot_feedback', 'event_id', { type: S.UUID, allowNull: false }, o);
      await q.removeColumn('copilot_queries', 'conversation_id', o);
      await q.removeColumn('copilot_queries', 'kind', o);
      await q.changeColumn('copilot_queries', 'event_id', { type: S.UUID, allowNull: false }, o);

      await q.dropTable('news_categories', o);
      await q.sequelize.query('DELETE FROM news_items WHERE event_id IS NULL', o);
      await q.removeIndex('news_items', 'news_items_scope_status_published_at', o);
      for (const c of ['image_url', 'featured', 'read_minutes', 'related_event_note', 'related_event_id', 'category_key', 'scope']) await q.removeColumn('news_items', c, o);
      await q.changeColumn('news_items', 'event_id', { type: S.UUID, allowNull: false }, o);
    });
  },
};
