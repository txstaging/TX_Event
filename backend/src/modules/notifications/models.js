'use strict';

/**
 * Notifications: NotificationMessage (organizer broadcasts + system messages) and per-recipient NotificationDelivery.
 * Deliveries double as the attendee's in-app inbox (readAt).
 */
const { Model } = require('sequelize');
const { col, opts } = require('../../shared/modelHelpers');
const C = require('../../shared/constants');

function define(sequelize) {
  class NotificationMessage extends Model {
    static associate(m) {
      NotificationMessage.hasMany(m.NotificationDelivery, { foreignKey: 'messageId', as: 'deliveries' });
    }
  }
  NotificationMessage.init(
    {
      id: col.pk(),
      eventId: col.fk(),
      kind: col.strReq(20, { defaultValue: 'manual' }), // manual | system
      /** System trigger, e.g. ticket_issued | meeting_update | agenda_change */
      trigger: col.str(40),
      title: col.json({}),
      body: col.json({}),
      channels: col.json(['push']), // 'push' | 'email' | 'sms'
      /** { all: true } | { passTypeIds: [], segment: 'marketing_consent' | 'networking_consent' | null } */
      audience: col.json({ all: true }),
      deepLink: col.str(300),
      status: col.enum(C.MESSAGE_STATUS, 'draft'),
      scheduledAt: col.date(),
      sentAt: col.date(),
      cancelledAt: col.date(),
      recipientCount: col.int(0),
      suppressedCount: col.int(0),
      createdBy: col.fk(true),
    },
    opts(sequelize, 'NotificationMessage', 'notification_messages', { indexes: [{ fields: ['event_id', 'status'] }, { fields: ['status', 'scheduled_at'] }] }),
  );

  class NotificationDelivery extends Model {
    static associate(m) {
      NotificationDelivery.belongsTo(m.NotificationMessage, { foreignKey: 'messageId', as: 'message' });
    }
  }
  NotificationDelivery.init(
    {
      id: col.pk(),
      messageId: col.fk(),
      eventId: col.fk(),
      userId: col.fk(),
      channel: col.enum(C.CHANNEL),
      status: col.enum(C.DELIVERY_STATUS, 'queued'),
      attempts: col.int(0),
      nextAttemptAt: col.date(),
      lastError: col.str(300),
      /** consent | preference (switched off in M-14d) | duplicate | no_token | rate_limit */
      suppressedReason: col.str(30),
      providerRef: col.str(160),
      /** Duplicate suppression: (message, user, channel). */
      dedupeKey: col.strReq(200, { unique: true }),
      deliveredAt: col.date(),
      readAt: col.date(),
    },
    opts(sequelize, 'NotificationDelivery', 'notification_deliveries', { indexes: [{ fields: ['message_id', 'status'] }, { fields: ['user_id', 'created_at'] }, { fields: ['status', 'next_attempt_at'] }] }),
  );

  /**
   * Per-user system notification of the attendee inbox (M-16a): payment due, session reminder, volunteer decision,
   * community reply, organizer change. Texts are stored in both languages and picked when the inbox is read.
   */
  class UserNotification extends Model {}
  UserNotification.init(
    {
      id: col.pk(),
      userId: col.fk(),
      eventId: col.fk(true),
      type: col.enum(C.NOTIFICATION_TYPE),
      category: col.enum(C.NOTIFICATION_CATEGORY),
      title: col.json({}),
      body: col.json({}),
      /** Where the app goes when the item (or its button) is tapped: pay_order, open_session, open_post … */
      actionType: col.str(40),
      actionTargetId: col.str(80),
      /** Makes repeated domain events / job runs create one item only. */
      dedupeKey: col.str(200, { unique: true }),
      readAt: col.date(),
    },
    opts(sequelize, 'UserNotification', 'user_notifications', { indexes: [{ fields: ['user_id', 'created_at'] }, { fields: ['user_id', 'read_at'] }] }),
  );

  return { NotificationMessage, NotificationDelivery, UserNotification };
}

module.exports = { define };
