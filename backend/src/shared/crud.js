'use strict';

/**
 * Declarative CRUD for event-scoped admin resources. Guarantees, for every route it creates:
 *   - authentication + event scoping + permission check (guard)
 *   - every query is filtered by `eventId` (tenant isolation) — ids from other events are 404
 *   - request validation (zod), pagination, audit entries for create/update/delete
 *
 *   eventCrud(router, {
 *     path: 'tracks', model: models.Track, name: 'track',
 *     read: P.CONTENT_READ, write: P.CONTENT_WRITE,
 *     createSchema, updateSchema,
 *     order: [['sortOrder', 'ASC']],
 *     label: (row) => row.name.en,            // shown in the audit log
 *     filters: (req) => ({ ...where }),        // extra list filters
 *     include: [...],                          // list/get includes
 *     hooks: { beforeCreate(req, data), afterCreate(req,row), beforeUpdate(req,row,data), beforeDelete(req,row), serialize(row, req) },
 *   });
 *
 * Add custom endpoints (publish, reorder, …) in the module's own routes file next to the call.
 */
const { z } = require('zod');
const { asyncHandler, ok, created, noContent, paginated, parsePagination, buildMeta } = require('./http');
const validate = require('./middleware/validate');
const { guard, isUuid } = require('./middleware/guard');
const { notFound } = require('./errors');
const audit = require('./services/audit');

function eventCrud(router, opts) {
  const {
    path, model, name, read, write, createSchema, updateSchema, order = [['createdAt', 'DESC']], include, hooks = {}, filters,
    label = (row) => row.id, writeAll, paginateList = true, auditUpdates = true,
  } = opts;
  const base = `/admin/events/:eventId/${path}`;
  const writeGuard = guard(...[].concat(write));
  const serialize = hooks.serialize || ((row) => row);

  const find = async (req) => {
    if (!isUuid(req.params.id)) throw notFound(name);
    const row = await model.findOne({ where: { id: req.params.id, eventId: req.ctx.event.id }, include });
    if (!row) throw notFound(name);
    return row;
  };

  router.get(base, ...guard(...[].concat(read)), asyncHandler(async (req, res) => {
    const where = { eventId: req.ctx.event.id, ...(filters ? await filters(req) : {}) };
    if (!paginateList) {
      const rows = await model.findAll({ where, order, include });
      return ok(res, await Promise.all(rows.map((r) => serialize(r, req))));
    }
    const pg = parsePagination(req.query, { maxSize: 200 });
    const { rows, count } = await model.findAndCountAll({ where, order, include, limit: pg.limit, offset: pg.offset, distinct: true });
    return paginated(res, await Promise.all(rows.map((r) => serialize(r, req))), buildMeta(pg, count));
  }));

  router.get(`${base}/:id`, ...guard(...[].concat(read)), asyncHandler(async (req, res) => ok(res, await serialize(await find(req), req))));

  if (createSchema) {
    router.post(base, ...writeGuard, validate({ body: createSchema }), asyncHandler(async (req, res) => {
      const data = hooks.beforeCreate ? await hooks.beforeCreate(req, { ...req.body }) : { ...req.body };
      const row = await model.create({ ...data, eventId: req.ctx.event.id, ...(model.rawAttributes.createdBy ? { createdBy: req.user.id, updatedBy: req.user.id } : {}) });
      if (hooks.afterCreate) await hooks.afterCreate(req, row);
      await audit.record(req, { action: `${name}.created`, objectType: name, objectId: row.id, objectLabel: label(row), after: row });
      created(res, await serialize(row, req));
    }));
  }

  if (updateSchema) {
    router.patch(`${base}/:id`, ...writeGuard, validate({ body: updateSchema }), asyncHandler(async (req, res) => {
      const row = await find(req);
      const before = row.toJSON();
      const data = hooks.beforeUpdate ? await hooks.beforeUpdate(req, row, { ...req.body }) : { ...req.body };
      await row.update({ ...data, ...(model.rawAttributes.updatedBy ? { updatedBy: req.user.id } : {}) });
      if (hooks.afterUpdate) await hooks.afterUpdate(req, row, before);
      if (auditUpdates) await audit.record(req, { action: `${name}.updated`, objectType: name, objectId: row.id, objectLabel: label(row), before, after: row });
      ok(res, await serialize(row, req));
    }));
  }

  router.delete(`${base}/:id`, ...guard(...[].concat(writeAll || write)), asyncHandler(async (req, res) => {
    const row = await find(req);
    if (hooks.beforeDelete) await hooks.beforeDelete(req, row);
    const before = row.toJSON();
    await row.destroy();
    if (hooks.afterDelete) await hooks.afterDelete(req, row);
    await audit.record(req, { action: `${name}.deleted`, objectType: name, objectId: row.id, objectLabel: label(row), before });
    noContent(res);
  }));
}

/** Common zod pieces for admin payloads. */
const common = {
  uuid: z.string().uuid(),
  idParams: z.object({ eventId: z.string().uuid(), id: z.string().uuid() }),
  url: z.string().url().max(500),
  sort: z.number().int().min(0).max(100000),
};

module.exports = { eventCrud, common };
