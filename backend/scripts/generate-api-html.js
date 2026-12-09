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
 *   w   the web-console pages that call it, e.g. [{ r: '/orders/:orderId', pg: 'OrderDetailPage', f: 'commerceApi.order' }]
 *       — traced from frontend/src by scripts/frontend-usage.js; `w: []` on a web endpoint = not wired in the console yet
 *   g   page-less web endpoints: the GENERATED proposal screens that show it, [[screenId, pin]] (images in docs/screens/generated)
 *   y   WHY it exists / when it is called, in Arabic                      (hand-written: scripts/api-why/<module>.js)
 * plus, per section, what that part of the system does and its flow      (same files, `section`)
 *
 * The page itself is scripts/templates/api-map.template.html — edit the look there, never in docs/api-map.html.
 */
const fs = require('fs');
const path = require('path');
const docs = require('./generate-api-docs');
const { webUsage, FRONT } = require('./frontend-usage');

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

/** Screen id → its name in docs/MOBILE_APP.md ("M-07" → "Event details", "M-02c" → "Code"). */
function screenNames() {
  const file = path.join(root, 'docs', 'MOBILE_APP.md');
  const names = {};
  if (!fs.existsSync(file)) return names;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.startsWith('|')) continue;
    for (const piece of (line.split('|')[1] || '').split(',')) {
      const name = piece.replace(/\b(M-\d+[a-z]?(?:\/[a-z])*|SP-\d|OBW-\d)\b/g, '').replace(/^[\s,·—-]+|[\s,·—-]+$/g, '').trim();
      if (name) screenIds(piece).forEach((id) => { names[id] ||= name; });
    }
  }
  return names;
}

// ── screenshots ─────────────────────────────────────────────────────────────────────────
/**
 * Console page → its screenshot in docs/screens (taken per demo user; _<user>.json says where each capture landed).
 * The owner (sara) can open every event page; the platform admin (karim) the /platform pages; anon the sign-in pages.
 * A capture counts only when the user really landed on that page (not redirected for lack of permission).
 * Returns { '/orders/:orderId': { img: 'screens/orders-orderId--sara.webp', w, h, who } }.
 */
const SHOT_USERS = ['sara', 'karim', 'anon', 'omar', 'lina', 'nadia', 'gate'];
function webScreens() {
  const dir = path.join(root, 'docs', 'screens');
  const out = {};
  for (const who of SHOT_USERS) {
    const file = path.join(dir, `_${who}.json`);
    if (!fs.existsSync(file)) continue;
    for (const [page, shot] of Object.entries(JSON.parse(fs.readFileSync(file, 'utf8')))) {
      if (!page.startsWith('/') || !shot.img || !fs.existsSync(path.join(dir, shot.img))) continue;
      const route = page.replace(/\[(\w+)\]/g, ':$1');
      const landedOk = new RegExp(`^${page.replace(/\[\w+\]/g, '[^/]+')}/?$`).test(shot.landed || page);
      // pins: frontend function → the blue number drawn on the screenshot over the element that calls it
      if (!out[route] && landedOk) out[route] = { img: `screens/${shot.img}`, w: shot.w, h: shot.h, who, ...(shot.pins ? { pins: shot.pins } : {}) };
    }
  }
  return out;
}

/** Mobile screen id → its exported Figma frame: docs/screens/mobile/<id>.webp|png (e.g. M-09c.png). */
function mobileScreens() {
  const dir = path.join(root, 'docs', 'screens', 'mobile');
  const out = {};
  if (!fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir).sort()) {
    const m = f.match(/^((?:M|SP|OBW)-\d+[a-z]?)\.(webp|png|jpe?g)$/i);
    if (m) out[m[1]] ||= `screens/mobile/${f}`;
  }
  return out;
}

/**
 * Generated (mock) console screens for endpoints no page calls yet — docs/screens/generated/_index.json, written by
 * outside the project (they are proposals only, not code). Returns { shots: id → { t, r, x, img, w, h }, byKey: 'METHOD /v1/path' → [[id, pin]] }.
 */
function generatedScreens() {
  const file = path.join(root, 'docs', 'screens', 'generated', '_index.json');
  const shots = {};
  const byKey = new Map();
  if (!fs.existsSync(file)) return { shots, byKey };
  for (const s of JSON.parse(fs.readFileSync(file, 'utf8')).screens || []) {
    if (!fs.existsSync(path.join(root, 'docs', s.img))) continue;
    shots[s.id] = { t: s.title, r: s.route, x: s.extends || '', img: s.img, w: s.w, h: s.h };
    for (const e of s.endpoints) byKey.set(e.key, [...(byKey.get(e.key) || []), [s.id, e.pin]]);
  }
  return { shots, byKey };
}

// ── why: hand-written Arabic explanations (scripts/api-why/<module>.js) ───────────────────
/**
 * Each file exports { section: { about, who, flow[] }, routes: { 'METHOD /v1/path': 'why …' } }.
 * Endpoints without an entry are listed by `npm run docs` so they do not stay unexplained.
 */
function whyTexts() {
  const dir = path.join(__dirname, 'api-why');
  const out = { sections: {}, routes: {} };
  if (!fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js')).sort()) {
    const mod = require(path.join(dir, f));
    const name = path.basename(f, '.js');
    if (mod.section) out.sections[name] = mod.section;
    Object.assign(out.routes, mod.routes || {});
  }
  return out;
}

/** Frontend key ("GET /admin/events/:/x") → backend shape. Unknown trailing segments ("/refunds/:/:" — the action
 *  is a variable) match the literal segments of real routes, so approve/reject are both credited. */
function webIndex(backendShapes) {
  const index = new Map();
  const unknown = [];
  for (const [key, uses] of webUsage()) {
    const [method, p] = key.split(' ');
    const want = shape(`/v1${p}`).split('/');
    const direct = `${method} ${want.join('/')}`;
    const targets = backendShapes.has(direct) ? [direct] : [...backendShapes].filter((b) => {
      const [bm, bp] = b.split(' ');
      const have = bp.split('/');
      return bm === method && have.length === want.length && want.every((x, i) => x === have[i] || (x === ':' && have[i] !== ':'));
    });
    if (!targets.length) unknown.push(key);
    for (const t of targets) index.set(t, [...(index.get(t) || []), ...uses]);
  }
  return { index, unknown };
}

// ── build ───────────────────────────────────────────────────────────────────────────────
const plain = (s) => String(s || '').replace(/\\\|/g, '|').replace(/`/g, '').replace(/\*\*/g, '');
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
  const why = whyTexts();
  const sectionInfo = {};
  const unexplained = [];
  const frontendFound = fs.existsSync(FRONT);
  const { index: web, unknown: unknownWeb } = frontendFound
    ? webIndex(new Set(routers.flatMap((m) => m.routes.map((r) => `${r.method} ${shape(`/v1${r.path}`)}`))))
    : { index: new Map(), unknown: [] };
  const gen = generatedScreens();
  const staleGenerated = new Set();
  const order = [...Object.keys(AR).filter((n) => routers.some((m) => m.name === n)), ...routers.map((m) => m.name).filter((n) => !AR[n])];

  for (const name of order) {
    const mod = routers.find((m) => m.name === name);
    const title = (moduleInfo[name] || [name])[0];
    sections[title] = AR[name] || title;
    if (why.sections[name]) sectionInfo[title] = why.sections[name];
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
      const uses = web.get(`${r.method} ${shape(p)}`);
      if (uses) entry.w = uses.map((u) => ({ r: u.route, pg: u.page || '', f: u.fn }));
      else if (frontendFound && (entry.c === 'web' || entry.c === 'both')) entry.w = [];
      const g = gen.byKey.get(key);
      if (g && entry.w && !entry.w.length) entry.g = g; // a proposal only while no real page calls it
      else if (g) g.forEach(([id]) => staleGenerated.add(id));
      if (why.routes[key]) entry.y = why.routes[key];
      else unexplained.push(key);
      if (baseline.size && !baseline.has(key)) entry.n = 1;
      data.push(entry);
    }
  }

  const missing = [...screens.keys()].filter((k) => !usedScreens.has(k));
  return { data, sections, sectionInfo, screenNames: screenNames(), webShots: webScreens(), mobileShots: mobileScreens(), genShots: gen.shots, staleGenerated: [...staleGenerated], missing, unknownWeb, unexplained, frontendFound };
}

if (require.main === module) {
  const { data, sections, sectionInfo, screenNames: names, webShots, mobileShots, genShots, staleGenerated, missing, unknownWeb, unexplained, frontendFound } = build();
  const template = fs.readFileSync(path.join(__dirname, 'templates', 'api-map.template.html'), 'utf8');
  const json = (v) => JSON.stringify(v).replace(/</g, '\\u003c');
  const html = template
    .replace('/*__DATA__*/[]', () => json(data))
    .replace('/*__SECTIONS__*/{}', () => json(sections))
    .replace('/*__SECTION_INFO__*/{}', () => json(sectionInfo))
    .replace('/*__SCREEN_NAMES__*/{}', () => json(names))
    .replace('/*__WEB_SHOTS__*/{}', () => json(webShots))
    .replace('/*__MOBILE_SHOTS__*/{}', () => json(mobileShots))
    .replace('/*__GEN_SHOTS__*/{}', () => json(genShots))
    .replace('__TOTAL__', String(data.length))
    .replace('__NEW__', String(data.filter((e) => e.n).length))
    .replace('__DATE__', process.env.DOCS_DATE || new Date().toISOString().slice(0, 10));
  const target = path.join(root, 'docs', 'api-map.html');
  fs.writeFileSync(target, html, 'utf8');
  console.log(`Wrote ${path.relative(process.cwd(), target)} — ${data.length} endpoints (${data.filter((e) => e.n).length} new since v2, ${data.filter((e) => e.sc).length} linked to mobile screens)`);
  const webEps = data.filter((e) => e.w);
  const pages = new Set(data.flatMap((e) => (e.w || []).map((u) => u.r)).filter((r) => r !== '*'));
  const noShot = [...pages].filter((r) => !webShots[r]);
  const screensUsed = new Set(data.flatMap((e) => e.sc || []));
  console.log(`  screenshots: ${pages.size - noShot.length} of ${pages.size} console pages${noShot.length ? ` (missing: ${noShot.join(', ')})` : ''}; ${[...screensUsed].filter((id) => mobileShots[id]).length} of ${screensUsed.size} mobile screens (docs/screens/mobile)`);
  console.log(`  web console: ${webEps.filter((e) => e.w.length).length} of ${webEps.length} web endpoints are called by a page (frontend/src)`);
  const pageless = webEps.filter((e) => !e.w.length);
  console.log(`  generated screens: ${Object.keys(genShots).length} proposals cover ${pageless.filter((e) => e.g).length} of ${pageless.length} page-less endpoints (docs/screens/generated)`);
  if (staleGenerated.length) console.warn(`! A real page now calls endpoints of generated screen(s) ${staleGenerated.join(', ')} — remove them from docs/screens/generated.`);
  if (!frontendFound) console.warn('! ../frontend/src not found — "used on page" is left out of the map. Run npm run docs from the full repository.');
  if (unknownWeb.length) {
    console.warn(`
! The web console calls ${unknownWeb.length} endpoint(s) that do not exist in the backend:`);
    unknownWeb.sort().forEach((k) => console.warn(`    ${k}`));
  }
  if (unexplained.length) {
    console.warn(`
! ${unexplained.length} endpoint(s) have no Arabic "why" yet — add them to scripts/api-why/<module>.js:`);
    unexplained.slice(0, 20).forEach((k) => console.warn(`    ${k}`));
    if (unexplained.length > 20) console.warn(`    … and ${unexplained.length - 20} more`);
  }
  if (missing.length) {
    console.warn(`\n! docs/MOBILE_APP.md mentions ${missing.length} endpoint(s) that do not exist in the code:`);
    missing.sort().forEach((k) => console.warn(`    ${k.replace(/:/g, ':x')}`));
    if (process.argv.includes('--strict')) process.exit(1);
  }
  process.exit(0);
}

module.exports = { build, screensByEndpoint, screenNames, clientOf };
