'use strict';

/**
 * Mobile app v3 — community (section 07, M-12a…h) and event groups (M-11i posts, M-11j chat):
 *   communities          one per event (`kind = event`, created lazily) + TX communities (`kind = tx`, platform team)
 *   community_members    membership with the read marker (`last_read_at`) and presence (`last_seen_at`)
 *   community_interests  interests a TX community is about («يطابق 3 من اهتماماتك»)
 *   community_posts / community_comments / community_likes    the «المنشورات» tab
 *   community_messages   the single public group chat («المحادثة») — there are no private messages
 *   community_reports    M-12h reports reviewed by the platform team
 */
const ts = (S) => ({ created_at: { type: S.DATE, allowNull: false }, updated_at: { type: S.DATE, allowNull: false } });
const pk = (S) => ({ type: S.UUID, primaryKey: true });
const ref = (S, model, { allowNull = false, onDelete = 'CASCADE' } = {}) => ({ type: S.UUID, allowNull, references: { model, key: 'id' }, onDelete, onUpdate: 'CASCADE' });
/** Moderation columns shared by posts, comments and messages. */
const moderation = (S) => ({
  status: { type: S.STRING(40), allowNull: false, defaultValue: 'visible' },
  hidden_at: { type: S.DATE },
  hidden_by: { type: S.UUID },
  hidden_reason: { type: S.STRING(40) },
});

const TABLES = ['community_reports', 'community_messages', 'community_likes', 'community_comments', 'community_posts', 'community_interests', 'community_members', 'communities'];

module.exports = {
  async up(q, S) {
    await q.sequelize.transaction(async (transaction) => {
      const o = { transaction };
      const index = (table, fields, extra = {}) => q.addIndex(table, fields, { name: `${table}_${fields.join('_')}`, transaction, ...extra });

      await q.createTable('communities', {
        id: pk(S),
        kind: { type: S.STRING(40), allowNull: false },
        event_id: ref(S, 'events', { allowNull: true }),
        name: { type: S.JSONB, allowNull: false, defaultValue: {} },
        tagline: { type: S.JSONB, allowNull: false, defaultValue: {} },
        description: { type: S.JSONB, allowNull: false, defaultValue: {} },
        rules: { type: S.JSONB, allowNull: false, defaultValue: [] },
        image_url: { type: S.STRING(500) },
        official: { type: S.BOOLEAN, allowNull: false, defaultValue: false },
        featured: { type: S.BOOLEAN, allowNull: false, defaultValue: false },
        status: { type: S.STRING(40), allowNull: false, defaultValue: 'active' },
        member_count: { type: S.INTEGER, allowNull: false, defaultValue: 0 },
        post_count: { type: S.INTEGER, allowNull: false, defaultValue: 0 },
        created_by: { type: S.UUID },
        ...ts(S),
      }, o);
      await index('communities', ['event_id'], { unique: true }); // one group per event (NULLs are distinct)
      await index('communities', ['kind', 'status']);

      await q.createTable('community_members', {
        id: pk(S),
        community_id: ref(S, 'communities'),
        user_id: ref(S, 'users'),
        role: { type: S.STRING(40), allowNull: false, defaultValue: 'member' },
        last_read_at: { type: S.DATE },
        last_seen_at: { type: S.DATE },
        ...ts(S),
      }, o);
      await index('community_members', ['community_id', 'user_id'], { unique: true });
      await index('community_members', ['user_id']);
      await index('community_members', ['community_id', 'last_seen_at']);

      await q.createTable('community_interests', {
        id: pk(S),
        community_id: ref(S, 'communities'),
        interest_id: ref(S, 'interests'),
        ...ts(S),
      }, o);
      await index('community_interests', ['community_id', 'interest_id'], { unique: true });
      await index('community_interests', ['interest_id']);

      await q.createTable('community_posts', {
        id: pk(S),
        community_id: ref(S, 'communities'),
        user_id: ref(S, 'users'),
        type: { type: S.STRING(40), allowNull: false, defaultValue: 'post' },
        body: { type: S.TEXT, allowNull: false },
        image_url: { type: S.STRING(500) },
        linked_event_id: ref(S, 'events', { allowNull: true, onDelete: 'SET NULL' }),
        pinned: { type: S.BOOLEAN, allowNull: false, defaultValue: false },
        from_organizer: { type: S.BOOLEAN, allowNull: false, defaultValue: false },
        like_count: { type: S.INTEGER, allowNull: false, defaultValue: 0 },
        comment_count: { type: S.INTEGER, allowNull: false, defaultValue: 0 },
        ...moderation(S),
        ...ts(S),
      }, o);
      await index('community_posts', ['community_id', 'status', 'created_at']);
      await index('community_posts', ['user_id']);

      await q.createTable('community_comments', {
        id: pk(S),
        community_id: ref(S, 'communities'),
        post_id: ref(S, 'community_posts'),
        user_id: ref(S, 'users'),
        parent_id: ref(S, 'community_comments', { allowNull: true }),
        body: { type: S.TEXT, allowNull: false },
        like_count: { type: S.INTEGER, allowNull: false, defaultValue: 0 },
        ...moderation(S),
        ...ts(S),
      }, o);
      await index('community_comments', ['post_id', 'status', 'created_at']);
      await index('community_comments', ['parent_id']);
      await index('community_comments', ['user_id']);

      await q.createTable('community_likes', {
        id: pk(S),
        user_id: ref(S, 'users'),
        target_type: { type: S.STRING(40), allowNull: false }, // post | comment
        target_id: { type: S.UUID, allowNull: false },
        ...ts(S),
      }, o);
      await index('community_likes', ['user_id', 'target_type', 'target_id'], { unique: true });
      await index('community_likes', ['target_type', 'target_id']);

      await q.createTable('community_messages', {
        id: pk(S),
        community_id: ref(S, 'communities'),
        user_id: ref(S, 'users'),
        body: { type: S.TEXT, allowNull: false },
        ...moderation(S),
        ...ts(S),
      }, o);
      await index('community_messages', ['community_id', 'created_at']);
      await index('community_messages', ['user_id']);

      await q.createTable('community_reports', {
        id: pk(S),
        community_id: ref(S, 'communities'),
        reporter_id: ref(S, 'users'),
        target_type: { type: S.STRING(40), allowNull: false }, // post | comment
        target_id: { type: S.UUID, allowNull: false },
        reason: { type: S.STRING(40), allowNull: false },
        note: { type: S.STRING(500) },
        status: { type: S.STRING(40), allowNull: false, defaultValue: 'open' },
        resolution: { type: S.STRING(40) }, // hide | dismiss
        resolution_note: { type: S.STRING(500) },
        resolved_by: { type: S.UUID },
        resolved_at: { type: S.DATE },
        ...ts(S),
      }, o);
      await index('community_reports', ['reporter_id', 'target_type', 'target_id'], { unique: true }); // one report per person per item
      await index('community_reports', ['status', 'created_at']);
      await index('community_reports', ['target_type', 'target_id']);
    });
  },

  async down(q) {
    await q.sequelize.transaction(async (transaction) => {
      for (const t of TABLES) await q.dropTable(t, { transaction });
    });
  },
};
