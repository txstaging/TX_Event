'use strict';

/**
 * Generates the Postman collection + environment FROM THE CODE.
 *
 *   npm run docs:postman      →  docs/postman/TX-EVENTS.postman_collection.json
 *                                docs/postman/TX-EVENTS.local.postman_environment.json
 *
 * Same introspection as scripts/generate-api-docs.js (auth rule, permissions, zod schemas, idempotency) so the
 * collection always matches the API. Request bodies are EXAMPLES built from the real validation schemas and are
 * validated against those schemas at generation time. Human text comes from scripts/api-docs.descriptions.js.
 */
const fs = require('fs');
const path = require('path');
const docs = require('./generate-api-docs');

const { collect, authFacts, flatten, peel, autoSummary, moduleInfo, curated, moduleRouters } = docs;

// ── Example body generation from zod ───────────────────────────────────────────────────
const UUID_RE = /^\{\{.*\}\}$/;
const DUMMY_UUID = '00000000-0000-4000-8000-000000000000';

const varFor = (hint) => (!hint || hint === 'id' ? 'id' : hint.replace(/\[\]/g, ''));

function stringExample(s, hint) {
  const checks = s._def.checks || [];
  const kinds = checks.map((c) => c.kind);
  const min = (checks.find((c) => c.kind === 'min') || {}).value;
  const max = (checks.find((c) => c.kind === 'max') || {}).value;
  const h = (hint || '').toLowerCase();
  if (kinds.includes('uuid')) return `{{${varFor(hint)}}}`;
  if (kinds.includes('email') || h.includes('email')) return h.includes('owner') ? 'owner@example.com' : 'new.person@example.com';
  if (kinds.includes('datetime')) return '2027-03-12T07:00:00.000Z';
  if (kinds.includes('url') || h.endsWith('url')) return 'https://example.com/asset';
  if (h === 'key') return 'sample_key';
  if (h.includes('password')) return 'New-Passw0rd!123';
  if (h === 'slug') return 'my-event-2027';
  if (h === 'country') return 'EG';
  if (h === 'currency') return 'EGP';
  if (h === 'timezone') return 'Africa/Cairo';
  if (h.includes('color')) return '#7CBC0E';
  if (h === 'code') return 'A-01';
  if (h === 'reason' || h === 'note') return 'Reason for this action';
  if (h === 'token') return '{{token}}';
  let v = h ? `${hint} sample` : 'sample';
  const re = checks.find((c) => c.kind === 'regex');
  if (re && String(re.regex).includes('\\d{4}-\\d{2}')) v = '2027-03';
  if (re && String(re.regex).includes('^#')) v = '#7CBC0E';
  if (typeof min === 'number' && v.length < min) v = v.padEnd(min, 'x');
  if (typeof max === 'number' && v.length > max) v = v.slice(0, max);
  return v;
}

function example(schema, hint = '', depth = 0, patch = false) {
  const p = peel(schema);
  const s = p.schema;
  if (p.def !== undefined && typeof p.def !== 'object') return p.def;
  switch (s._def.typeName) {
    case 'ZodObject': {
      const entries = Object.entries(s.shape).map(([k, v]) => [k, v, peel(v)]);
      let chosen = entries.filter(([, , pp]) => !pp.optional);
      if (!chosen.length) chosen = entries.slice(0, 3); // all optional (i18n text, …): show a few
      else if (patch && depth === 0) chosen = [...chosen, ...entries.filter(([, , pp]) => pp.optional).slice(0, 1)]; // an edit needs at least one changed field
      if (depth > 3) return {};
      return Object.fromEntries(chosen.map(([k, v]) => [k, example(v, k, depth + 1, patch)]));
    }
    case 'ZodString': return stringExample(s, hint);
    case 'ZodNumber': {
      const checks = s._def.checks || [];
      const min = (checks.find((c) => c.kind === 'min') || {}).value;
      const max = (checks.find((c) => c.kind === 'max') || {}).value;
      const v = typeof min === 'number' ? Math.max(min, 1) : 1;
      return typeof max === 'number' ? Math.min(v, max) : v;
    }
    case 'ZodBoolean': return false;
    case 'ZodDate': return /end|to$|until|expires/i.test(hint) ? '2027-03-14T16:00:00.000Z' : /scheduled|starts|from|start/i.test(hint) ? '2027-03-12T07:00:00.000Z' : '2027-03-12T07:00:00.000Z';
    case 'ZodEnum': return s._def.values[0];
    case 'ZodNativeEnum': return Object.values(s._def.values)[0];
    case 'ZodLiteral': return s._def.value;
    case 'ZodArray': {
      const n = s._def.minLength ? s._def.minLength.value : 1;
      return Array.from({ length: Math.max(n, 1) }, () => example(s._def.type, hint, depth + 1, patch));
    }
    case 'ZodRecord': case 'ZodMap': case 'ZodAny': case 'ZodUnknown': return {};
    case 'ZodUnion': case 'ZodDiscriminatedUnion': return example(s._def.options[0], hint, depth, patch);
    case 'ZodIntersection': return { ...example(s._def.left, hint, depth, patch), ...example(s._def.right, hint, depth, patch) };
    case 'ZodNull': return null;
    default: return null;
  }
}

/** Hand-tuned bodies where the generic example would be wrong or unhelpful (keys: "METHOD /v1/path"). */
const BODY = {
  'POST /v1/auth/staff/login': { email: '{{staffEmail}}', password: '{{staffPassword}}' },
  'POST /v1/auth/otp/request': { email: '{{attendeeEmail}}', language: 'en' },
  'POST /v1/auth/otp/verify': { email: '{{attendeeEmail}}', code: '{{otpCode}}' },
  'POST /v1/auth/refresh': { refreshToken: '{{refreshToken}}' },
  'POST /v1/auth/password/forgot': { email: '{{staffEmail}}' },
  // The new password equals {{staffPassword}} on purpose: the collection stays re-runnable (change it in the environment to really rotate).
  'POST /v1/auth/password/reset': { token: '{{resetToken}}', newPassword: '{{staffPassword}}' },
  'POST /v1/auth/password/change': { currentPassword: '{{staffPassword}}', newPassword: '{{staffPassword}}' },
  'POST /v1/events/:eventId/registrations': { passTypeId: '{{passTypeId}}', answers: { full_name: 'Ahmed Samir', email: '{{attendeeEmail}}', job_title: 'founder', interests: ['fintech'] }, consents: { marketing: true, networking: true, ai_matchmaking: true } },
  'POST /v1/orders': { items: [{ passTypeId: '{{passTypeId}}', quantity: 2, holders: [{ name: 'Sara Ahmed', email: '{{attendeeEmail}}', isSelf: true }, { name: 'Karim Hassan', email: 'karim@example.com' }] }], couponCode: 'EARLY10', showInAttendeeList: true, paymentMode: 'pay_later' },
  'POST /v1/orders/quote': { items: [{ passTypeId: '{{passTypeId}}', quantity: 2 }], couponCode: 'EARLY10' },
  'POST /v1/orders/:id/pay': { method: 'card' },
  'POST /v1/platform/news/categories': { key: 'startups', name: { en: 'Startups', ar: 'شركات ناشئة' } },
  'POST /v1/volunteer-opportunities/:id/applications': { phone: '+201001234567', roleId: '{{roleId}}', motivation: 'I helped organize two university events and enjoy working with people.', consent: true },
  'POST /v1/ai/assistant/query': { question: 'ما الفعاليات المناسبة لي في القاهرة الشهر القادم؟' },
  'POST /v1/ai/help/query': { question: 'كيف أسترد ثمن تذكرة؟' },
  'POST /v1/dev/payments/:orderId/simulate': { outcome: 'succeeded' },
  'POST /v1/checkins/validate': { qrToken: '{{qrToken}}', deviceId: '{{deviceId}}' },
  'POST /v1/ai/copilot/query': { eventId: '{{eventId}}', question: 'Is the lounge included in the Business pass?', language: 'en' },
  'POST /v1/admin/events': { name: { en: 'My New Event', ar: 'فعاليتي الجديدة' }, type: 'conference', startsAt: '2027-03-12T07:00:00.000Z', endsAt: '2027-03-14T16:00:00.000Z', timezone: 'Africa/Cairo', city: 'Cairo', country: 'EG' },
  'POST /v1/admin/events/:eventId/status': { to: 'published' },
  'PUT /v1/admin/events/:eventId/passes/:id/entitlements': { rules: [{ subjectType: 'session_group', subjectKey: 'main_stage', access: 'included' }, { subjectType: 'benefit', subjectKey: 'meetings', access: 'included' }], note: 'Updated rights' },
};
const WEBHOOK = '{\n  "id": "evt_{{$guid}}",\n  "type": "payment.succeeded",\n  "orderId": "{{orderId}}",\n  "amountMinor": {{amountMinor}},\n  "currency": "EGP",\n  "providerTxnId": "txn_{{$randomInt}}"\n}';
const CSV = 'Full name,Type,Email,Website\nNour Saleh,mentor,nour@example.com,https://example.com\n';

// ── Postman building blocks ────────────────────────────────────────────────────────────
const FIXED_PATH_VARS = { kind: 'registrations', type: 'agenda', provider: 'mock', slug: 'practical-info', token: '', userId: '', candidateId: '', jobId: '', contactId: '' };
const SINGULAR = { news: 'news', faq: 'faq', passes: 'pass', entitlements: 'entitlement', status: 'status' };
const singularWord = (w) => SINGULAR[w] || (w.endsWith('ies') ? `${w.slice(0, -3)}y` : w.endsWith('sses') ? w.slice(0, -2) : w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);
const camel = (w) => w.replace(/-([a-z])/g, (_, c) => c.toUpperCase());

/** `:id` becomes e.g. `sessionId` from the preceding segment, so each resource has its own variable. */
function pathVarName(segments, index) {
  const name = segments[index].slice(1);
  if (name !== 'id') return name;
  const prev = [...segments.slice(0, index)].reverse().find((s) => !s.startsWith(':'));
  return prev ? `${camel(singularWord(prev))}Id` : 'id';
}

const MODULE_ORDER = ['auth', 'identity', 'events', 'commerce', 'agenda', 'directory', 'checkin', 'networking', 'news', 'ai', 'notifications', 'reports', 'audit'];
// Attendee sign-in first, staff sign-in LAST so "Run collection" ends up with the organizer token for the admin folders.
const AUTH_FIRST = ['/auth/otp/request', '/auth/otp/verify', '/auth/staff/login', '/auth/refresh'];
/** Requests that END the current session or change credentials — kept in their own folder at the very end. */
const SESSION_ENDING = [/^POST \/auth\/logout$/, /^POST \/auth\/logout-all$/, /^POST \/auth\/password\/(change|reset)$/, /^DELETE \/auth\/sessions\/:id$/];
const isSessionEnding = (r) => SESSION_ENDING.some((re) => re.test(`${r.method} ${r.path}`));

function folderOf(routePath) {
  const parts = routePath.split('/').filter(Boolean);
  const audience = parts.includes('admin') ? 'Admin' : parts.includes('platform') ? 'Platform' : parts.includes('partner') ? 'Partner' : parts[0] === 'me' ? 'Me' : parts[0] === 'checkins' ? 'Scanner' : parts[0] === 'webhooks' || parts[0] === 'dev' ? 'Payments' : parts[0] === 'auth' ? 'Auth' : 'App';
  const skip = new Set(['admin', 'platform', 'partner', 'events', 'me', 'v1']);
  const resource = parts.find((p) => !skip.has(p) && !p.startsWith(':') && p !== 'auth' && p !== 'checkins' && p !== 'webhooks' && p !== 'dev') || parts.find((p) => !p.startsWith(':') && p !== 'events') || 'root';
  return audience === 'Auth' ? 'Sign-in & sessions' : `${audience} · ${resource.replace(/-/g, ' ')}`;
}

function testScript(r, key, varName) {
  const lines = ['const j = pm.response.json ? (() => { try { return pm.response.json(); } catch (e) { return {}; } })() : {};', 'const d = j && j.data;'];
  const set = (name, expr) => `if (${expr}) pm.collectionVariables.set('${name}', ${expr});`;
  if (['POST /v1/auth/staff/login', 'POST /v1/auth/otp/verify', 'POST /v1/auth/refresh'].includes(key)) {
    lines.push(
      "if (pm.response.code === 200 && d) {",
      "  pm.collectionVariables.set('accessToken', d.accessToken); pm.collectionVariables.set('refreshToken', d.refreshToken);",
      "  const ms = d.memberships || [];",
      "  // prefer an event attendees can actually see (open/published); drafts are invisible to public routes",
      "  const m = ms.find((x) => x.event && ['open', 'published'].includes(x.event.status)) || ms[0];",
      "  if (m && m.event) pm.collectionVariables.set('eventId', m.event.id);",
      "  if (m && m.organization) pm.collectionVariables.set('orgId', m.organization.id);",
      '}',
    );
  } else if (key === 'POST /v1/auth/otp/request') lines.push(set('otpCode', 'd && d.devCode'));
  else if (key === 'POST /v1/auth/password/forgot') lines.push(set('resetToken', 'd && d.devToken'));
  // A newly created event is a DRAFT: keep it out of `eventId` so public routes and every other folder keep using the seeded open event.
  else if (key === 'POST /v1/admin/events') lines.push("if (pm.response.code === 201 && d) pm.collectionVariables.set('createdEventId', d.id);");
  else if (key === 'POST /v1/orders') lines.push("if (pm.response.code === 201 && d) { pm.collectionVariables.set('orderId', d.id); const t = d.totalMinor !== undefined ? d.totalMinor : (d.total && d.total.amountMinor); if (t !== undefined) pm.collectionVariables.set('amountMinor', t); }");
  else if (key === 'GET /v1/me/tickets') lines.push("const t = Array.isArray(d) && d[0]; if (t) { pm.collectionVariables.set('ticketId', t.ticket_id); if (t.qr_payload) pm.collectionVariables.set('qrToken', t.qr_payload); }");
  else if (key === 'GET /v1/events/:eventId/passes') lines.push("const p = Array.isArray(d) && (d.find((x) => x.purchasable !== false) || d[0]); if (p) pm.collectionVariables.set('passTypeId', p.id);");
  else if (key === 'GET /v1/me/matches') lines.push("const c = Array.isArray(d) && d[0]; if (c) pm.collectionVariables.set('candidateId', c.match_user_id);");
  else if (r.method === 'POST' && varName && !/\/(publish|unpublish|approve|reject|cancel|submit|schedule|send|retract|correct|revoke|reissue|archive|verify|resolve|override|insert|enable|disable|hide|show|dismiss|click|view|read|pay|commit|validate|reindex|logout|book|simulate|sync|heartbeat|feedback|preview-recipients|ai-enrich|request-changes|logout-all|refresh)(\/|$)/.test(r.path)) {
    lines.push(`if ((pm.response.code === 201 || pm.response.code === 200) && d && d.id) pm.collectionVariables.set('${varName}', d.id);`);
  } else if (r.method === 'GET' && varName && /^\/(admin\/events(\/:eventId)?|events|platform\/organizations|platform\/events)/.test(r.path) && !r.path.endsWith(`:${varName}`)) {
    // list endpoints: remember the first row so follow-up requests work without copy/paste (only if still empty)
    lines.push(`const first = Array.isArray(d) ? d[0] : null; if (first && first.id && !pm.collectionVariables.get('${varName}')) pm.collectionVariables.set('${varName}', first.id);`);
  }
  // 501 is a documented answer (social sign-in / unsupported action); anything else >= 500 is a server bug.
  lines.push("pm.test('no server error (5xx)', function () { pm.expect(pm.response.code === 501 || pm.response.code < 500).to.eql(true); });");
  return lines;
}

function buildRequest(r) {
  const key = `${r.method} /v1${r.path}`;
  const info = curated[key] || {};
  const f = authFacts(r.handlers);
  const summary = info.summary || autoSummary(r.method, `/v1${r.path}`);
  const segments = r.path.split('/').filter(Boolean);
  const pathVars = segments.map((seg, i) => (seg.startsWith(':') ? { key: seg.slice(1), value: `{{${pathVarName(segments, i)}}}` } : null)).filter(Boolean);
  const lastStatic = [...segments].reverse().find((s) => !s.startsWith(':')) || '';
  const varName = lastStatic ? `${camel(singularWord(lastStatic))}Id` : null;

  // query
  const q = [];
  if (f.schemas.query) for (const row of flatten(f.schemas.query)) q.push({ key: row.name, value: '', description: [row.type, ...row.notes].join(' · '), disabled: !row.required });
  for (const [name, desc] of Object.entries(info.query || {})) {
    if (!q.some((x) => x.key === name)) q.push({ key: name, value: name === 'eventId' ? '{{eventId}}' : '', description: desc, disabled: !/required/i.test(desc) && name !== 'eventId' });
  }
  const queryDefaults = { eventId: '{{eventId}}', passTypeId: '{{passTypeId}}', deviceId: '{{deviceId}}', lang: 'en', q: 'summit', sessionId: '{{sessionId}}' };
  q.forEach((x) => { if (!x.value && queryDefaults[x.key] && !x.disabled) x.value = queryDefaults[x.key]; if (x.key in queryDefaults && !x.value) x.value = queryDefaults[x.key]; });

  const url = {
    raw: `{{baseUrl}}/v1${r.path}${q.filter((x) => !x.disabled).length ? `?${q.filter((x) => !x.disabled).map((x) => `${x.key}=${x.value}`).join('&')}` : ''}`,
    host: ['{{baseUrl}}'],
    path: ['v1', ...segments],
    ...(pathVars.length ? { variable: pathVars } : {}),
    ...(q.length ? { query: q } : {}),
  };

  const header = [];
  let body;
  let exampleObj;
  const isCsv = key === 'POST /v1/admin/events/:eventId/import/validate' || key === 'POST /v1/admin/events/:eventId/import/commit';
  if (isCsv) {
    header.push({ key: 'Content-Type', value: 'text/csv' });
    body = { mode: 'raw', raw: CSV, options: { raw: { language: 'text' } } };
    url.query = [{ key: 'kind', value: 'speakers' }];
    url.raw += '?kind=speakers';
  } else if (key === 'POST /v1/webhooks/payments/:provider') {
    header.push({ key: 'Content-Type', value: 'application/json' }, { key: 'x-timestamp', value: '{{webhookTimestamp}}' }, { key: 'x-signature', value: '{{webhookSignature}}' });
    body = { mode: 'raw', raw: WEBHOOK, options: { raw: { language: 'json' } } };
  } else if (f.schemas.body || BODY[key]) {
    exampleObj = BODY[key] || example(f.schemas.body, '', 0, r.method === 'PATCH');
    header.push({ key: 'Content-Type', value: 'application/json' });
    body = { mode: 'raw', raw: JSON.stringify(exampleObj, null, 2), options: { raw: { language: 'json' } } };
  } else if (['POST', 'PUT', 'PATCH'].includes(r.method)) {
    header.push({ key: 'Content-Type', value: 'application/json' });
    body = { mode: 'raw', raw: '{}', options: { raw: { language: 'json' } } };
  }
  if (f.idem) header.push({ key: 'Idempotency-Key', value: '{{$guid}}', description: f.idem === 'required' ? 'Required' : 'Optional — repeat the same key to replay the first response' });

  const desc = [
    `**${summary}**`, '',
    `**Auth:** ${info.auth || f.auth}`,
    ...(f.permissions.length ? [`**Permission:** ${f.permissions.map((p) => `\`${p}\``).join(' + ')}`] : []),
    ...(info.returns ? [`**Returns:** ${info.returns}`] : []),
    ...([...f.notes, ...(info.notes || [])].length ? ['', '**Notes**', ...[...f.notes, ...(info.notes || [])].map((n) => `- ${n}`)] : []),
    '', `_Full reference: docs/API_REFERENCE.md_`,
  ].join('\n');

  const events = [{ listen: 'test', script: { type: 'text/javascript', exec: testScript(r, key, varName) } }];
  if (key === 'POST /v1/webhooks/payments/:provider') {
    events.unshift({
      listen: 'prerequest',
      script: {
        type: 'text/javascript',
        exec: [
          '// HMAC-SHA256 over `${timestamp}.${rawBody}` with the shared webhook secret (see docs/API_REFERENCE.md).',
          'const ts = Math.floor(Date.now() / 1000).toString();',
          "const raw = pm.variables.replaceIn(pm.request.body.raw);",
          "pm.collectionVariables.set('webhookTimestamp', ts);",
          "pm.collectionVariables.set('webhookSignature', CryptoJS.HmacSHA256(ts + '.' + raw, pm.collectionVariables.get('webhookSecret')).toString(CryptoJS.enc.Hex));",
        ],
      },
    });
  }

  const isPublic = f.auth.startsWith('Public') || Boolean(info.auth && /^No bearer/.test(info.auth));
  return {
    item: { name: `${r.method} ${summary}`, event: events, request: { method: r.method, header, ...(body ? { body } : {}), url, description: desc, ...(isPublic ? { auth: { type: 'noauth' } } : {}) } },
    exampleObj,
    schema: f.schemas.body,
    key,
    extraVars: collectUuidVars(exampleObj),
  };
}

function collectUuidVars(o, out = new Set()) {
  if (typeof o === 'string') { const m = o.match(/^\{\{([A-Za-z0-9_]+)\}\}$/); if (m) out.add(m[1]); } else if (Array.isArray(o)) o.forEach((x) => collectUuidVars(x, out));
  else if (o && typeof o === 'object') Object.values(o).forEach((x) => collectUuidVars(x, out));
  return out;
}

/** For offline validation only: Postman `{{variables}}` become plausible concrete values. */
const LITERALS = { attendeeEmail: 'a@example.com', staffEmail: 'a@example.com', otpCode: '123456', refreshToken: 'x'.repeat(40), resetToken: 'x'.repeat(40), staffPassword: 'Demo-Passw0rd!', token: 'x'.repeat(40) };
function deepReplace(o) {
  if (typeof o === 'string') {
    if (!UUID_RE.test(o)) return o;
    const name = o.slice(2, -2);
    return LITERALS[name] !== undefined ? LITERALS[name] : DUMMY_UUID;
  }
  if (Array.isArray(o)) return o.map(deepReplace);
  if (o && typeof o === 'object') return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, deepReplace(v)]));
  return o;
}

// ── Assemble ───────────────────────────────────────────────────────────────────────────
function build() {
  const variables = new Map();
  const addVar = (key, value = '') => { if (!variables.has(key)) variables.set(key, value); };
  const failures = [];
  let total = 0;

  const mods = moduleRouters().map(({ name, router }) => ({ name, routes: collect(router) })).filter((m) => m.routes.length);
  mods.sort((a, b) => (MODULE_ORDER.indexOf(a.name) + 1 || 99) - (MODULE_ORDER.indexOf(b.name) + 1 || 99));

  const ending = [];
  const items = mods.map((m) => {
    const routes = m.routes.filter((r) => !(m.name === 'auth' && isSessionEnding(r))).sort((a, b) => {
      const pa = AUTH_FIRST.findIndex((p) => `/v1${a.path}`.endsWith(p)); const pb = AUTH_FIRST.findIndex((p) => `/v1${b.path}`.endsWith(p));
      if (pa !== -1 || pb !== -1) return (pa === -1 ? 99 : pa) - (pb === -1 ? 99 : pb);
      // Within a folder: lists/creates first, then item reads/edits/actions, DELETEs LAST (so an id is never deleted before it is used).
      const METHOD_ORDER = { GET: 0, POST: 1, PUT: 2, PATCH: 3, DELETE: 4 };
      const del = (r) => (r.method === 'DELETE' ? 1 : 0);
      return folderOf(a.path).localeCompare(folderOf(b.path)) || del(a) - del(b) || a.path.localeCompare(b.path) || METHOD_ORDER[a.method] - METHOD_ORDER[b.method];
    });
    const folders = new Map();
    for (const r of routes) {
      const built = buildRequest(r);
      total += 1;
      const segs = r.path.split('/').filter(Boolean);
      segs.forEach((s, i) => { if (s.startsWith(':')) addVar(pathVarName(segs, i), FIXED_PATH_VARS[s.slice(1)] ?? ''); });
      built.extraVars.forEach((v) => addVar(v));
      if (built.schema && built.exampleObj !== undefined) { // validates generated AND hand-tuned bodies against the real schema
        const res = built.schema.safeParse(deepReplace(built.exampleObj));
        if (!res.success) failures.push({ key: built.key, issues: res.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`) });
      }
      const f = folderOf(r.path);
      if (!folders.has(f)) folders.set(f, []);
      folders.get(f).push(built.item);
    }
    if (m.name === 'auth') {
      for (const r of m.routes.filter(isSessionEnding)) {
        const built = buildRequest(r);
        total += 1;
        const segs = r.path.split('/').filter(Boolean);
        segs.forEach((s, i) => { if (s.startsWith(':')) addVar(pathVarName(segs, i), ''); });
        ending.push(built.item);
      }
    }
    const [title, blurb] = moduleInfo[m.name] || [m.name, ''];
    const subs = [...folders.entries()];
    return { name: title, description: blurb, item: subs.length === 1 ? subs[0][1] : subs.map(([name, item]) => ({ name, item })) };
  });
  items.push({ name: 'Sign out & password changes (run last)', description: 'These requests END the current session or change credentials, so they sit at the end: running the whole collection top-to-bottom would otherwise sign you out halfway.', item: ending });

  ['baseUrl', 'accessToken', 'refreshToken', 'eventId', 'orgId', 'staffEmail', 'staffPassword', 'attendeeEmail', 'otpCode', 'resetToken', 'passTypeId', 'orderId', 'amountMinor', 'qrToken', 'deviceId', 'webhookSecret', 'webhookTimestamp', 'webhookSignature'].forEach((k) => addVar(k));
  const defaults = { baseUrl: 'http://localhost:4000', staffEmail: 'sara@txevents.example', staffPassword: 'Demo-Passw0rd!', attendeeEmail: 'ahmed.samir@mail.example', webhookSecret: 'dev-webhook-secret' };
  Object.assign(Object.fromEntries([]), defaults);
  for (const [k, v] of Object.entries(defaults)) variables.set(k, v);

  // Auto-fill ids once per event after sign-in, so any request can be run on its own (and the run-all order does not matter).
  const BOOTSTRAP = ['venues', 'zones', 'rooms', 'tracks', 'session-types', 'sessions', 'speakers', 'partners', 'booths', 'passes', 'forms', 'devices', 'faq', 'pages', 'news', 'meeting-resources', 'notifications', 'refunds', 'orders'];
  const bootstrapMap = Object.fromEntries(BOOTSTRAP.map((seg) => [seg, `${camel(singularWord(seg))}Id`]));
  bootstrapMap.passes = 'passId'; // also copied to passTypeId below
  BOOTSTRAP.forEach((seg) => addVar(bootstrapMap[seg]));
  addVar('passTypeId');
  const bootstrapScript = [
    '// Auto-fill ids (venueId, sessionId, passTypeId, …) from the admin lists — once per event, only for variables that are still empty.',
    "const token = pm.collectionVariables.get('accessToken'); const ev = pm.collectionVariables.get('eventId');",
    "const url = pm.request.url.getPath();",
    "if (token && ev && pm.collectionVariables.get('__bootstrappedFor') !== ev && !url.includes('/auth/') && !url.startsWith('/v1/events') ) {",
    "  pm.collectionVariables.set('__bootstrappedFor', ev);",
    `  const lists = ${JSON.stringify(bootstrapMap)};`,
    "  const base = pm.variables.get('baseUrl'); // resolves environment first, then collection (so a custom environment baseUrl is honoured)",
    "  Object.entries(lists).forEach(([seg, v]) => {",
    "    if (pm.collectionVariables.get(v)) return;",
    "    pm.sendRequest({ url: `${base}/v1/admin/events/${ev}/${seg}?pageSize=5`, method: 'GET', header: { Authorization: 'Bearer ' + token } }, (err, res) => {",
    "      if (err || !res || res.code !== 200) return;",
    "      let j; try { j = res.json(); } catch (e) { return; }",
    "      const first = Array.isArray(j.data) ? j.data[0] : null;",
    "      if (first && first.id) { pm.collectionVariables.set(v, first.id); if (seg === 'passes' && !pm.collectionVariables.get('passTypeId')) pm.collectionVariables.set('passTypeId', first.id); }",
    '    });',
    '  });',
    '}',
  ];

  const collection = {
    event: [{ listen: 'prerequest', script: { type: 'text/javascript', exec: bootstrapScript } }],
    info: {
      name: 'TX EVENTS API',
      description: [
        `# TX EVENTS API — ${total} requests`,
        '',
        'Generated from the code (`npm run docs:postman`). Import this file **and** the environment file, select the environment, then:',
        '',
        '1. **Sign in**: *Sign-in & sessions → POST Staff sign-in* (seed user `sara@txevents.example`). The test script stores `accessToken`, `refreshToken`, `eventId`, `orgId`.',
        '2. For attendee calls run *POST Request a sign-in code* (dev mode returns `devCode`, stored as `otpCode`) then *POST Verify the e-mail code*. The latest login decides whose token is used.',
        '3. After you sign in, the first admin request **auto-fills common ids** (`venueId`, `sessionId`, `passTypeId`, `deviceId`, …) from the event\'s lists; list requests remember the first row, create requests store the new id. Path parameters use these variables, so any request can be run on its own.',
        '4. Running the whole collection is a smoke test: some requests are *expected* to answer 4xx (state machines, permissions, "already exists"). The collection asserts only that no request returns a 5xx.',
        '5. Payment flow: sign in as an attendee → *App · passes* → *App · registrations* → *App · orders* (POST) → *Payments · simulate* (dev) or the signed webhook request (its pre-request script computes the HMAC with `webhookSecret`).',
        '',
        'Authorization is set once on the collection (Bearer `{{accessToken}}`); public endpoints override it with *No Auth*. Full documentation: `docs/API_REFERENCE.md`.',
      ].join('\n'),
      schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
    },
    auth: { type: 'bearer', bearer: [{ key: 'token', value: '{{accessToken}}', type: 'string' }] },
    variable: [...variables.entries()].map(([key, value]) => ({ key, value })),
    item: items,
  };

  const environment = {
    id: 'tx-events-local',
    name: 'TX EVENTS — local',
    values: [...variables.entries()].filter(([k]) => ['baseUrl', 'staffEmail', 'staffPassword', 'attendeeEmail', 'webhookSecret'].includes(k)).map(([key, value]) => ({ key, value, type: key.includes('assword') || key === 'webhookSecret' ? 'secret' : 'default', enabled: true })),
    _postman_variable_scope: 'environment',
  };
  return { collection, environment, total, failures };
}

const { collection, environment, total, failures } = build();
const outDir = path.join(__dirname, '..', 'docs', 'postman');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'TX-EVENTS.postman_collection.json'), `${JSON.stringify(collection, null, 2)}\n`, 'utf8');
fs.writeFileSync(path.join(outDir, 'TX-EVENTS.local.postman_environment.json'), `${JSON.stringify(environment, null, 2)}\n`, 'utf8');
console.log(`Wrote docs/postman/ — ${total} requests, ${collection.variable.length} variables`);
if (failures.length) {
  console.error(`\n${failures.length} generated example bodies do NOT pass their own validation schema:`);
  failures.forEach((f) => console.error(` - ${f.key}\n     ${f.issues.join('\n     ')}`));
  process.exitCode = 1;
}
process.exit(process.exitCode || 0);
