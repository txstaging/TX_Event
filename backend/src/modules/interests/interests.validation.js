'use strict';

const { z } = require('zod');
const { i18nString } = require('../../shared/i18n');

const id = z.object({ id: z.string().uuid() });
/** An interest id or its key. */
const keyParam = z.object({ key: z.string().trim().min(1).max(60) });
const listQuery = z.object({ lang: z.enum(['en', 'ar']).optional() }).passthrough();

const putMine = z.object({ interestIds: z.array(z.string().uuid()).max(100) });

const key = z.string().trim().toLowerCase().regex(/^[a-z0-9]+(?:[_-][a-z0-9]+)*$/, 'Use lower-case letters, digits, "-" or "_"').max(60);
const imageUrl = z.string().trim().url().max(500).regex(/^https?:\/\//i, 'Must be an http(s) URL');

const create = z.object({
  key,
  name: i18nString(80),
  icon: z.string().trim().max(60).nullable().optional(),
  imageUrl: imageUrl.nullable().optional(),
  sortOrder: z.number().int().min(0).max(100000).default(0),
  active: z.boolean().default(true),
});
const update = z
  .object({ key, name: i18nString(80), icon: z.string().trim().max(60).nullable(), imageUrl: imageUrl.nullable(), sortOrder: z.number().int().min(0).max(100000), active: z.boolean() })
  .partial();

module.exports = { id, keyParam, listQuery, putMine, create, update };
