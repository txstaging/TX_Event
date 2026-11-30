'use strict';

const { ZodError } = require('zod');
const { AppError } = require('../errors');
const logger = require('../logger');
const config = require('../../config');

const notFoundHandler = (req, res) => {
  res.status(404).json({ error: { code: 'ROUTE_NOT_FOUND', message: `Cannot ${req.method} ${req.path}`, correlation_id: req.ctx && req.ctx.correlationId } });
};

/** Translate any thrown value into the standard error envelope. */
function normalize(err) {
  if (err instanceof AppError) return { status: err.status, code: err.code, message: err.message, details: err.details };

  if (err instanceof ZodError) {
    return {
      status: 422,
      code: 'VALIDATION_FAILED',
      message: 'Validation failed',
      details: err.issues.map((i) => ({ field: i.path.join('.'), code: i.code, message: i.message })),
    };
  }

  switch (err.name) {
    case 'SequelizeUniqueConstraintError':
      return { status: 409, code: 'ALREADY_EXISTS', message: 'A record with these values already exists', details: err.errors?.map((e) => ({ field: e.path, message: e.message })) };
    case 'SequelizeValidationError':
      return { status: 422, code: 'VALIDATION_FAILED', message: 'Validation failed', details: err.errors?.map((e) => ({ field: e.path, message: e.message })) };
    case 'SequelizeForeignKeyConstraintError':
      return { status: 409, code: 'REFERENCE_CONFLICT', message: 'The record is referenced by, or references, another record' };
    case 'SequelizeDatabaseError':
      if (err.original && err.original.code === '22P02') return { status: 400, code: 'BAD_REQUEST', message: 'Malformed identifier or value' };
      break;
    default:
  }

  if (err.type === 'entity.parse.failed') return { status: 400, code: 'INVALID_JSON', message: 'Request body is not valid JSON' };
  if (err.type === 'entity.too.large') return { status: 413, code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large' };
  if (err.status && err.status >= 400 && err.status < 500) return { status: err.status, code: 'BAD_REQUEST', message: err.message };
  return null;
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  const correlationId = req.ctx && req.ctx.correlationId;
  const known = normalize(err);

  if (!known) {
    logger.error({ err, correlationId, path: req.path, method: req.method }, 'unhandled error');
    return res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'Something went wrong on our side', correlation_id: correlationId, ...(config.isProd ? {} : { debug: err.message }) },
    });
  }

  if (known.status >= 500) logger.error({ err, correlationId }, 'server error');
  return res.status(known.status).json({
    error: { code: known.code, message: known.message, correlation_id: correlationId, ...(known.details ? { details: known.details } : {}) },
  });
}

module.exports = { errorHandler, notFoundHandler };
