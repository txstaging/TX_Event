'use strict';

/**
 * Cross-cutting platform tables: AuditEvent (immutable), AnalyticsEvent, IdempotencyKey, Counter.
 */
const { Model } = require('sequelize');
const { col, opts, DataTypes } = require('../../shared/modelHelpers');
const C = require('../../shared/constants');

function define(sequelize) {
  /** Immutable audit trail (SRS §10.1). Updates and deletes are rejected by model hooks. */
  class AuditEvent extends Model {
    static associate(m) {
      AuditEvent.belongsTo(m.User, { foreignKey: 'actorId', as: 'actor', constraints: false });
    }
  }
  AuditEvent.init(
    {
      id: col.pk(),
      organizationId: col.fk(true),
      eventId: col.fk(true),
      actorId: col.fk(true),
      actorLabel: col.str(160), // "Sara M." / "Gate staff 11" / "System"
      actorRole: col.str(40),
      action: col.strReq(100), // "refund.approved"
      objectType: col.str(60),
      objectId: col.str(80),
      objectLabel: col.str(200),
      before: col.jsonNull(),
      after: col.jsonNull(),
      result: col.enum(C.AUDIT_RESULT, 'success'),
      reason: col.text(),
      correlationId: col.str(64),
      ip: col.str(64),
      userAgent: col.str(300),
    },
    opts(sequelize, 'AuditEvent', 'audit_events', {
      updatedAt: false,
      indexes: [{ fields: ['event_id', 'created_at'] }, { fields: ['organization_id', 'created_at'] }, { fields: ['actor_id'] }, { fields: ['action'] }, { fields: ['object_type', 'object_id'] }],
      hooks: {
        beforeUpdate: () => { throw new Error('Audit events are immutable'); },
        beforeDestroy: () => { throw new Error('Audit events are immutable'); },
        beforeBulkUpdate: () => { throw new Error('Audit events are immutable'); },
        beforeBulkDestroy: () => { throw new Error('Audit events are immutable'); },
      },
    }),
  );

  /** Privacy-conscious product analytics (SRS §13.2). `actorPseudonym` = HMAC(userId), never the raw id. */
  class AnalyticsEvent extends Model {}
  AnalyticsEvent.init(
    {
      id: col.pk(),
      name: col.strReq(60),
      organizationId: col.fk(true),
      eventId: col.fk(true),
      actorPseudonym: col.str(64),
      channel: col.str(20), // mobile | web | admin | scanner | system
      correlationId: col.str(64),
      metadata: col.json({}),
      occurredAt: col.dateReq({ defaultValue: DataTypes.NOW }),
    },
    opts(sequelize, 'AnalyticsEvent', 'analytics_events', {
      updatedAt: false,
      indexes: [{ fields: ['event_id', 'name', 'occurred_at'] }, { fields: ['name'] }],
    }),
  );

  /** Stores the first response for a (scope, Idempotency-Key) pair so retries replay it. */
  class IdempotencyKey extends Model {}
  IdempotencyKey.init(
    {
      id: col.pk(),
      scope: col.strReq(160),
      key: col.strReq(160),
      requestHash: col.strReq(64),
      status: col.enum({ in_progress: 'in_progress', completed: 'completed' }, 'in_progress'),
      responseStatus: col.intNull(),
      responseBody: col.jsonNull(),
      userId: col.fk(true),
      expiresAt: col.dateReq(),
    },
    opts(sequelize, 'IdempotencyKey', 'idempotency_keys', { indexes: [{ unique: true, fields: ['scope', 'key'] }, { fields: ['expires_at'] }] }),
  );

  /** Gap-free-ish named counters (order numbers, refund numbers, batch numbers). See shared/services/counter.js */
  class Counter extends Model {}
  Counter.init(
    {
      name: { type: DataTypes.STRING(160), primaryKey: true },
      value: col.int(0),
    },
    opts(sequelize, 'Counter', 'counters', { timestamps: false }),
  );

  return { AuditEvent, AnalyticsEvent, IdempotencyKey, Counter };
}

module.exports = { define };
