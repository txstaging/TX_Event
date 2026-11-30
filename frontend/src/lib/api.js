// Data access. Screens never call fetch directly: each feature has an `api.js` that exposes functions returning
// promises. With NEXT_PUBLIC_DATA_SOURCE=api (default) they call the TX EVENTS backend (`/v1/*`, forwarded by
// next.config.mjs — endpoint list in ../backend/docs/API_REFERENCE.md); with `mock` they resolve to the demo data
// in the feature's `mock.js`.
export const DATA_SOURCE = process.env.NEXT_PUBLIC_DATA_SOURCE || 'api';

const ACCESS = 'tx.accessToken';
const REFRESH = 'tx.refreshToken';
const SESSION = 'tx.session';
const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* storage unavailable */ } };

/** Access + refresh token storage (browser only). */
export const tokens = {
  get: () => read(ACCESS),
  getRefresh: () => read(REFRESH),
  set: (access, refresh) => { write(ACCESS, access); if (refresh !== undefined) write(REFRESH, refresh); },
  clear: () => { write(ACCESS, null); write(REFRESH, null); },
  has: () => !!(read(ACCESS) || read(REFRESH)),
};

/** The persisted console session: { user, event, memberships } (written by app/session.jsx). */
export const sessionStore = {
  load: () => { try { return JSON.parse(read(SESSION) || 'null'); } catch { return null; } },
  save: (v) => write(SESSION, v ? JSON.stringify(v) : null),
  clear: () => write(SESSION, null),
};

/** Id of the event the console is working on (chosen at sign-in / event switcher). */
export const currentEventId = () => sessionStore.load()?.event?.id || null;
/** '/admin/events/<current event>' + path — the base of almost every console endpoint. */
export const adminPath = (path = '') => {
  const id = currentEventId();
  if (!id) throw new ApiError(400, { error: { code: 'NO_EVENT', message: 'No event selected' } });
  return `/admin/events/${id}${path}`;
};

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error?.message || `HTTP ${status}`);
    this.status = status; this.code = body?.error?.code; this.details = body?.error?.details; this.correlationId = body?.error?.correlation_id;
  }
}

export const newIdempotencyKey = () => (globalThis.crypto?.randomUUID ? crypto.randomUUID() : `k-${Date.now()}-${Math.random().toString(36).slice(2)}`);

let refreshing = null;
/** Exchange the refresh token for a new pair (single flight). Returns true when a new access token is stored. */
async function refreshTokens() {
  const refreshToken = tokens.getRefresh();
  if (!refreshToken) return false;
  refreshing ||= fetch('/v1/auth/refresh', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ refreshToken }) })
    .then(async (r) => { const j = await r.json().catch(() => null); if (!r.ok || !j?.data?.accessToken) return false; tokens.set(j.data.accessToken, j.data.refreshToken); return true; })
    .catch(() => false)
    .finally(() => { refreshing = null; });
  return refreshing;
}

function signedOut() {
  tokens.clear(); sessionStore.clear();
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('tx:signed-out'));
}

/**
 * Low-level request: returns the whole JSON envelope ({ data, meta, … }). Adds the bearer token, refreshes it once
 * on 401 and retries, throws ApiError on failures. `body` may be an object (JSON) or FormData.
 */
export async function request(path, { method = 'GET', body, query, headers, auth = true } = {}, retried = false) {
  const qs = query ? new URLSearchParams(Object.entries(query).filter(([, v]) => v != null && v !== '').map(([k, v]) => [k, String(v)])).toString() : '';
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  const res = await fetch(`/v1${path}${qs ? `?${qs}` : ''}`, {
    method,
    headers: { ...(body && !isForm ? { 'content-type': 'application/json' } : {}), ...(auth && tokens.get() ? { authorization: `Bearer ${tokens.get()}` } : {}), ...headers },
    body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
  });
  if (res.status === 204) return { data: null };
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && auth && !retried && !path.startsWith('/auth/')) {
      if (await refreshTokens()) return request(path, { method, body, query, headers, auth }, true);
      signedOut();
    }
    throw new ApiError(res.status, json);
  }
  return json ?? { data: null };
}

/** Request returning only `data` (the usual case). */
export async function http(path, opts) { return (await request(path, opts)).data; }

/** Request for lists: returns { items, meta, ...extras } (statusCounts etc.) — `data` becomes `items`. */
export async function httpList(path, opts) {
  const { data, ...rest } = await request(path, opts);
  return { items: Array.isArray(data) ? data : data?.items ?? [], ...rest };
}

/** Pick the real or mock implementation. In mock mode the demo data resolves after a short delay (visible loading states). */
export function source({ mock, api }) {
  if (DATA_SOURCE === 'api') {
    if (api) return api;
    if (typeof console !== 'undefined') console.warn('[api] no backend implementation for this call yet — using demo data');
  }
  return (...args) => new Promise((resolve) => setTimeout(() => resolve(typeof mock === 'function' ? mock(...args) : mock), 250));
}
