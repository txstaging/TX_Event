'use strict';

/**
 * Mobile app v3 · section 11 «Volunteering» (M-17a…M-17e):
 *   volunteer_opportunities   one call for volunteers of an event (shift, deadline, perks, volunteers' gate)
 *   volunteer_roles           roles of an opportunity, each with its own capacity (`accepted_count` is the taken spots)
 *   volunteer_applications    one person's application: submitted → under_review → accepted | rejected | cancelled
 */
const ts = (S) => ({ created_at: { type: S.DATE, allowNull: false }, updated_at: { type: S.DATE, allowNull: false } });
const fk = (S, model, { allowNull = false, onDelete = 'CASCADE' } = {}) => ({ type: S.UUID, allowNull, references: { model, key: 'id' }, onDelete, onUpdate: 'CASCADE' });

module.exports = {
  async up(q, S) {
    await q.sequelize.transaction(async (transaction) => {
      const o = { transaction };

      await q.createTable('volunteer_opportunities', {
        id: { type: S.UUID, primaryKey: true },
        event_id: fk(S, 'events'),
        organization_id: fk(S, 'organizations'),
        title: { type: S.JSONB, allowNull: false, defaultValue: {} },
        description: { type: S.JSONB, allowNull: false, defaultValue: {} },
        status: { type: S.STRING(40), allowNull: false, defaultValue: 'draft' },
        shift_starts_at: { type: S.DATE, allowNull: false },
        shift_ends_at: { type: S.DATE, allowNull: false },
        application_deadline: { type: S.DATE, allowNull: false },
        venue_name: { type: S.JSONB, allowNull: false, defaultValue: {} },
        city: { type: S.STRING(100) },
        perks: { type: S.JSONB, allowNull: false, defaultValue: [] },
        respond_within_days: { type: S.INTEGER, allowNull: false, defaultValue: 3 },
        gate: { type: S.JSONB, allowNull: false, defaultValue: {} },
        report_at: { type: S.DATE },
        opened_at: { type: S.DATE },
        closed_at: { type: S.DATE },
        created_by: { type: S.UUID },
        updated_by: { type: S.UUID },
        ...ts(S),
      }, o);
      await q.addIndex('volunteer_opportunities', ['event_id'], { name: 'volunteer_opportunities_event_id', transaction });
      await q.addIndex('volunteer_opportunities', ['organization_id', 'status'], { name: 'volunteer_opportunities_organization_id_status', transaction });
      await q.addIndex('volunteer_opportunities', ['status', 'application_deadline'], { name: 'volunteer_opportunities_status_application_deadline', transaction });

      await q.createTable('volunteer_roles', {
        id: { type: S.UUID, primaryKey: true },
        event_id: fk(S, 'events'),
        opportunity_id: fk(S, 'volunteer_opportunities'),
        name: { type: S.JSONB, allowNull: false, defaultValue: {} },
        capacity: { type: S.INTEGER, allowNull: false, defaultValue: 0 },
        accepted_count: { type: S.INTEGER, allowNull: false, defaultValue: 0 },
        sort_order: { type: S.INTEGER, allowNull: false, defaultValue: 0 },
        ...ts(S),
      }, o);
      await q.addIndex('volunteer_roles', ['opportunity_id'], { name: 'volunteer_roles_opportunity_id', transaction });
      await q.addIndex('volunteer_roles', ['event_id'], { name: 'volunteer_roles_event_id', transaction });

      await q.createTable('volunteer_applications', {
        id: { type: S.UUID, primaryKey: true },
        event_id: fk(S, 'events'),
        opportunity_id: fk(S, 'volunteer_opportunities'),
        role_id: fk(S, 'volunteer_roles', { onDelete: 'RESTRICT' }),
        user_id: fk(S, 'users'),
        status: { type: S.STRING(40), allowNull: false, defaultValue: 'submitted' },
        phone: { type: S.STRING(40) },
        motivation: { type: S.STRING(500) },
        consent_at: { type: S.DATE },
        reviewed_at: { type: S.DATE },
        reviewed_by: { type: S.UUID },
        decided_at: { type: S.DATE },
        decided_by: { type: S.UUID },
        decision_reason_code: { type: S.STRING(40) },
        decision_message: { type: S.STRING(500) },
        cancelled_at: { type: S.DATE },
        pass_code: { type: S.STRING(20), unique: true },
        ...ts(S),
      }, o);
      await q.addIndex('volunteer_applications', ['event_id', 'user_id', 'status'], { name: 'volunteer_applications_event_id_user_id_status', transaction });
      await q.addIndex('volunteer_applications', ['opportunity_id', 'status'], { name: 'volunteer_applications_opportunity_id_status', transaction });
      await q.addIndex('volunteer_applications', ['role_id'], { name: 'volunteer_applications_role_id', transaction });
      await q.addIndex('volunteer_applications', ['user_id'], { name: 'volunteer_applications_user_id', transaction });
      // One live application per person per opportunity (a cancelled one may be replaced by a new application).
      await q.addIndex('volunteer_applications', ['opportunity_id', 'user_id'], {
        unique: true, name: 'volunteer_applications_one_per_user', where: { status: { [S.Op.ne]: 'cancelled' } }, transaction,
      });
    });
  },

  async down(q) {
    await q.sequelize.transaction(async (transaction) => {
      for (const t of ['volunteer_applications', 'volunteer_roles', 'volunteer_opportunities']) await q.dropTable(t, { transaction });
    });
  },
};
