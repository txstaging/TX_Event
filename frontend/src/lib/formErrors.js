// Map a backend ApiError to UI feedback: `422 VALIDATION_FAILED` details -> { field: message }.
/** { field: message } from error.details ([{field, message}]); keys are the backend field names (first segment). */
export function fieldErrors(err) {
  const out = {};
  if (err && err.status === 422 && Array.isArray(err.details)) {
    err.details.forEach((d) => { if (d.field) { const k = String(d.field).split('.')[0]; if (!out[k]) out[k] = d.message; } });
  }
  return out;
}

/** One human sentence for any failed request: errorText(err, 'Could not save') — backend message first, then the fallback. */
export function errorText(err, fallback = 'Something went wrong. Please try again.') {
  if (!err) return fallback;
  if (err.status === 403) return 'You do not have permission to do this.';
  if (err.status === 429) return 'Too many requests. Please wait a moment and try again.';
  if (typeof err.status !== 'number') return 'Could not reach the server. Check your connection and try again.';
  if (err.status >= 500) return `${fallback} (server error${err.correlationId ? `, ref ${err.correlationId}` : ''})`;
  return err.message && !/^HTTP \d+$/.test(err.message) ? err.message : fallback;
}
