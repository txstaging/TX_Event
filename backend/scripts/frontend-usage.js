'use strict';

/**
 * Which page of the web console (frontend/, Next.js) calls which backend endpoint — read FROM THE FRONTEND CODE.
 *
 *   const { webUsage } = require('./frontend-usage');
 *   webUsage()  →  Map("PATCH /admin/events/:/team/:" → [{ route: '/team', page: 'TeamPage', fn: 'adminApi.setRole' }, …])
 *
 * How it traces (no bundler, plain regex over the source — the frontend keeps one convention, see frontend/src/lib/api.js):
 *   1. every `http(…)` / `httpList(…)` / `request(…)` call → method + path (adminPath('/x') = /admin/events/:eventId/x)
 *   2. the call belongs to a member of the exported `xxxApi = { … }` object, or to a top-level helper that a member uses
 *   3. pages and components that call `xxxApi.member(…)` → the app/ route that renders them (following imports)
 * Keys use the same "shape" as generate-api-html.js: path parameters collapsed to ":".
 */
const fs = require('fs');
const path = require('path');

const FRONT = path.join(__dirname, '..', '..', 'frontend', 'src');
const shape = (p) => p.split('?')[0].replace(/:[A-Za-z]+/g, ':').replace(/\/+$/, '');

// ── tiny scanner helpers ────────────────────────────────────────────────────────────────
/** Index just after the bracket that closes the one at `open` (skips strings, template literals and comments). */
function closeOf(src, open) {
  const pairs = { '(': ')', '{': '}', '[': ']' };
  const stack = [pairs[src[open]]];
  for (let i = open + 1; i < src.length; i++) {
    const c = src[i];
    if (c === '/' && src[i + 1] === '/') { i = src.indexOf('\n', i); if (i < 0) return src.length; continue; }
    if (c === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i) + 1; continue; }
    if (c === '"' || c === "'") { i = skipString(src, i); continue; }
    if (c === '`') { i = skipTemplate(src, i); continue; }
    if (isRegex(src, i)) { i = skipRegex(src, i); continue; }
    if (pairs[c]) stack.push(pairs[c]);
    else if (c === stack[stack.length - 1]) { stack.pop(); if (!stack.length) return i + 1; }
  }
  return src.length;
}
function skipString(src, i) {
  const q = src[i];
  for (i++; i < src.length && src[i] !== q; i++) if (src[i] === '\\') i++;
  return i;
}
/** Is the "/" at i the start of a regex literal (/filename="(…)"/ must not open a string)? Decided by what precedes it. */
function isRegex(src, i) {
  if (src[i] !== '/' || src[i + 1] === '/' || src[i + 1] === '*') return false;
  let j = i - 1;
  while (j >= 0 && /\s/.test(src[j])) j--;
  if (j < 0 || '(,=:[!&|?{};+-*%<>~^'.includes(src[j])) return true;
  return /\b(return|typeof|case|in|of)$/.test(src.slice(Math.max(0, j - 6), j + 1));
}
function skipRegex(src, i) {
  let inClass = false;
  for (i++; i < src.length && src[i] !== '\n'; i++) {
    if (src[i] === '\\') i++;
    else if (src[i] === '[') inClass = true;
    else if (src[i] === ']') inClass = false;
    else if (src[i] === '/' && !inClass) break;
  }
  return i;
}
function skipTemplate(src, i) {
  for (i++; i < src.length && src[i] !== '`'; i++) {
    if (src[i] === '\\') i++;
    else if (src[i] === '$' && src[i + 1] === '{') i = closeOf(src, i + 1) - 1;
  }
  return i;
}

/** Source without comments (strings and template literals kept) — a "don't" in a comment must not open a string. */
function stripComments(src) {
  let out = '';
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === '/' && src[i + 1] === '/') { const e = src.indexOf('\n', i); i = (e < 0 ? src.length : e) - 1; continue; }
    if (c === '/' && src[i + 1] === '*') { const e = src.indexOf('*/', i + 2); i = e < 0 ? src.length : e + 1; continue; }
    if (c === '"' || c === "'" || c === '`') { const e = (c === '`' ? skipTemplate : skipString)(src, i); out += src.slice(i, e + 1); i = e; continue; }
    if (isRegex(src, i)) { const e = skipRegex(src, i); out += src.slice(i, e + 1); i = e; continue; }
    out += c;
  }
  return out;
}

/** Split call arguments at top-level commas. */
function args(inner) {
  const out = [];
  let start = 0;
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (c === '"' || c === "'") i = skipString(inner, i);
    else if (c === '`') i = skipTemplate(inner, i);
    else if (isRegex(inner, i)) i = skipRegex(inner, i);
    else if ('({['.includes(c)) i = closeOf(inner, i) - 1;
    else if (c === ',') { out.push(inner.slice(start, i).trim()); start = i + 1; }
  }
  out.push(inner.slice(start).trim());
  return out.filter(Boolean);
}

/** A string / template literal → the list of paths it can produce (`${a ? 'x' : 'y'}` → both; other `${…}` → ":"). */
function literalPaths(expr, localVars = {}) {
  const m = expr.match(/^(['"`])([\s\S]*)\1$/);
  if (!m) return null;
  if (m[1] !== '`') return [m[2]];
  let variants = [''];
  const s = m[2];
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '$' && s[i + 1] === '{') {
      const end = closeOf(s, i + 1);
      const inner = s.slice(i + 2, end - 1);
      const v = inner.trim();
      // a known local path variable, or the two branches of `cond ? 'a' : 'b'` (never the literals in `cond`)
      const alts = localVars[v] || (v.includes('?') ? [...v.slice(v.indexOf('?')).matchAll(/['"]([\w/-]+)['"]/g)].map((x) => x[1]) : []);
      variants = alts.length ? variants.flatMap((v) => alts.map((a) => v + a)) : variants.map((v) => `${v}:`);
      i = end - 1;
    } else variants = variants.map((v) => v + s[i]);
  }
  return variants;
}

/** First argument of http()/httpList()/request() → candidate paths ('/admin/events/:/team', …). */
function pathsOf(expr, localVars) {
  const lit = literalPaths(expr, localVars);
  if (lit) return lit;
  let m = expr.match(/^adminPath\(([\s\S]*)\)$/);
  if (m) return (m[1].trim() ? literalPaths(m[1].trim(), localVars) || [':'] : ['']).map((t) => `/admin/events/:${t}`);
  m = expr.match(/^path\(\s*[\w.]+\s*,\s*([\s\S]+)\)$/); // features/ai/api.js: path(eventId, 'ai/config')
  if (m) return (literalPaths(m[1].trim(), localVars) || [':']).map((t) => `/admin/events/:/${t}`);
  if (localVars[expr]) return localVars[expr];
  return [];
}

/** Every backend call in a piece of source → ["GET /admin/events/:/team", …] */
function callsIn(src) {
  const localVars = {};
  // a one-parameter local helper called with literals: const step = (name) => http(`…/${name}`); step('submit') …
  for (const m of src.matchAll(/const (\w+) = (?:async\s*)?\(?\s*(\w+)\s*\)?\s*=>/g)) {
    const lits = [...src.matchAll(new RegExp(`(?<![.\\w])${m[1]}\\(\\s*['"]([\\w-]+)['"]`, 'g'))].map((x) => x[1]);
    if (lits.length) localVars[m[2]] = [...new Set(lits)];
  }
  // local base paths: const path = adminPath(); const base = `/admin/events/${eventId}/notifications`;
  for (const m of src.matchAll(/const (\w+) = (adminPath\([^;]*?\)|`\/[^`]*`|'\/[^']*');/g)) {
    const p = pathsOf(m[2], localVars);
    if (p.length) localVars[m[1]] = p;
  }
  const out = new Set();
  for (const m of src.matchAll(/\b(http|httpList|request|fetch)\(/g)) {
    if (/(function|async)\s*$/.test(src.slice(Math.max(0, m.index - 16), m.index))) continue; // the definitions in lib/api.js
    const open = m.index + m[0].length - 1;
    const a = args(src.slice(open + 1, closeOf(src, open) - 1));
    if (!a.length) continue;
    const method = ((a[1] || '').match(/method:\s*['"](\w+)['"]/) || [, 'GET'])[1].toUpperCase();
    let paths = pathsOf(a[0], localVars);
    if (m[1] === 'fetch') paths = paths.filter((p) => p.startsWith('/v1/')).map((p) => p.slice(3)); // raw fetch: full /v1 URL
    for (const p of paths) out.add(`${method} ${shape(p.replace(/\/{2,}/g, '/'))}`);
  }
  return out;
}

// ── 1+2: feature api.js → member → endpoints ───────────────────────────────────────────
/** Top-level declarations of a file: name → source text. */
function topLevel(src) {
  const decl = {};
  const re = /^(?:export\s+)?(?:const|let|function|async function)\s+(\w+)/gm;
  const marks = [...src.matchAll(re)].map((m) => ({ name: m[1], at: m.index }));
  marks.forEach((d, i) => { decl[d.name] = src.slice(d.at, i + 1 < marks.length ? marks[i + 1].at : src.length); });
  return decl;
}

/** Members of `export const xxxApi = { a: …, b(…) {…} }` → name → source text. */
function apiMembers(body) {
  const open = body.indexOf('{');
  const inner = body.slice(open + 1, closeOf(body, open) - 1);
  const members = {};
  for (const part of args(inner)) {
    const m = part.match(/^(?:async\s+)?(\w+)\s*[:(]/);
    if (m) members[m[1]] = part;
  }
  return members;
}

/** Does `text` call the top-level helper `name`? (`name(` not preceded by "." — so state.scans is not scans()) */
const calls = (text, name) => new RegExp(`(?<![.\\w$])${name}\\s*\\(|\\bapi:\\s*${name}\\b|\\.then\\(\\s*${name}\\s*\\)`).test(text);
/** Only the real-backend half of a `source({ mock, api })` member. */
const apiPart = (body) => { const i = body.search(/\bapi:\s*/); return i < 0 ? body : body.slice(i); };

function apiModules() {
  const mods = {}; // "adminApi.setRole" → Set(endpoints)
  const libCalls = {};
  for (const f of ['lib/eventInfo.js']) {
    const file = path.join(FRONT, f);
    if (!fs.existsSync(file)) continue;
    for (const [name, text] of Object.entries(topLevel(stripComments(fs.readFileSync(file, 'utf8'))))) libCalls[name] = callsIn(text);
  }
  const featDir = path.join(FRONT, 'features');
  for (const feat of fs.existsSync(featDir) ? fs.readdirSync(featDir) : []) {
    const file = path.join(featDir, feat, 'api.js');
    if (!fs.existsSync(file)) continue;
    const src = stripComments(fs.readFileSync(file, 'utf8'));
    const decl = topLevel(src);
    const resolved = {};
    const resolve = (name, seen = new Set()) => {
      if (resolved[name]) return resolved[name];
      if (seen.has(name)) return new Set();
      seen.add(name);
      const text = decl[name] || '';
      const set = new Set(callsIn(text));
      for (const helper of Object.keys(decl)) if (helper !== name && calls(text, helper)) resolve(helper, seen).forEach((k) => set.add(k));
      for (const [helper, list] of Object.entries(libCalls)) if (calls(text, helper)) list.forEach((k) => set.add(k));
      return (resolved[name] = set);
    };
    for (const [objName, text] of Object.entries(decl)) {
      if (!/^export const \w+Api\s*=/.test(text)) continue;
      for (const [member, full] of Object.entries(apiMembers(text))) {
        const body = apiPart(full);
        const set = new Set(callsIn(body));
        for (const helper of Object.keys(decl)) {
          if (helper === objName || !calls(body, helper)) continue;
          // a helper that receives its base path, e.g. publishAfter(adminPath('/partners'), id) → `${path}/${id}/publish`
          const bases = [...body.matchAll(new RegExp(`\\b${helper}\\(\\s*(adminPath\\([^)]*\\)|'[^']*'|\`[^\`]*\`)`, 'g'))].flatMap((m) => pathsOf(m[1], {}));
          for (const k of resolve(helper)) {
            const [method, p] = k.split(' ');
            if (p.startsWith(':/') && bases.length) bases.forEach((b) => set.add(`${method} ${shape(b + p.slice(1))}`));
            else set.add(k);
          }
        }
        for (const [helper, list] of Object.entries(libCalls)) if (calls(body, helper)) list.forEach((k) => set.add(k));
        mods[`${objName}.${member}`] = set;
      }
    }
  }
  return mods;
}

// ── 3: which route renders which file ──────────────────────────────────────────────────
const SRC_EXT = ['.jsx', '.js', '/index.js', '/index.jsx'];
function resolveImport(from, spec) {
  let base;
  if (spec.startsWith('@/')) base = path.join(FRONT, spec.slice(2));
  else if (spec.startsWith('.')) base = path.resolve(path.dirname(from), spec);
  else return null;
  for (const ext of ['', ...SRC_EXT]) if (fs.existsSync(base + ext) && fs.statSync(base + ext).isFile()) return base + ext;
  return null;
}
const importsOf = (file, src) => [...src.matchAll(/(?:import|export)\s[^'"]*?from\s+['"]([^'"]+)['"]/g)].map((m) => resolveImport(file, m[1])).filter(Boolean);

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(jsx?|mjs)$/.test(e.name)) out.push(p);
  }
  return out;
}

const routeOf = (pageFile) => {
  const rel = path.relative(path.join(FRONT, 'app'), path.dirname(pageFile)).split(path.sep).filter((s) => s && !/^\(.*\)$/.test(s));
  return `/${rel.map((s) => s.replace(/^\[(\w+)\]$/, ':$1')).join('/')}`;
};

/**
 * Map("METHOD /shape" → [{ route, page, fn }]) for the web console.
 * Also returns `shell` calls made on every console page (session sign-out) under route "*".
 */
function webUsage() {
  const usage = new Map();
  if (!fs.existsSync(FRONT)) return usage;
  const members = apiModules();
  const files = walk(FRONT);
  const srcOf = new Map(files.map((f) => [f, stripComments(fs.readFileSync(f, 'utf8'))]));
  // Components that load by name: AsyncView.jsx does `aiApi[load](…)`, so <AsyncView load="copilot"> = aiApi.copilot.
  const byName = [];
  for (const [f, src] of srcOf) {
    for (const m of src.matchAll(/\b(\w+Api)\[(\w+)\]\s*\(/g)) byName.push({ tag: path.basename(f).replace(/\.jsx?$/, ''), api: m[1], prop: m[2] });
  }
  const add = (key, entry) => {
    if (!usage.has(key)) usage.set(key, []);
    const list = usage.get(key);
    if (!list.some((e) => e.route === entry.route && e.fn === entry.fn)) list.push(entry);
  };

  for (const pageFile of files.filter((f) => /[\\/]page\.jsx?$/.test(f) && f.includes(`${path.sep}app${path.sep}`))) {
    const route = routeOf(pageFile);
    const seen = new Set();
    const queue = [pageFile];
    let page = null;
    while (queue.length) {
      const f = queue.shift();
      if (seen.has(f)) continue;
      seen.add(f);
      const src = srcOf.get(f) || '';
      if (!page && f !== pageFile && /Page\.jsx$/.test(f)) page = path.basename(f, '.jsx');
      if (/[\\/]api\.js$/.test(f) || f.endsWith(`${path.sep}lib${path.sep}api.js`)) continue; // data layer, already traced
      const used = [...src.matchAll(/\b(\w+Api)\.(\w+)\b/g)].map((m) => `${m[1]}.${m[2]}`);
      for (const { tag, api, prop } of byName) {
        for (const m of src.matchAll(new RegExp(`<${tag}\\b[^>]*?\\b${prop}=\\{?["'\`](\\w+)["'\`]`, 'g'))) used.push(`${api}.${m[1]}`);
      }
      for (const fn of used) for (const key of members[fn] || []) add(key, { route, page, fn });
      importsOf(f, src).forEach((i) => queue.push(i));
    }
  }

  // The session (app/session.jsx) runs on every page: sign-out, and the workspace list.
  // …and the data layer itself: lib/api.js refreshes the access token on any 401.
  for (const rel of [['app', 'session.jsx'], ['lib', 'api.js']]) {
    const file = path.join(FRONT, ...rel);
    if (srcOf.has(file)) for (const key of callsIn(srcOf.get(file))) add(key, { route: '*', page: 'session', fn: rel.join('/') });
  }
  for (const list of usage.values()) list.sort((a, b) => a.route.localeCompare(b.route));
  return usage;
}

module.exports = { webUsage, callsIn, FRONT };

if (require.main === module) {
  const u = webUsage();
  for (const [k, v] of [...u.entries()].sort()) console.log(k.padEnd(60), v.map((e) => `${e.route} (${e.fn})`).join(', '));
  console.log(`\n${u.size} endpoint shapes used by the web console`);
}
