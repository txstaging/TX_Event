'use strict';

/**
 * Application errors. Throw these from services; the global error handler turns them into
 *   { "error": { "code", "message", "correlation_id", "details?" } }   (SRS §9.3)
 */
class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.expose = true;
  }
}

const badRequest = (message = 'Bad request', details, code = 'BAD_REQUEST') => new AppError(400, code, message, details);
const validation = (details, message = 'Validation failed') => new AppError(422, 'VALIDATION_FAILED', message, details);
const unauthorized = (message = 'Authentication required', code = 'UNAUTHORIZED') => new AppError(401, code, message);
const forbidden = (message = 'You do not have permission to do this', code = 'FORBIDDEN') => new AppError(403, code, message);
const notFound = (what = 'Resource', code = 'NOT_FOUND') => new AppError(404, code, `${what} not found`);
const conflict = (message = 'Conflict', code = 'CONFLICT', details) => new AppError(409, code, message, details);
const gone = (message = 'No longer available', code = 'GONE') => new AppError(410, code, message);
const tooMany = (message = 'Too many requests', code = 'RATE_LIMITED') => new AppError(429, code, message);
const unprocessable = (message, code = 'UNPROCESSABLE', details) => new AppError(422, code, message, details);
const notImplemented = (message = 'Not implemented', code = 'NOT_IMPLEMENTED') => new AppError(501, code, message);
const unavailable = (message = 'Service unavailable', code = 'UNAVAILABLE') => new AppError(503, code, message);

module.exports = {
  AppError,
  badRequest,
  validation,
  unauthorized,
  forbidden,
  notFound,
  conflict,
  gone,
  tooMany,
  unprocessable,
  notImplemented,
  unavailable,
};
