'use strict';

/**
 * Mobile app v3 — account & app-level content (Figma sections 01 «Splash & sign-in» and 09 «Account & settings»):
 *   user_identities   Apple / Google account linked to a user (M-02)
 *   app_documents     terms of use + privacy policy, bilingual (M-14j)
 *   help_faq_items    help-centre questions (M-14e)
 *   support_tickets   «راسل فريق الدعم» / «أبلغ عن مشكلة في التطبيق» (M-14e)
 */
const ts = (S) => ({ created_at: { type: S.DATE, allowNull: false }, updated_at: { type: S.DATE, allowNull: false } });

module.exports = {
  async up(q, S) {
    await q.sequelize.transaction(async (transaction) => {
      const o = { transaction };

      await q.createTable('user_identities', {
        id: { type: S.UUID, primaryKey: true },
        user_id: { type: S.UUID, allowNull: false, references: { model: 'users', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE' },
        provider: { type: S.STRING(40), allowNull: false },
        subject: { type: S.STRING(255), allowNull: false },
        email: { type: S.STRING(255) },
        last_login_at: { type: S.DATE },
        ...ts(S),
      }, o);
      await q.addIndex('user_identities', ['provider', 'subject'], { unique: true, name: 'user_identities_provider_subject', transaction });
      await q.addIndex('user_identities', ['user_id'], { name: 'user_identities_user_id', transaction });

      await q.createTable('app_documents', {
        id: { type: S.UUID, primaryKey: true },
        kind: { type: S.STRING(40), allowNull: false, unique: true },
        title: { type: S.JSONB, allowNull: false, defaultValue: {} },
        sections: { type: S.JSONB, allowNull: false, defaultValue: [] },
        version: { type: S.INTEGER, allowNull: false, defaultValue: 1 },
        updated_by: { type: S.UUID },
        ...ts(S),
      }, o);

      await q.createTable('help_faq_items', {
        id: { type: S.UUID, primaryKey: true },
        question: { type: S.JSONB, allowNull: false, defaultValue: {} },
        answer: { type: S.JSONB, allowNull: false, defaultValue: {} },
        sort_order: { type: S.INTEGER, allowNull: false, defaultValue: 0 },
        active: { type: S.BOOLEAN, allowNull: false, defaultValue: true },
        created_by: { type: S.UUID },
        updated_by: { type: S.UUID },
        ...ts(S),
      }, o);
      await q.addIndex('help_faq_items', ['active', 'sort_order'], { name: 'help_faq_items_active_sort_order', transaction });

      await q.createTable('support_tickets', {
        id: { type: S.UUID, primaryKey: true },
        number: { type: S.INTEGER, allowNull: false, unique: true },
        user_id: { type: S.UUID, references: { model: 'users', key: 'id' }, onDelete: 'SET NULL', onUpdate: 'CASCADE' },
        kind: { type: S.STRING(40), allowNull: false, defaultValue: 'support' },
        status: { type: S.STRING(40), allowNull: false, defaultValue: 'open' },
        email: { type: S.STRING(255), allowNull: false },
        name: { type: S.STRING(160) },
        subject: { type: S.STRING(200) },
        message: { type: S.TEXT, allowNull: false },
        language: { type: S.STRING(8) },
        context: { type: S.JSONB, allowNull: false, defaultValue: {} },
        ...ts(S),
      }, o);
      await q.addIndex('support_tickets', ['user_id'], { name: 'support_tickets_user_id', transaction });
      await q.addIndex('support_tickets', ['status', 'created_at'], { name: 'support_tickets_status_created_at', transaction });
    });
  },

  async down(q) {
    await q.sequelize.transaction(async (transaction) => {
      for (const t of ['support_tickets', 'help_faq_items', 'app_documents', 'user_identities']) await q.dropTable(t, { transaction });
    });
  },
};
