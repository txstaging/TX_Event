'use strict';

/**
 * Generates docs/API_REFERENCE.md — the complete, per-endpoint API documentation — FROM THE CODE.
 *
 *   npm run docs:api
 *
 * How it stays accurate: before any route file is loaded it wraps the middleware factories
 * (`guard`, `requirePermission`, `validate`, `idempotent`) so every middleware instance remembers the
 * permissions / zod schemas / idempotency mode it was created with. It then walks the Express router stacks
 * and prints, for every route: auth rule, required permissions, path/query/body fields (from the zod schemas)
 * and idempotency. Human explanations come from scripts/api-docs.descriptions.js.
 *
 * Re-run after changing routes or validation schemas, and commit the result.
 */
process.env.ENABLE_SCHEDULER = 'false';
process.env.LOG_LEVEL = 'silent';
process.env.NODE_ENV = process.env.NODE_ENV || 'development';

const fs = require('fs');
const path = require('path');

const mw = (name) => require.resolve(path.join(__dirname, '..', 'src', 'shared', 'middleware', name));

// ── 1. instrument middleware factories BEFORE modules load ──────────────────────────────
const authMod = require(mw('auth'));
const guardMod = require(mw('guard'));
const originals = { authenticate: authMod.authenticate, optionalAuth: authMod.optionalAuth, requirePlatformAdmin: authMod.requirePlatformAdmin, publicEvent: guardMod.publicEvent };

const wrap = (fn, tags) => {
  const w = function wrapped(req, res, next) { return fn(req, res, next); };
  return Object.assign(w, tags);
};

const origGuard = guardMod.guard;
guardMod.guard = (...perms) => origGuard(...perms).map((fn, i) => wrap(fn, { __guard: i === 0 ? 'authenticate' : i === 1 ? 'eventScope' : 'permission', __perms: perms }));
const origRequirePermission = guardMod.requirePermission;
guardMod.requirePermission = (...needed) => wrap(origRequirePermission(...needed), { __guard: 'permission', __perms: needed });

const validatePath = mw('validate');
const origValidate = require(validatePath);
require.cache[validatePath].exports = (schemas) => Object.assign(origValidate(schemas), { __schemas: schemas });

const idemPath = mw('idempotency');
const origIdem = require(idemPath);
require.cache[idemPath].exports = (scope, opts = {}) => Object.assign(origIdem(scope, opts), { __idem: opts.required ? 'required' : 'optional' });

const { moduleRouters } = require('../src/routes');
const { modules: moduleInfo, routes: curated } = require('./api-docs.descriptions');

// ── 2. walk routers ─────────────────────────────────────────────────────────────────────
function collect(router, prefix = '') {
  const out = [];
  for (const layer of router.stack) {
    if (layer.route) {
      const handlers = layer.route.stack.map((s) => s.handle);
      for (const method of Object.keys(layer.route.methods)) out.push({ method: method.toUpperCase(), path: prefix + layer.route.path, handlers });
    } else if (layer.handle && layer.handle.stack) {
      const m = layer.regexp && layer.regexp.source.match(/^\^((?:\\\/[^\\?()|[\]]+)+)\\\/\?\(\?=\\\/\|\$\)$/);
      out.push(...collect(layer.handle, prefix + (m ? m[1].replace(/\\\//g, '/') : '')));
    }
  }
  return out;
}

// ── 3. zod introspection ────────────────────────────────────────────────────────────────
function peel(schema) {
  const info = { optional: false, nullable: false, def: undefined };
  let s = schema;
  for (let guard = 0; guard < 20; guard += 1) {
    const n = s._def && s._def.typeName;
    if (n === 'ZodOptional') { info.optional = true; s = s._def.innerType; } else if (n === 'ZodNullable') { info.nullable = true; s = s._def.innerType; } else if (n === 'ZodDefault') {
      info.optional = true;
      try { info.def = s._def.defaultValue(); } catch { /* ignore */ }
      s = s._def.innerType;
    } else if (n === 'ZodEffects') s = s._def.schema;
    else if (n === 'ZodBranded' || n === 'ZodReadonly' || n === 'ZodCatch') s = s._def.type || s._def.innerType;
    else if (n === 'ZodPipeline') s = s._def.in;
    else break;
  }
  return { schema: s, ...info };
}

const clip = (arr, n = 14) => (arr.length > n ? `${arr.slice(0, n).join(' \\| ')} \\| …` : arr.join(' \\| '));

function describeType(s) {
  const n = s._def.typeName;
  const notes = [];
  switch (n) {
    case 'ZodString': {
      for (const c of s._def.checks || []) {
        if (c.kind === 'min') notes.push(`min ${c.value}`);
        else if (c.kind === 'max') notes.push(`max ${c.value}`);
        else if (c.kind === 'length') notes.push(`length ${c.value}`);
        else if (['email', 'uuid', 'url', 'datetime', 'cuid'].includes(c.kind)) notes.push(c.kind);
        else if (c.kind === 'regex') notes.push(`pattern \`${String(c.regex).slice(0, 40)}\``);
      }
      return { type: 'string', notes };
    }
    case 'ZodNumber': {
      let int = false;
      for (const c of s._def.checks || []) {
        if (c.kind === 'int') int = true;
        else if (c.kind === 'min') notes.push(`min ${c.value}`);
        else if (c.kind === 'max') notes.push(`max ${c.value}`);
      }
      return { type: int ? 'integer' : 'number', notes };
    }
    case 'ZodBoolean': return { type: 'boolean', notes };
    case 'ZodDate': return { type: 'date-time (ISO 8601)', notes };
    case 'ZodEnum': return { type: 'enum', notes: [`one of: ${clip(s._def.values.map((v) => `\`${v}\``))}`] };
    case 'ZodNativeEnum': return { type: 'enum', notes: [`one of: ${clip(Object.values(s._def.values).map((v) => `\`${v}\``))}`] };
    case 'ZodLiteral': return { type: 'literal', notes: [`\`${JSON.stringify(s._def.value)}\``] };
    case 'ZodArray': {
      const el = peel(s._def.type);
      const inner = describeType(el.schema);
      for (const k of ['minLength', 'maxLength']) if (s._def[k]) notes.push(`${k === 'minLength' ? 'min' : 'max'} ${s._def[k].value} items`);
      return { type: `array<${inner.type}>`, notes: [...notes, ...(inner.type === 'enum' ? inner.notes : [])] };
    }
    case 'ZodRecord': case 'ZodMap': return { type: 'object (free-form)', notes };
    case 'ZodAny': case 'ZodUnknown': return { type: 'any', notes };
    case 'ZodObject': return { type: 'object', notes };
    case 'ZodUnion': case 'ZodDiscriminatedUnion': return { type: s._def.options.map((o) => describeType(peel(o).schema).type).join(' \\| '), notes };
    case 'ZodIntersection': return { type: 'object', notes };
    case 'ZodNull': return { type: 'null', notes };
    default: return { type: n.replace('Zod', '').toLowerCase(), notes };
  }
}

function flatten(schema, prefix = '', depth = 0, parentRequired = true, rows = []) {
  const { schema: s } = peel(schema);
  const n = s._def.typeName;
  if (n === 'ZodIntersection') { flatten(s._def.left, prefix, depth, parentRequired, rows); flatten(s._def.right, prefix, depth, parentRequired, rows); return rows; }
  if (n !== 'ZodObject') {
    const d = describeType(s);
    rows.push({ name: prefix.replace(/\.$/, '') || '(body)', type: d.type, required: parentRequired, notes: d.notes });
    return rows;
  }
  for (const [key, raw] of Object.entries(s.shape)) {
    const p = peel(raw);
    const d = describeType(p.schema);
    const notes = [...d.notes];
    if (p.def !== undefined) notes.push(`default \`${JSON.stringify(p.def)}\``);
    rows.push({ name: prefix + key, type: d.type + (p.nullable ? ' \\| null' : ''), required: parentRequired && !p.optional, notes });
    if (depth < 3) {
      if (p.schema._def.typeName === 'ZodObject') flatten(p.schema, `${prefix}${key}.`, depth + 1, parentRequired && !p.optional, rows);
      else if (p.schema._def.typeName === 'ZodArray') {
        const el = peel(p.schema._def.type).schema;
        // children of array items are required *per item* (when the array itself is required)
        if (el._def.typeName === 'ZodObject') flatten(el, `${prefix}${key}[].`, depth + 1, parentRequired && !p.optional, rows);
      }
    }
  }
  return rows;
}

const table = (rows, withReq = true) => {
  if (!rows.length) return '';
  const head = withReq ? '| Field | Type | Required | Notes |\n|---|---|---|---|' : '| Field | Type | Notes |\n|---|---|---|';
  const body = rows.map((r) => (withReq ? `| \`${r.name}\` | ${r.type} | ${r.required ? 'yes' : 'no'} | ${r.notes.join('; ')} |` : `| \`${r.name}\` | ${r.type} | ${r.notes.join('; ')} |`));
  return `${head}\n${body.join('\n')}\n`;
};

// ── 4. per-route facts ──────────────────────────────────────────────────────────────────
const KNOWN_LOCAL = { orgOwner: 'caller must be an owner of `:orgId` (or platform admin); other tenants get 404' };

function authFacts(handlers) {
  const facts = { auth: 'Public (no token)', permissions: [], notes: [], idem: null, schemas: {} };
  const guarded = handlers.find((h) => h.__guard);
  if (guarded) {
    const perms = handlers.find((h) => h.__guard === 'permission');
    facts.auth = 'Bearer token · role on the event (404 if none)';
    facts.permissions = perms ? perms.__perms : [];
  } else if (handlers.includes(originals.authenticate)) facts.auth = 'Bearer token (any signed-in user)';
  else if (handlers.includes(originals.optionalAuth)) facts.auth = 'Optional bearer token (anonymous allowed)';
  if (handlers.includes(originals.requirePlatformAdmin)) facts.auth = 'Bearer token · platform administrator';
  if (handlers.includes(originals.publicEvent)) facts.notes.push('The event must be published, open or closed (and not hidden), otherwise 404.');
  for (const h of handlers) {
    if (h.__schemas) facts.schemas = { ...facts.schemas, ...h.__schemas };
    if (h.__idem) facts.idem = h.__idem;
    if (h.name && KNOWN_LOCAL[h.name]) facts.notes.push(`Also: ${KNOWN_LOCAL[h.name]}.`);
  }
  // directly-listed requirePermission wrappers (outside guard())
  const direct = handlers.filter((h) => h.__guard === 'permission' && !guarded);
  if (direct.length) facts.permissions = direct.flatMap((h) => h.__perms);
  if (!guarded && direct.length) facts.auth = 'Bearer token · permission on the event';
  return facts;
}

// ── 5. summaries for the routes that need no curated text ───────────────────────────────
const ACTIONS = new Set(['publish', 'unpublish', 'approve', 'reject', 'cancel', 'submit', 'schedule', 'send', 'retract', 'correct', 'revoke', 'reissue', 'archive', 'verify', 'resolve', 'override', 'insert', 'enable', 'disable', 'hide', 'show', 'dismiss', 'click', 'view', 'read', 'pay', 'commit', 'validate', 'reindex', 'refresh', 'logout', 'book']);
const singular = (w) => (w.endsWith('ies') ? `${w.slice(0, -3)}y` : w.endsWith('sses') ? w.slice(0, -2) : w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);
const human = (w) => w.replace(/-/g, ' ');

function autoSummary(method, routePath) {
  const parts = routePath.replace(/^\/v1\//, '').split('/').filter((p) => !['admin', 'platform', 'partner'].includes(p));
  const named = parts.filter((p) => !p.startsWith(':') && p !== 'events' && p !== 'me');
  const last = parts[parts.length - 1];
  const isParam = last.startsWith(':');
  const noun = (w) => human(singular(w));
  if (isParam) {
    const res = parts[parts.length - 2];
    return { GET: `Get a ${noun(res)}`, PATCH: `Update a ${noun(res)}`, PUT: `Replace a ${noun(res)}`, DELETE: `Delete a ${noun(res)}` }[method] || `${method} ${noun(res)}`;
  }
  if (method === 'POST' && ACTIONS.has(last)) {
    const res = [...parts].reverse().find((p, i) => i > 0 && !p.startsWith(':'));
    return `${last[0].toUpperCase()}${last.slice(1)} ${res ? `a ${noun(res)}` : ''}`.trim();
  }
  const res = named[named.length - 1] || 'events';
  return { GET: `List ${human(res)}`, POST: `Create a ${noun(res)}`, PUT: `Replace ${human(res)}`, PATCH: `Update ${human(res)}`, DELETE: `Delete ${human(res)}` }[method];
}

// ── 6. render ───────────────────────────────────────────────────────────────────────────
const pathParams = (p) => [...p.matchAll(/:([A-Za-z]+)/g)].map((m) => m[1]);
const idLike = (n) => /id$/i.test(n) || n === 'id';

function renderRoute(r) {
  const key = `${r.method} /v1${r.path}`;
  const info = curated[key] || {};
  const f = authFacts(r.handlers);
  const summary = info.summary || autoSummary(r.method, `/v1${r.path}`);
  const lines = [`#### \`${r.method} /v1${r.path}\``, '', `**${summary}**`, ''];

  lines.push(`- **Auth:** ${info.auth || f.auth}`);
  if (f.permissions.length) lines.push(`- **Permission:** ${f.permissions.map((p) => `\`${p}\``).join(' + ')}`);
  if (f.idem) lines.push(`- **Idempotency:** header \`Idempotency-Key\` ${f.idem === 'required' ? '**required**' : 'supported (optional)'}`);
  if (info.returns) lines.push(`- **Returns:** ${info.returns}`);
  lines.push('');

  const names = pathParams(r.path);
  if (names.length) {
    const rows = f.schemas.params ? flatten(f.schemas.params) : names.map((n) => ({ name: n, type: idLike(n) ? 'string (uuid)' : 'string', required: true, notes: [] }));
    lines.push('**Path parameters**', '', table(rows.filter((x) => names.includes(x.name) || f.schemas.params)), '');
  }

  const queryRows = f.schemas.query ? flatten(f.schemas.query) : [];
  const extraQuery = Object.entries(info.query || {}).filter(([k]) => !queryRows.some((q) => q.name === k)).map(([name, notes]) => ({ name, type: 'string', required: /required/i.test(notes), notes: notes ? [notes] : [] }));
  if (queryRows.length || extraQuery.length) lines.push('**Query parameters**', '', table([...queryRows, ...extraQuery]), '');

  if (f.schemas.body) {
    const rows = flatten(f.schemas.body);
    lines.push('**Request body** (JSON)', '', table(rows) || '_(no fields)_', '');
  } else if (info.body) {
    lines.push(`**Request body:** ${info.body}`, '');
  } else if (['POST', 'PUT', 'PATCH'].includes(r.method)) {
    lines.push('**Request body:** none required.', '');
  }

  const notes = [...f.notes, ...(info.notes || [])];
  if (notes.length) lines.push('**Notes**', '', ...notes.map((n) => `- ${n}`), '');
  return lines.join('\n');
}

function build() {
  const out = [];
  const modules = moduleRouters().map(({ name, router }) => ({ name, routes: collect(router).sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method)) })).filter((m) => m.routes.length);
  const total = modules.reduce((n, m) => n + m.routes.length, 0);

  out.push('# TX EVENTS — API reference', '');
  out.push(`> **Generated from the code** by \`npm run docs:api\` (${total} endpoints, ${modules.length} modules). Do not edit this file by hand — change the code or \`scripts/api-docs.descriptions.js\` and regenerate.`, '');
  out.push(`Base URL: \`http://localhost:4000\` · every path below starts with \`/v1\` · JSON, UTF-8 · Postman/Insomnia: import the paths from this document.`, '');

  out.push('## Contents', '', '1. [Conventions](#conventions)', '2. [Authentication](#authentication)', '3. [Errors](#errors)', ...modules.map((m, i) => `${i + 4}. [${(moduleInfo[m.name] || [m.name])[0]}](#${anchor(moduleInfo[m.name] ? moduleInfo[m.name][0] : m.name)}) — ${m.routes.length} endpoints`), '');

  out.push('## Conventions', '');
  out.push(
    '| Topic | Rule |', '|---|---|',
    '| Success | `{ "data": … }`. Lists add `"meta": { page, pageSize, total, totalPages }` (query `?page=&pageSize=`) and sometimes counters (e.g. `statusCounts`). `204` has no body. |',
    '| Errors | `{ "error": { "code", "message", "correlation_id", "details?" } }` — see [Errors](#errors). |',
    '| Field naming | camelCase. Objects fixed by SRS §9.4 are **snake_case**: ticket, Copilot reply, match card. |',
    '| Money | integer **minor units** + `currency` (EGP 2,400.00 → `240000`). |',
    '| Time | UTC ISO-8601 strings. The event\'s IANA `timezone` is a separate field; format on the client. |',
    '| Language | Admin endpoints read/write bilingual objects `{ "en": "…", "ar": "…" }`. Attendee endpoints return one string picked by `?lang=en|ar` or `Accept-Language`, falling back to the event\'s default → fallback language. |',
    '| IDs | UUID v4 strings. A valid id that belongs to another tenant/event answers **404**. |',
    '| Idempotency | `Idempotency-Key: <uuid>` replays the first response for the same key + body (`Idempotent-Replayed: true`); same key + different body → 422 `IDEMPOTENCY_KEY_REUSED`. Required on `POST /v1/orders`. |',
    '| Scope | Admin: `/v1/admin/events/:eventId/…` · attendee: `/v1/events/:eventId/…` and `/v1/me/…` · scanner: `/v1/checkins/…` · webhooks: `/v1/webhooks/…` · platform admin: `/v1/platform/…` |',
    '| Tracing | Every response has `X-Request-Id`; send your own `X-Request-Id` to correlate. Quote `correlation_id` when reporting a problem. |',
    '| Rate limits | Global per IP; stricter on `/v1/auth/*`; Copilot 30 questions/hour/user/event. `429 RATE_LIMITED`. |',
    '',
  );

  out.push('## Authentication', '');
  out.push(
    'Send `Authorization: Bearer <accessToken>` (JWT, 15 min). When it expires the API answers `401 TOKEN_EXPIRED`; call `POST /v1/auth/refresh` with the refresh token — **each refresh returns a new refresh token and invalidates the old one**. Full details: [AUTHENTICATION.md](AUTHENTICATION.md).',
    '',
    '| "Auth" line in an endpoint | Meaning |', '|---|---|',
    '| Public (no token) | anyone |',
    '| Optional bearer token | works anonymously; a token adds personalised data (e.g. my access status) |',
    '| Bearer token (any signed-in user) | a valid access token; scope is the caller\'s own data |',
    '| Bearer token · role on the event | admin route: caller needs a role on `:eventId`\'s organization (otherwise **404**) **and** the listed permission (otherwise **403 `PERMISSION_DENIED`**, audited) |',
    '| Bearer token · platform administrator | `isPlatformAdmin` users only |',
    '',
    'Permissions are granted to roles in `src/shared/permissions.js` (owner, event_manager, finance, gate_staff + extra permissions supervisor, emergency_publishing, finance_access, content_create). `GET /v1/admin/events/:eventId/roles/matrix` returns the live matrix.',
    '',
  );

  out.push('## Errors', '');
  out.push('| HTTP | `code` examples | Meaning |', '|---|---|---|',
    '| 400 | `BAD_REQUEST`, `INVALID_JSON`, `TOKEN_INVALID` | malformed request |',
    '| 401 | `UNAUTHORIZED`, `TOKEN_EXPIRED`, `INVALID_TOKEN`, `SESSION_REVOKED`, `INVALID_CREDENTIALS`, `OTP_INVALID`, `INVALID_SIGNATURE` | not authenticated |',
    '| 403 | `PERMISSION_DENIED`, `ACCOUNT_DISABLED`, `NOT_ELIGIBLE`, `ACCESS_NOT_ELIGIBLE`, `EVENT_SPACE_LOCKED`, `COMMUNITY_JOIN_REQUIRED`, `TICKET_EMAIL_MISMATCH`, `EMERGENCY_PUBLISHING_REQUIRED` | authenticated but not allowed |',
    '| 404 | `NOT_FOUND`, `ROUTE_NOT_FOUND` | missing — **also** used for other tenants\' ids |',
    '| 409 | `ALREADY_EXISTS`, `INVALID_STATUS_TRANSITION`, `EVENT_LOCKED`, `SOLD_OUT`, `SESSION_FULL`, `MEETING_OVERLAP`, `RESOURCE_BUSY` | state/uniqueness conflict |',
    '| 410 | `GONE` | expired (e.g. export download) |',
    '| 422 | `VALIDATION_FAILED` (+ `details[{ field, code, message }]`), `PUBLISH_BLOCKED`, `SESSION_VALIDATION_FAILED`, `WEIGHTS_MUST_TOTAL_100`, `MISSING_PROVENANCE`, `NOT_OVERRIDABLE` | invalid input or business rule |',
    '| 429 | `RATE_LIMITED`, `ACCOUNT_LOCKED`, `OTP_RESEND_TOO_SOON`, `OTP_LOCKED` | slow down |',
    '| 501 | `SOCIAL_LOGIN_NOT_ENABLED`, `ACTION_NOT_SUPPORTED` | not implemented |',
    '| 500 | `INTERNAL_ERROR` | bug — report with `correlation_id` |', '');

  for (const m of modules) {
    const [title, blurb] = moduleInfo[m.name] || [m.name, ''];
    out.push(`## ${title}`, '', blurb, '', `_Module \`${m.name}\` — ${m.routes.length} endpoints._`, '');
    out.push('| Method | Path | Summary |', '|---|---|---|');
    for (const r of m.routes) {
      const key = `${r.method} /v1${r.path}`;
      out.push(`| \`${r.method}\` | \`/v1${r.path}\` | ${(curated[key] && curated[key].summary) || autoSummary(r.method, `/v1${r.path}`)} |`);
    }
    out.push('');
    for (const r of m.routes) out.push(renderRoute(r));
  }
  return { text: out.join('\n').replace(/\n{3,}/g, '\n\n'), total };
}

function anchor(title) {
  return title.toLowerCase().replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-');
}

// Reused by scripts/generate-postman.js (same introspection, same descriptions).
module.exports = { collect, authFacts, flatten, peel, describeType, autoSummary, moduleInfo, curated, moduleRouters, originals, singular };

if (require.main === module) {
  const { text, total } = build();
  const target = path.join(__dirname, '..', 'docs', 'API_REFERENCE.md');
  fs.writeFileSync(target, text, 'utf8');
  console.log(`Wrote ${path.relative(process.cwd(), target)} — ${total} endpoints, ${text.split('\n').length} lines`);
  process.exit(0);
}
