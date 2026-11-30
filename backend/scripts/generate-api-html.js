'use strict';

/**
 * Generates docs/api-map.html — the browsable (Arabic) API map — FROM THE CODE.
 *
 *   npm run docs:html
 *
 * Same introspection as scripts/generate-api-docs.js (auth rule, permissions, zod fields, idempotency) and the
 * same human text (scripts/api-docs.descriptions.js). On top of that every endpoint gets:
 *   c   who calls it: web | mobile | scanner | both | server           (from the path, see `clientOf`)
 *   sc  the mobile screens that use it, e.g. ["M-09c"]                  (parsed from docs/MOBILE_APP.md)
 *   n   1 when the endpoint did not exist before the mobile v3 design   (not in scripts/api-baseline-v2.json)
 *
 * The page itself is scripts/templates/api-map.template.html — edit the look there, never in docs/api-map.html.
 */
const fs = require('fs');
const path = require('path');
const docs = require('./generate-api-docs');

const { collect, authFacts, flatten, autoSummary, moduleInfo, curated, moduleRouters } = docs;
const root = path.join(__dirname, '..');

// ── section order + Arabic labels (module name → label). Unknown modules are appended with their English title. ──
const AR = {
  auth: 'الدخول والحساب',
  app: 'إعدادات التطبيق والمساعدة',
  interests: 'الاهتمامات',
  identity: 'المؤسسات والفريق والأدوار',
  events: 'الإيفنتات والأماكن',
  commerce: 'التذاكر والتسجيل والطلبات',
  agenda: 'الأجندة والجلسات',
  directory: 'المتحدثين والشركاء والمحتوى',
  networking: 'الحضور والتواصل والاجتماعات',
  community: 'المجتمعات والمجموعات',
  volunteering: 'التطوع',
  news: 'الأخبار',
  ai: 'الذكاء الاصطناعي',
  notifications: 'الإشعارات',
  checkin: 'تسجيل الدخول والماسح',
  reports: 'لوحة المؤشرات والتقارير',
  audit: 'سجل المراجعة',
};

const BOTH = new Set(['POST /v1/auth/logout', 'POST /v1/auth/logout-all', 'GET /v1/auth/me', 'GET /v1/auth/memberships', 'POST /v1/auth/refresh', 'GET /v1/auth/sessions', 'DELETE /v1/auth/sessions/:id']);
const WEB_AUTH = new Set(['GET /v1/auth/invite/:token', 'POST /v1/auth/password/change', 'POST /v1/auth/password/forgot', 'POST /v1/auth/password/reset', 'POST /v1/auth/staff/login']);

function clientOf(key, p) {
  if (BOTH.has(key)) return 'both';
  if (WEB_AUTH.has(key) || /^\/v1\/(admin|platform|organizations|partner)(\/|$)/.test(p)) return 'web';
  if (/^\/v1\/checkins(\/|$)/.test(p)) return 'scanner';
  if (/^\/v1\/(webhooks|dev)(\/|$)/.test(p)) return 'server';
  return 'mobile';
}

// ── mobile screens from docs/MOBILE_APP.md ──────────────────────────────────────────────
const shape = (p) => p.split('?')[0].replace(/:[A-Za-z]+/g, ':').replace(/\/+$/, '');

function screenIds(cell) {
  const ids = new Set();
  for (const m of cell.matchAll(/\b(M-\d+)([a-z])?((?:\/[a-z])*)|\b(SP-\d|OBW-\d)\b/g)) {
    if (m[4]) { ids.add(m[4]); continue; }
    ids.add(m[1] + (m[2] || ''));
    for (const extra of (m[3] || '').split('/').filter(Boolean)) ids.add(m[1] + extra);
  }
  return [...ids];
}

function screensByEndpoint() {
  const file = path.join(root, 'docs', 'MOBILE_APP.md');
  const map = new Map();
  if (!fs.existsSync(file)) return map;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.startsWith('|')) continue;
    const cells = line.split('|').map((c) => c.trim());
    const ids = screenIds(cells[1] || '');
    if (!ids.length) continue;
    for (const m of cells.slice(2).join(' ').matchAll(/`(GET|POST|PUT|PATCH|DELETE) (\/[^\s`{]*)/g)) {
      const k = `${m[1]} ${shape(`/v1${m[2]}`)}`;
      if (!map.has(k)) map.set(k, new Set());
      ids.forEach((id) => map.get(k).add(id));
    }
  }
  return map;
}

// ── build ───────────────────────────────────────────────────────────────────────────────
const plain = (s) => String(s || '').replace(/\\\|/g, '|').replace(/`/g, '');
const rows = (list) => list.map((r) => [r.name, plain(r.type), r.required ? 1 : 0, plain(r.notes.join('; '))]);
const idLike = (n) => /id$/i.test(n);
const natural = (a, b) => a.localeCompare(b, 'en', { numeric: true });

function build() {
  const baselineFile = path.join(__dirname, 'api-baseline-v2.json');
  const baseline = new Set(fs.existsSync(baselineFile) ? JSON.parse(fs.readFileSync(baselineFile, 'utf8')) : []);
  const screens = screensByEndpoint();
  const usedScreens = new Set();
  const data = [];
  const sections = {};

  const routers = moduleRouters().map(({ name, router }) => ({ name, routes: collect(router) })).filter((m) => m.routes.length);
  const order = [...Object.keys(AR).filter((n) => routers.some((m) => m.name === n)), ...routers.map((m) => m.name).filter((n) => !AR[n])];

  for (const name of order) {
    const mod = routers.find((m) => m.name === name);
    const title = (moduleInfo[name] || [name])[0];
    sections[title] = AR[name] || title;
    mod.routes.sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));
    for (const r of mod.routes) {
      const p = `/v1${r.path}`;
      const key = `${r.method} ${p}`;
      const info = curated[key] || {};
      const f = authFacts(r.handlers);
      const names = [...r.path.matchAll(/:([A-Za-z]+)/g)].map((m) => m[1]);
      const pathRows = f.schemas.params ? flatten(f.schemas.params) : names.map((n) => ({ name: n, type: idLike(n) ? 'string (uuid)' : 'string', required: true, notes: [] }));
      const queryRows = f.schemas.query ? flatten(f.schemas.query) : [];
      const extraQuery = Object.entries(info.query || {}).filter(([k]) => !queryRows.some((q) => q.name === k)).map(([n, notes]) => ({ name: n, type: 'string', required: /required/i.test(notes), notes: notes ? [notes] : [] }));
      const sc = screens.get(`${r.method} ${shape(p)}`);
      if (sc) usedScreens.add(`${r.method} ${shape(p)}`);
      const auth = info.auth || f.auth;
      const entry = {
        s: title,
        m: r.method,
        p,
        t: info.summary || autoSummary(r.method, p),
        a: plain(auth),
        perm: f.permissions.join(' + '),
        ret: plain(info.returns),
        path: rows(pathRows),
        query: rows([...queryRows, ...extraQuery]),
        body: f.schemas.body ? rows(flatten(f.schemas.body)) : [],
        c: clientOf(key, p),
      };
      const notes = [...f.notes, ...(info.notes || [])].map(plain);
      if (!f.schemas.body && info.body) notes.unshift(`Body: ${plain(info.body)}`);
      if (notes.length) entry.notes = notes;
      if (f.idem) entry.h = `Idempotency-Key (${f.idem === 'required' ? 'required' : 'optional'})`;
      else if (/HMAC/i.test(auth)) entry.h = 'X-Signature + X-Timestamp (HMAC-SHA256)';
      if (sc) entry.sc = [...sc].sort(natural);
      if (baseline.size && !baseline.has(key)) entry.n = 1;
      data.push(entry);
    }
  }

  const missing = [...screens.keys()].filter((k) => !usedScreens.has(k));
  return { data, sections, missing };
}

if (require.main === module) {
  const { data, sections, missing } = build();
  const template = fs.readFileSync(path.join(__dirname, 'templates', 'api-map.template.html'), 'utf8');
  const json = (v) => JSON.stringify(v).replace(/</g, '\\u003c');
  const html = template
    .replace('/*__DATA__*/[]', () => json(data))
    .replace('/*__SECTIONS__*/{}', () => json(sections))
    .replace('__TOTAL__', String(data.length))
    .replace('__NEW__', String(data.filter((e) => e.n).length))
    .replace('__DATE__', process.env.DOCS_DATE || new Date().toISOString().slice(0, 10));
  const target = path.join(root, 'docs', 'api-map.html');
  fs.writeFileSync(target, html, 'utf8');
  console.log(`Wrote ${path.relative(process.cwd(), target)} — ${data.length} endpoints (${data.filter((e) => e.n).length} new since v2, ${data.filter((e) => e.sc).length} linked to mobile screens)`);
  if (missing.length) {
    console.warn(`\n! docs/MOBILE_APP.md mentions ${missing.length} endpoint(s) that do not exist in the code:`);
    missing.sort().forEach((k) => console.warn(`    ${k.replace(/:/g, ':x')}`));
    if (process.argv.includes('--strict')) process.exit(1);
  }
  process.exit(0);
}

module.exports = { build, screensByEndpoint, clientOf };
