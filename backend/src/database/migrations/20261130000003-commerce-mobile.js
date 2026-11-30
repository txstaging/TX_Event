'use strict';

/**
 * Mobile app v3 — booking (M-09a…h) and «My tickets & orders» (M-08b, M-10a…c, M-15e/f):
 *   pass_types        gate label printed on the ticket (M-10b «البوابة A»)
 *   coupons           event-scoped discount codes (M-09c «EARLY10»)
 *   orders            discount, pay now / pay later, payment deadline + reminder, cancel reason, payment method
 *   payment_attempts  chosen method, card last 4, gateway failure code
 *   tickets           per-holder delivery (sent / opened / resent), hashed open-link token, amount paid per ticket
 * (`position` of order lines / tickets is added by 20261130000008-commerce-ticket-position.)
 */
const ts = (S) => ({ created_at: { type: S.DATE, allowNull: false }, updated_at: { type: S.DATE, allowNull: false } });

const ORDER_COLUMNS = ['discount_minor', 'coupon_id', 'coupon_code', 'payment_mode', 'payment_due_at', 'payment_reminder_sent_at', 'cancel_reason', 'payment_method', 'card_last4'];
const ATTEMPT_COLUMNS = ['method', 'card_last4', 'failure_code'];
const TICKET_COLUMNS = ['paid_minor', 'sent_at', 'opened_at', 'resent_count', 'last_resent_at', 'open_token_hash'];

module.exports = {
  async up(q, S) {
    await q.sequelize.transaction(async (transaction) => {
      const o = { transaction };

      await q.addColumn('pass_types', 'gate', { type: S.STRING(20) }, o);

      await q.createTable('coupons', {
        id: { type: S.UUID, primaryKey: true },
        event_id: { type: S.UUID, allowNull: false, references: { model: 'events', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE' },
        code: { type: S.STRING(40), allowNull: false },
        description: { type: S.STRING(200) },
        percent_off: { type: S.INTEGER },
        amount_off_minor: { type: S.INTEGER },
        max_redemptions: { type: S.INTEGER },
        redeemed_count: { type: S.INTEGER, allowNull: false, defaultValue: 0 },
        starts_at: { type: S.DATE },
        ends_at: { type: S.DATE },
        status: { type: S.STRING(40), allowNull: false, defaultValue: 'active' },
        created_by: { type: S.UUID },
        updated_by: { type: S.UUID },
        ...ts(S),
      }, o);
      await q.addIndex('coupons', ['event_id', 'code'], { unique: true, name: 'coupons_event_id_code', transaction });

      await q.addColumn('orders', 'discount_minor', { type: S.INTEGER, allowNull: false, defaultValue: 0 }, o);
      await q.addColumn('orders', 'coupon_id', { type: S.UUID }, o);
      await q.addColumn('orders', 'coupon_code', { type: S.STRING(40) }, o);
      await q.addColumn('orders', 'payment_mode', { type: S.STRING(40), allowNull: false, defaultValue: 'pay_now' }, o);
      await q.addColumn('orders', 'payment_due_at', { type: S.DATE }, o);
      await q.addColumn('orders', 'payment_reminder_sent_at', { type: S.DATE }, o);
      await q.addColumn('orders', 'cancel_reason', { type: S.STRING(40) }, o);
      await q.addColumn('orders', 'payment_method', { type: S.STRING(40) }, o);
      await q.addColumn('orders', 'card_last4', { type: S.STRING(4) }, o);
      await q.addIndex('orders', ['status', 'payment_due_at'], { name: 'orders_status_payment_due_at', transaction });

      await q.addColumn('payment_attempts', 'method', { type: S.STRING(40) }, o);
      await q.addColumn('payment_attempts', 'card_last4', { type: S.STRING(4) }, o);
      await q.addColumn('payment_attempts', 'failure_code', { type: S.STRING(60) }, o);

      await q.addColumn('tickets', 'paid_minor', { type: S.INTEGER, allowNull: false, defaultValue: 0 }, o);
      await q.addColumn('tickets', 'sent_at', { type: S.DATE }, o);
      await q.addColumn('tickets', 'opened_at', { type: S.DATE }, o);
      await q.addColumn('tickets', 'resent_count', { type: S.INTEGER, allowNull: false, defaultValue: 0 }, o);
      await q.addColumn('tickets', 'last_resent_at', { type: S.DATE }, o);
      await q.addColumn('tickets', 'open_token_hash', { type: S.STRING(64) }, o);
      await q.addIndex('tickets', ['open_token_hash'], { unique: true, name: 'tickets_open_token_hash', transaction });
      // Claiming tickets on sign-in: UPDATE … WHERE holder_email = :email AND holder_user_id IS NULL
      await q.addIndex('tickets', ['holder_email'], { name: 'tickets_holder_email', transaction });

      // Existing tickets: what was paid for each one (order total shared in proportion to the unit price).
      await q.sequelize.query(
        `UPDATE tickets t
            SET paid_minor = ROUND(o.total_minor::numeric * oi.unit_price_minor / o.subtotal_minor)
           FROM orders o, order_items oi
          WHERE o.id = t.order_id AND oi.id = t.order_item_id AND o.subtotal_minor > 0`,
        o,
      );
    });
  },

  async down(q) {
    await q.sequelize.transaction(async (transaction) => {
      const o = { transaction };
      await q.removeIndex('tickets', 'tickets_holder_email', o);
      await q.removeIndex('tickets', 'tickets_open_token_hash', o);
      for (const c of TICKET_COLUMNS) await q.removeColumn('tickets', c, o);
      for (const c of ATTEMPT_COLUMNS) await q.removeColumn('payment_attempts', c, o);
      await q.removeIndex('orders', 'orders_status_payment_due_at', o);
      for (const c of ORDER_COLUMNS) await q.removeColumn('orders', c, o);
      await q.dropTable('coupons', o);
      await q.removeColumn('pass_types', 'gate', o);
    });
  },
};
