'use strict';

/**
 * Small HTTP helpers shared by every controller.
 */
const { validation } = require('./errors');

/** Wrap an async route handler so rejected promises reach the error middleware. */
const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/** `{ data }` envelope. */
const ok = (res, data, status = 200) => res.status(status).json({ data });
const created = (res, data) => ok(res, data, 201);
const noContent = (res) => res.status(204).end();

/** `{ data, meta }` envelope for paginated lists. */
const paginated = (res, rows, meta, extra = {}) => res.json({ data: rows, meta, ...extra });

/**
 * Parse `?page=&pageSize=` into limit/offset and build the meta block.
 */
function parsePagination(query, { defaultSize = 20, maxSize = 100 } = {}) {
  const page = Math.max(parseInt(query.page, 10) || 1, 1);
  const pageSize = Math.min(Math.max(parseInt(query.pageSize ?? query.limit, 10) || defaultSize, 1), maxSize);
  return { page, pageSize, limit: pageSize, offset: (page - 1) * pageSize };
}

const buildMeta = ({ page, pageSize }, total) => ({
  page,
  pageSize,
  total,
  totalPages: Math.max(Math.ceil(total / pageSize), 1),
});

/**
 * Run `findAndCountAll` and return `{ rows, meta }`.
 *   const { rows, meta } = await paginate(models.Event, req.query, { where, order });
 */
async function paginate(model, query, findOptions = {}, pageOptions) {
  const pg = parsePagination(query, pageOptions);
  const { rows, count } = await model.findAndCountAll({ ...findOptions, limit: pg.limit, offset: pg.offset, distinct: true });
  return { rows, meta: buildMeta(pg, typeof count === 'number' ? count : count.length) };
}

/** Parse a comma-separated query value into an array (`?status=draft,open`). */
const csv = (v) => (v === undefined || v === null || v === '' ? [] : String(v).split(',').map((s) => s.trim()).filter(Boolean));

/** Validate `value` against a zod schema; throws a 422 with field-level details. */
function parse(schema, value) {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  throw validation(
    result.error.issues.map((i) => ({ field: i.path.join('.'), code: i.code, message: i.message })),
  );
}

module.exports = { asyncHandler, ok, created, noContent, paginated, parsePagination, buildMeta, paginate, csv, parse };
