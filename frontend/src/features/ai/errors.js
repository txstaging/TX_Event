import { ApiError } from '@/lib/api';

/** 422 VALIDATION_FAILED details [{field, message}] -> { field: message } (first message per field). */
export function fieldErrors(err) {
  const out = {};
  if (err instanceof ApiError && Array.isArray(err.details)) err.details.forEach((d) => { const k = String(d.field || '').split('.')[0]; if (k && !out[k]) out[k] = d.message; });
  return out;
}
export const isForbidden = (err) => err?.status === 403;
/** Message for a banner/toast: the backend's own text, or a generic one for network/5xx. */
export const errorText = (err) => (err?.status && err.status < 500 ? err.message : 'Something went wrong on our side. Try again.');
