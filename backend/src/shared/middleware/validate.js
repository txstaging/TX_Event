'use strict';

/**
 * Request validation with zod. Parsed (and coerced/defaulted) values replace the originals.
 *
 *   router.post('/x', validate({ body: createSchema, query: listSchema, params: idSchema }), handler)
 */
const { parse } = require('../http');

const validate = (schemas) => (req, res, next) => {
  try {
    if (schemas.params) req.params = parse(schemas.params, req.params);
    if (schemas.query) req.query = parse(schemas.query, req.query);
    if (schemas.body) req.body = parse(schemas.body, req.body ?? {});
    next();
  } catch (err) {
    next(err);
  }
};

module.exports = validate;
