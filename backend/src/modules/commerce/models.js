'use strict';

/**
 * Commerce & access:
 *   PassType, EntitlementRule,
 *   RegistrationForm, RegistrationFormField, RegistrationFormConsent, Registration,
 *   Coupon, Order, OrderItem, PaymentAttempt, WebhookReceipt,
 *   Ticket, TicketStatusHistory, Refund.
 *
 * Money is always stored as INTEGER minor units (piasters/cents) + ISO currency — never floats.
 */
const { Model } = require('sequelize');
const { col, opts } = require('../../shared/modelHelpers');
const C = require('../../shared/constants');

function define(sequelize) {
  class PassType extends Model {
    static associate(m) {
      PassType.belongsTo(m.Event, { foreignKey: 'eventId', as: 'event' });
      PassType.hasMany(m.EntitlementRule, { foreignKey: 'passTypeId', as: 'entitlements' });
    }
  }
  PassType.init(
    {
      id: col.pk(),
      eventId: col.fk(),
      key: col.strReq(40), // visitor | standard | engage | business | exhibitor | investor
      name: col.json({}),
      description: col.json({}),
      /** Price in minor units. 0 = free. Ignored when `allocated` or `applicationRequired`. */
      priceMinor: col.int(0),
      currency: col.strReq(3, { defaultValue: 'EGP' }),
      /** Total tickets that can be sold. null = unlimited. */
      quota: col.intNull(),
      /** Issued (paid/active) tickets. Updated only inside transactions holding a row lock (TK-008). */
      soldCount: col.int(0),
      /** Units reserved by pending orders (released on failure/expiry). */
      reservedCount: col.int(0),
      status: col.enum(C.PASS_STATUS, 'draft'),
      /** Investor passes: sold by application/approval rather than checkout. */
      applicationRequired: col.bool(false),
      /** Exhibitor passes: allocated by the organizer, not purchasable. */
      allocated: col.bool(false),
      /** Event day numbers the pass covers, e.g. [1,2,3]. */
      days: col.json([1]),
      /** Bullet list shown to buyers (TK-009): [{ en, ar }] */
      benefits: col.json([]),
      upgradeMessage: col.json({}),
      meetingEligible: col.bool(false), // NW-007
      allowReentry: col.bool(false),
      popular: col.bool(false), // "الأكثر طلبًا" badge
      maxPerOrder: col.int(10),
      /** Entrance printed on the ticket (mobile M-10b «البوابة A»). */
      gate: col.str(20),
      saleStartsAt: col.date(),
      saleEndsAt: col.date(),
      sortOrder: col.int(0),
      version: col.int(1),
      createdBy: col.fk(true),
      updatedBy: col.fk(true),
    },
    opts(sequelize, 'PassType', 'pass_types', { indexes: [{ unique: true, fields: ['event_id', 'key'] }] }),
  );

  /**
   * One cell of the entitlement matrix (TK-001/TK-002): what a pass gets for a zone/session group/session/benefit.
   * Resolution precedence at evaluation time: session > session_group > session_type > track > zone > default(prohibited).
   */
  class EntitlementRule extends Model {
    static associate(m) {
      EntitlementRule.belongsTo(m.PassType, { foreignKey: 'passTypeId', as: 'passType' });
    }
  }
  EntitlementRule.init(
    {
      id: col.pk(),
      eventId: col.fk(),
      passTypeId: col.fk(),
      subjectType: col.enum(C.ENTITLEMENT_SUBJECT),
      /** FK-ish id when the subject is a record (zone/session/track/session_type). */
      subjectId: col.fk(true),
      /** Free key when the subject is a group/benefit (e.g. 'workshops', 'investor_lounge', 'meetings'). */
      subjectKey: col.str(60),
      access: col.enum(C.ACCESS, 'prohibited'),
      /** Optional per-pass quota for that subject (e.g. 100 workshop seats for Engage). */
      quota: col.intNull(),
      note: col.json({}),
    },
    opts(sequelize, 'EntitlementRule', 'entitlement_rules', { indexes: [{ fields: ['event_id', 'pass_type_id'] }, { fields: ['event_id', 'subject_type', 'subject_key'] }] }),
  );

  class RegistrationForm extends Model {
    static associate(m) {
      RegistrationForm.hasMany(m.RegistrationFormField, { foreignKey: 'formId', as: 'fields' });
      RegistrationForm.hasMany(m.RegistrationFormConsent, { foreignKey: 'formId', as: 'consents' });
    }
  }
  RegistrationForm.init(
    {
      id: col.pk(),
      eventId: col.fk(),
      name: col.strReq(160),
      status: col.enum(C.FORM_STATUS, 'draft'),
      /** Pass types that use this form. */
      passTypeIds: col.json([]),
      /** Bumped on every publish — "edits create a new version" (RG-02). */
      version: col.int(1),
      publishedAt: col.date(),
      createdBy: col.fk(true),
      updatedBy: col.fk(true),
    },
    opts(sequelize, 'RegistrationForm', 'registration_forms', { indexes: [{ fields: ['event_id'] }] }),
  );

  class RegistrationFormField extends Model {
    static associate(m) {
      RegistrationFormField.belongsTo(m.RegistrationForm, { foreignKey: 'formId', as: 'form' });
    }
  }
  RegistrationFormField.init(
    {
      id: col.pk(),
      formId: col.fk(),
      section: col.strReq(60, { defaultValue: 'about_you' }),
      key: col.strReq(60),
      type: col.enum(C.FIELD_TYPE, 'short_text'),
      label: col.json({}),
      helpText: col.json({}),
      required: col.bool(false),
      /** { minLength, maxLength, pattern, min, max } */
      rules: col.json({}),
      /** For choices: [{ value, label: {en,ar} }] */
      options: col.json([]),
      /** Feeds agenda recommendations / matching (RG-004 data purpose). */
      dataPurpose: col.str(60),
      sortOrder: col.int(0),
    },
    opts(sequelize, 'RegistrationFormField', 'registration_form_fields', { indexes: [{ unique: true, fields: ['form_id', 'key'] }] }),
  );

  /** Consent checkboxes of a form — separate, unticked by default (RG-006). */
  class RegistrationFormConsent extends Model {
    static associate(m) {
      RegistrationFormConsent.belongsTo(m.RegistrationForm, { foreignKey: 'formId', as: 'form' });
    }
  }
  RegistrationFormConsent.init(
    {
      id: col.pk(),
      formId: col.fk(),
      purpose: col.enum(C.CONSENT_PURPOSE),
      text: col.json({}),
      purposeText: col.json({}),
      required: col.bool(false),
      sortOrder: col.int(0),
    },
    opts(sequelize, 'RegistrationFormConsent', 'registration_form_consents', { indexes: [{ unique: true, fields: ['form_id', 'purpose'] }] }),
  );

  class Registration extends Model {
    static associate(m) {
      Registration.belongsTo(m.User, { foreignKey: 'userId', as: 'user' });
      Registration.belongsTo(m.Event, { foreignKey: 'eventId', as: 'event' });
      Registration.belongsTo(m.PassType, { foreignKey: 'passTypeId', as: 'passType' });
    }
  }
  Registration.init(
    {
      id: col.pk(),
      eventId: col.fk(),
      userId: col.fk(),
      formId: col.fk(true),
      formVersion: col.intNull(),
      passTypeId: col.fk(true),
      status: col.enum(C.REGISTRATION_STATUS, 'started'),
      answers: col.json({}),
      consentsGiven: col.json({}),
      idempotencyKey: col.str(160),
      startedAt: col.dateReq({ defaultValue: require('sequelize').DataTypes.NOW }),
      completedAt: col.date(),
    },
    opts(sequelize, 'Registration', 'registrations', { indexes: [{ unique: true, fields: ['event_id', 'user_id'] }, { fields: ['event_id', 'status'] }] }),
  );

  /**
   * Discount code of one event (mobile M-09c «EARLY10»). `code` is stored upper-case, so the unique index makes it
   * case-insensitive. Exactly one of percentOff / amountOffMinor is set. `redeemedCount` changes only under a row lock.
   */
  class Coupon extends Model {
    static associate(m) {
      Coupon.belongsTo(m.Event, { foreignKey: 'eventId', as: 'event' });
    }
  }
  Coupon.init(
    {
      id: col.pk(),
      eventId: col.fk(),
      code: col.strReq(40, { set(v) { this.setDataValue('code', String(v).trim().toUpperCase()); } }),
      description: col.str(200),
      percentOff: col.intNull(),
      amountOffMinor: col.intNull(),
      /** null = unlimited. */
      maxRedemptions: col.intNull(),
      /** Orders currently holding this code (pending or paid). Released when a pending order is cancelled. */
      redeemedCount: col.int(0),
      startsAt: col.date(),
      endsAt: col.date(),
      status: col.enum(C.COUPON_STATUS, 'active'),
      createdBy: col.fk(true),
      updatedBy: col.fk(true),
    },
    opts(sequelize, 'Coupon', 'coupons', { indexes: [{ unique: true, fields: ['event_id', 'code'] }] }),
  );

  class Order extends Model {
    static associate(m) {
      Order.belongsTo(m.Event, { foreignKey: 'eventId', as: 'event' });
      Order.belongsTo(m.User, { foreignKey: 'buyerUserId', as: 'buyer' });
      Order.hasMany(m.OrderItem, { foreignKey: 'orderId', as: 'items' });
      Order.hasMany(m.Ticket, { foreignKey: 'orderId', as: 'tickets' });
      Order.hasMany(m.PaymentAttempt, { foreignKey: 'orderId', as: 'paymentAttempts' });
      Order.hasMany(m.Refund, { foreignKey: 'orderId', as: 'refunds' });
    }
  }
  Order.init(
    {
      id: col.pk(),
      eventId: col.fk(),
      /** Human order number (#10391), unique per event. Allocated from `counters`. */
      orderNumber: col.int(0),
      buyerUserId: col.fk(),
      buyerName: col.str(160),
      buyerEmail: col.str(255),
      /** Corporate purchases: seats bought for a company (#10510 "Nile AI (3 seats)"). */
      companyName: col.str(160),
      status: col.enum(C.ORDER_STATUS, 'pending'),
      currency: col.strReq(3, { defaultValue: 'EGP' }),
      subtotalMinor: col.int(0),
      feesMinor: col.int(0),
      taxMinor: col.int(0),
      totalMinor: col.int(0),
      refundedMinor: col.int(0),
      /** Coupon discount taken off the subtotal (fees/tax are charged on the discounted amount). */
      discountMinor: col.int(0),
      couponId: col.fk(true),
      couponCode: col.str(40),
      /** pay_now = short checkout reservation; pay_later = seats held until `paymentDueAt` (M-09e). */
      paymentMode: col.enum(C.PAYMENT_MODE, 'pay_now'),
      /** Pay-later deadline = event start − 48 h. The order is cancelled automatically when it passes (M-15f). */
      paymentDueAt: col.date(),
      paymentReminderSentAt: col.date(),
      cancelReason: col.str(40),
      /** What the buyer paid with (M-10a «بطاقة · 4417»). Never the card number. */
      paymentMethod: col.str(40),
      cardLast4: col.str(4),
      provider: col.str(40),
      providerRef: col.str(160),
      idempotencyKey: col.str(160),
      invoiceNumber: col.str(40),
      billing: col.json({}),
      paidAt: col.date(),
      /** Pending orders hold quota until this time. */
      expiresAt: col.date(),
      metadata: col.json({}),
    },
    opts(sequelize, 'Order', 'orders', {
      indexes: [
        { unique: true, fields: ['event_id', 'order_number'] },
        { fields: ['event_id', 'status'] },
        { fields: ['buyer_user_id'] },
        { fields: ['status', 'payment_due_at'] },
        { unique: true, fields: ['buyer_user_id', 'idempotency_key'], where: { idempotency_key: { [require('sequelize').Op.ne]: null } }, name: 'orders_buyer_idem_unique' },
      ],
    }),
  );

  class OrderItem extends Model {
    static associate(m) {
      OrderItem.belongsTo(m.Order, { foreignKey: 'orderId', as: 'order' });
      OrderItem.belongsTo(m.PassType, { foreignKey: 'passTypeId', as: 'passType' });
    }
  }
  OrderItem.init(
    {
      id: col.pk(),
      orderId: col.fk(),
      eventId: col.fk(),
      passTypeId: col.fk(),
      quantity: col.int(1),
      unitPriceMinor: col.int(0),
      totalMinor: col.int(0),
      /** Line number inside the order, as the buyer entered it. */
      position: col.int(0),
      /** Ticket holders, one per unit: [{ name, email, isSelf } | null]. A missing holder = the buyer. */
      holders: col.json([]),
    },
    opts(sequelize, 'OrderItem', 'order_items', { indexes: [{ fields: ['order_id'] }] }),
  );

  /** One gateway callback / payment try (TK-005). Never stores card data. */
  class PaymentAttempt extends Model {
    static associate(m) {
      PaymentAttempt.belongsTo(m.Order, { foreignKey: 'orderId', as: 'order' });
    }
  }
  PaymentAttempt.init(
    {
      id: col.pk(),
      orderId: col.fk(),
      eventId: col.fk(),
      provider: col.strReq(40),
      providerTxnId: col.str(160),
      amountMinor: col.int(0),
      currency: col.str(3),
      status: col.enum(C.PAYMENT_ATTEMPT_STATUS, 'initiated'),
      signatureValid: col.bool(false),
      verified: col.bool(false),
      failureReason: col.str(200),
      /** Method chosen on M-09f and what the gateway reported back. */
      method: col.str(40),
      cardLast4: col.str(4),
      failureCode: col.str(60),
      correlationId: col.str(64),
      raw: col.jsonNull(),
    },
    opts(sequelize, 'PaymentAttempt', 'payment_attempts', { indexes: [{ fields: ['order_id'] }, { fields: ['provider', 'provider_txn_id'] }] }),
  );

  /** Webhook idempotency/replay ledger: one row per (provider, provider event id). */
  class WebhookReceipt extends Model {}
  WebhookReceipt.init(
    {
      id: col.pk(),
      provider: col.strReq(40),
      providerEventId: col.strReq(160),
      payloadHash: col.strReq(64),
      signatureValid: col.bool(false),
      timestampValid: col.bool(false),
      outcome: col.str(60),
      orderId: col.fk(true),
      correlationId: col.str(64),
      processedAt: col.date(),
    },
    opts(sequelize, 'WebhookReceipt', 'webhook_receipts', { indexes: [{ unique: true, fields: ['provider', 'provider_event_id'] }] }),
  );

  class Ticket extends Model {
    static associate(m) {
      Ticket.belongsTo(m.Order, { foreignKey: 'orderId', as: 'order' });
      Ticket.belongsTo(m.OrderItem, { foreignKey: 'orderItemId', as: 'orderItem' });
      Ticket.belongsTo(m.PassType, { foreignKey: 'passTypeId', as: 'passType' });
      Ticket.belongsTo(m.User, { foreignKey: 'holderUserId', as: 'holder' });
      Ticket.belongsTo(m.Event, { foreignKey: 'eventId', as: 'event' });
      Ticket.hasMany(m.TicketStatusHistory, { foreignKey: 'ticketId', as: 'history' });
    }
  }
  Ticket.init(
    {
      id: col.pk(),
      eventId: col.fk(),
      orderId: col.fk(),
      orderItemId: col.fk(true),
      passTypeId: col.fk(),
      holderUserId: col.fk(true),
      holderName: col.str(160),
      holderEmail: col.str(255),
      /** Short human code printed under the QR: TKT-8F3A… */
      publicCode: col.strReq(24, { unique: true }),
      /** Opaque 256-bit QR token (TK-006). Only this value is encoded in the QR. */
      qrToken: col.strReq(64, { unique: true }),
      status: col.enum(C.TICKET_STATUS, 'pending'),
      issuedAt: col.date(),
      checkedInAt: col.date(),
      revokedAt: col.date(),
      /** Reissue links old ↔ new identifiers (SRS §9.2). */
      replacedByTicketId: col.fk(true),
      replacesTicketId: col.fk(true),
      /** «التذكرة 1، 2، 3»: running number inside the order, in the order the buyer entered the holders. */
      position: col.int(0),
      /** Share of the order total paid for this ticket (after discount) — the buyer's refund amount (M-10c). */
      paidMinor: col.int(0),
      /** Delivery to the holder's e-mail (M-10a «أُرسلت · لم تُفتح» / «فُتحت»). */
      sentAt: col.date(),
      openedAt: col.date(),
      resentCount: col.int(0),
      lastResentAt: col.date(),
      /** sha256 of the token inside the e-mailed link (M-15e). The token itself is never stored. */
      openTokenHash: col.str(64),
    },
    opts(sequelize, 'Ticket', 'tickets', {
      indexes: [{ fields: ['event_id', 'status'] }, { fields: ['order_id'] }, { fields: ['holder_user_id'] }, { fields: ['event_id', 'holder_email'] }, { fields: ['holder_email'] }, { unique: true, fields: ['open_token_hash'] }],
    }),
  );

  /** Immutable status history for tickets (TK-007). */
  class TicketStatusHistory extends Model {
    static associate(m) {
      TicketStatusHistory.belongsTo(m.Ticket, { foreignKey: 'ticketId', as: 'ticket' });
    }
  }
  TicketStatusHistory.init(
    {
      id: col.pk(),
      ticketId: col.fk(),
      eventId: col.fk(),
      fromStatus: col.str(30),
      toStatus: col.strReq(30),
      reasonCode: col.enum(C.TICKET_REASON, 'other'),
      note: col.text(),
      actorId: col.fk(true),
      actorLabel: col.str(160),
      deviceId: col.fk(true),
    },
    opts(sequelize, 'TicketStatusHistory', 'ticket_status_history', {
      updatedAt: false,
      indexes: [{ fields: ['ticket_id', 'created_at'] }],
      hooks: { beforeUpdate: () => { throw new Error('Ticket history is immutable'); }, beforeDestroy: () => { throw new Error('Ticket history is immutable'); } },
    }),
  );

  /** Refund request with configured approval steps (TK-010): finance requests → owner approves → gateway refunds. */
  class Refund extends Model {
    static associate(m) {
      Refund.belongsTo(m.Order, { foreignKey: 'orderId', as: 'order' });
    }
  }
  Refund.init(
    {
      id: col.pk(),
      eventId: col.fk(),
      orderId: col.fk(),
      /** Human number: RF-0091 */
      refundNumber: col.int(0),
      amountMinor: col.int(0),
      currency: col.strReq(3, { defaultValue: 'EGP' }),
      reason: col.text(),
      status: col.enum(C.REFUND_STATUS, 'awaiting_approval'),
      currentStep: col.enum(C.REFUND_STEP, 'owner_approval'),
      /** Tickets invalidated when the refund completes. null = all tickets of the order. */
      ticketIds: col.json([]),
      requestedBy: col.fk(true),
      approvedBy: col.fk(true),
      approvedAt: col.date(),
      rejectedBy: col.fk(true),
      rejectedAt: col.date(),
      rejectionNote: col.text(),
      gatewayRef: col.str(160),
      refundedAt: col.date(),
      /** Approval trail: [{ step, actorId, actorLabel, at, decision }] */
      steps: col.json([]),
    },
    opts(sequelize, 'Refund', 'refunds', { indexes: [{ unique: true, fields: ['event_id', 'refund_number'] }, { fields: ['event_id', 'status'] }, { fields: ['order_id'] }] }),
  );

  return {
    PassType, EntitlementRule, RegistrationForm, RegistrationFormField, RegistrationFormConsent, Registration,
    Coupon, Order, OrderItem, PaymentAttempt, WebhookReceipt, Ticket, TicketStatusHistory, Refund,
  };
}

module.exports = { define };
