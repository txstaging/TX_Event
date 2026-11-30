'use strict';

/**
 * Check-in & on-site operations: ScanDevice, CheckIn, ScanConflict, DeviceSyncBatch.
 */
const { Model } = require('sequelize');
const { col, opts } = require('../../shared/modelHelpers');
const C = require('../../shared/constants');

function define(sequelize) {
  /** A gate/room scanner device assigned to an event and zone/session before it may scan (CK-001). */
  class ScanDevice extends Model {
    static associate(m) {
      ScanDevice.belongsTo(m.User, { foreignKey: 'staffUserId', as: 'staff' });
      ScanDevice.belongsTo(m.VenueZone, { foreignKey: 'zoneId', as: 'zone' });
      ScanDevice.belongsTo(m.Session, { foreignKey: 'sessionId', as: 'session' });
    }
  }
  ScanDevice.init(
    {
      id: col.pk(),
      eventId: col.fk(),
      label: col.strReq(40), // "A-01", "Lab 1-01"
      staffUserId: col.fk(true),
      zoneId: col.fk(true),
      sessionId: col.fk(true),
      status: col.enum(C.DEVICE_STATUS, 'unassigned'),
      platform: col.str(20),
      appVersion: col.str(30),
      lastSeenAt: col.date(),
      /** Offline bundle (CK-005): signed, short-lived, device-bound. */
      bundleVersion: col.intNull(),
      bundleIssuedAt: col.date(),
      bundleExpiresAt: col.date(),
      /** Scans queued locally on the device (reported on sync/heartbeat). */
      queuedCount: col.int(0),
      revokedAt: col.date(),
      createdBy: col.fk(true),
    },
    opts(sequelize, 'ScanDevice', 'scan_devices', { indexes: [{ unique: true, fields: ['event_id', 'label'] }, { fields: ['staff_user_id'] }] }),
  );

  /** Every scan attempt — online or synced — with decision code, device and original scan time (CK-003, CK-006). */
  class CheckIn extends Model {
    static associate(m) {
      CheckIn.belongsTo(m.Ticket, { foreignKey: 'ticketId', as: 'ticket' });
      CheckIn.belongsTo(m.ScanDevice, { foreignKey: 'deviceId', as: 'device' });
      CheckIn.belongsTo(m.User, { foreignKey: 'actorId', as: 'actor' });
    }
  }
  CheckIn.init(
    {
      id: col.pk(),
      eventId: col.fk(),
      /** null when the QR token matched no ticket. */
      ticketId: col.fk(true),
      /** First 12 chars of sha256(qrToken) — never store the raw QR token for unknown tickets. */
      qrFingerprint: col.str(24),
      deviceId: col.fk(true),
      actorId: col.fk(true),
      zoneId: col.fk(true),
      sessionId: col.fk(true),
      decision: col.enum(C.SCAN_DECISION),
      reasonCode: col.str(60),
      source: col.enum(C.SCAN_SOURCE, 'online'),
      /** Original scan time on the device (preserved for offline scans). */
      scannedAt: col.dateReq(),
      receivedAt: col.dateReq({ defaultValue: require('sequelize').DataTypes.NOW }),
      /** Client-generated id; makes sync idempotent. */
      idempotencyKey: col.str(160, { unique: true }),
      /** True for the single official admission of a ticket (UAT-07). */
      official: col.bool(false),
      offlineState: col.str(30),
      overriddenBy: col.fk(true),
      overrideReason: col.text(),
      overrideOfId: col.fk(true),
      batchId: col.fk(true),
      metadata: col.json({}),
    },
    opts(sequelize, 'CheckIn', 'check_ins', {
      indexes: [{ fields: ['event_id', 'scanned_at'] }, { fields: ['ticket_id'] }, { fields: ['event_id', 'decision'] }, { fields: ['device_id'] }, { fields: ['batch_id'] }],
    }),
  );

  class ScanConflict extends Model {
    static associate(m) {
      ScanConflict.belongsTo(m.Ticket, { foreignKey: 'ticketId', as: 'ticket' });
    }
  }
  ScanConflict.init(
    {
      id: col.pk(),
      eventId: col.fk(),
      ticketId: col.fk(),
      type: col.enum(C.CONFLICT_TYPE),
      checkInIds: col.json([]),
      deviceIds: col.json([]),
      originalTimes: col.json([]),
      status: col.enum(C.CONFLICT_STATUS, 'open'),
      resolution: col.str(60),
      note: col.text(),
      resolvedBy: col.fk(true),
      resolvedAt: col.date(),
    },
    opts(sequelize, 'ScanConflict', 'scan_conflicts', { indexes: [{ fields: ['event_id', 'status'] }, { fields: ['ticket_id'] }] }),
  );

  /** One offline sync upload from a device ("SB-1182"). Idempotent by `idempotencyKey`. */
  class DeviceSyncBatch extends Model {
    static associate(m) {
      DeviceSyncBatch.belongsTo(m.ScanDevice, { foreignKey: 'deviceId', as: 'device' });
    }
  }
  DeviceSyncBatch.init(
    {
      id: col.pk(),
      eventId: col.fk(),
      deviceId: col.fk(),
      batchNumber: col.int(0),
      idempotencyKey: col.strReq(160, { unique: true }),
      scanCount: col.int(0),
      /** { admitted, conflicts, denied, duplicates } */
      result: col.json({}),
      receivedAt: col.dateReq({ defaultValue: require('sequelize').DataTypes.NOW }),
    },
    opts(sequelize, 'DeviceSyncBatch', 'device_sync_batches', { indexes: [{ fields: ['event_id', 'received_at'] }] }),
  );

  return { ScanDevice, CheckIn, ScanConflict, DeviceSyncBatch };
}

module.exports = { define };
