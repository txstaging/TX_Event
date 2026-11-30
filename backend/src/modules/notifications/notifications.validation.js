'use strict';

const { z } = require('zod');
const C = require('../../shared/constants');

const localised = (max) => z.object({ en: z.string().trim().max(max).optional().nullable(), ar: z.string().trim().max(max).optional().nullable() });

const audience = z
  .object({
    all: z.boolean().optional(),
    passTypeIds: z.array(z.string().uuid()).max(50).optional(),
    segment: z.enum(['marketing_consent', 'networking_consent']).nullable().optional(),
    /** Operational messages (gate change, safety) go to ticket holders without marketing consent. */
    operational: z.boolean().optional(),
  })
  .default({ all: true });

const channels = z.array(z.enum(['push', 'email', 'sms'])).min(1).max(3);

const compose = z.object({
  title: localised(120).default({}),
  body: localised(1000).default({}),
  channels: channels.default(['push']),
  audience,
  deepLink: z.string().trim().max(300).optional().nullable(),
  scheduledAt: z.coerce.date().optional().nullable(),
});

const patch = compose.partial();

const preview = z.object({ audience, channels: channels.default(['push']) });

const schedule = z.object({ scheduledAt: z.coerce.date() });

const list = z.object({
  channel: z.enum(['push', 'email', 'sms']).optional(),
  status: z.string().optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  page: z.coerce.number().optional(),
  pageSize: z.coerce.number().optional(),
});

const deliveries = z.object({
  channel: z.enum(['push', 'email', 'sms']).optional(),
  status: z.enum(['queued', 'delivered', 'failed', 'suppressed']).optional(),
  page: z.coerce.number().optional(),
  pageSize: z.coerce.number().optional(),
});

const category = z.enum(Object.values(C.NOTIFICATION_CATEGORY));
const inbox = z.object({ lang: z.enum(['en', 'ar']).optional(), eventId: z.string().uuid().optional(), category: category.optional(), page: z.coerce.number().optional(), pageSize: z.coerce.number().optional() });
const readAll = z.object({ category: category.optional() });

module.exports = { compose, patch, preview, schedule, list, deliveries, inbox, readAll };
