'use strict';

const { z } = require('zod');

const uuid = z.string().uuid();
const optionalUuid = uuid.nullable().optional();
const isoDate = z.coerce.date();
const key = (max = 120) => z.string().trim().min(1).max(max);

const validateScan = z.object({
  qrToken: z.string().trim().min(1).max(128),
  deviceId: uuid,
  sessionId: optionalUuid,
  scannedAt: isoDate.optional(),
  idempotencyKey: key().optional(),
});

const syncBatch = z.object({
  deviceId: uuid,
  idempotencyKey: key(),
  scans: z
    .array(
      z.object({
        idempotencyKey: key(),
        qrToken: z.string().trim().min(1).max(128),
        scannedAt: isoDate,
        sessionId: optionalUuid,
      }),
    )
    .max(1000),
});

const deviceBody = z.object({
  label: z.string().trim().min(1).max(40),
  platform: z.string().trim().max(20).optional().nullable(),
  zoneId: optionalUuid,
  sessionId: optionalUuid,
  staffUserId: optionalUuid,
});
const devicePatch = deviceBody.partial();

const heartbeat = z.object({
  queuedCount: z.coerce.number().int().min(0).max(100000).optional(),
  appVersion: z.string().trim().max(30).optional(),
  platform: z.string().trim().max(20).optional(),
});

const override = z.object({ reason: z.string().trim().min(3).max(500) });
const overrideById = override.extend({ checkInId: uuid });

const resolveConflict = z.object({
  resolution: z.enum(['accepted', 'rejected', 'dismissed']),
  note: z.string().trim().max(1000).optional().nullable(),
});

const scanLog = z.object({
  decision: z.string().optional(),
  zoneId: uuid.optional(),
  sessionId: uuid.optional(),
  source: z.enum(['online', 'offline_synced']).optional(),
  deviceId: uuid.optional(),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().optional(),
  pageSize: z.coerce.number().optional(),
});

const conflictList = z.object({
  status: z.enum(['open', 'resolved', 'dismissed']).optional(),
  page: z.coerce.number().optional(),
  pageSize: z.coerce.number().optional(),
});

module.exports = { validateScan, syncBatch, deviceBody, devicePatch, heartbeat, override, overrideById, resolveConflict, scanLog, conflictList };
