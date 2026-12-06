'use strict';

/**
 * ONE command that brings every generated document up to date with the code:
 *
 *   npm run docs
 *
 *   1. docs/API_ROUTES.md                         plain route list
 *   2. docs/API_REFERENCE.md                      per-endpoint reference (auth, permissions, fields)
 *   3. docs/postman/*.json                        Postman collection + local environment
 *   4. docs/api-map.html                          browsable HTML map (open it in a browser)
 *   5. endpoint counts quoted in docs/postman/README.md, README.md, docs/API.md
 *
 * Run it after ANY change to routes or validation schemas (it needs no database). `npm test` contains a
 * freshness check (tests/99-docs-fresh.test.js) that fails when you forget.
 * Hand-written pages are NOT touched: docs/MOBILE_APP.md (screen → endpoint map), docs/API.md (flows),
 * scripts/api-docs.descriptions.js (per-endpoint explanations), scripts/api-why/*.js (Arabic "why" + per-module flow in
 * api-map.html; a new endpoint without an entry is listed when this runs). "Called from page" in api-map.html is traced
 * from ../frontend/src by scripts/frontend-usage.js.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
const env = { ...process.env, ENABLE_SCHEDULER: 'false', LOG_LEVEL: 'silent' };

function node(script, args = []) {
  const res = spawnSync(process.execPath, [path.join(__dirname, script), ...args], { cwd: root, env, encoding: 'utf8' });
  if (res.status !== 0) {
    process.stderr.write(res.stdout || '');
    process.stderr.write(res.stderr || '');
    console.error(`\n✗ ${script} failed — nothing after this step was updated.`);
    process.exit(res.status || 1);
  }
  return res;
}

// 1. route list
const routes = node('list-routes.js', ['--md']).stdout.trim();
const total = Number((routes.match(/_(\d+) routes\._\s*$/) || [])[1]);
if (!total) {
  console.error('Could not read the route count from scripts/list-routes.js output.');
  process.exit(1);
}
const header = '# API route reference (generated)\n\n> Generated from the code by `npm run docs` — do not edit by hand; re-generate after adding routes.\n> Paths are relative to the API host. Behaviour, permissions and flows are described in [API.md](API.md);\n> which mobile screen uses which endpoint is in [MOBILE_APP.md](MOBILE_APP.md).\n\n';
fs.writeFileSync(path.join(root, 'docs', 'API_ROUTES.md'), `${header}${routes.replace(/^\n+/, '')}\n`, 'utf8');
console.log(`Wrote docs/API_ROUTES.md — ${total} routes`);

// 2–4. reference, Postman, HTML
for (const [script, args] of [['generate-api-docs.js', []], ['generate-postman.js', []], ['generate-api-html.js', process.argv.slice(2)]]) {
  const res = node(script, args);
  process.stdout.write(res.stdout);
  process.stderr.write(res.stderr);
}

// 5. counts quoted in hand-written pages
const counted = [
  ['docs/postman/README.md', [[/\*\*\d+ requests\*\*/g, `**${total} requests**`], [/all \d+ requests execute/g, `all ${total} requests execute`]]],
  ['README.md', [[/\b\d+ (endpoints|routes)\b/g, (m, w) => `${total} ${w}`], [/\(\d+ requests\)/g, `(${total} requests)`]]],
  ['docs/API.md', [[/\b\d+ (endpoints|routes)\b/g, (m, w) => `${total} ${w}`]]],
];
for (const [file, rules] of counted) {
  const full = path.join(root, file);
  if (!fs.existsSync(full)) continue;
  const before = fs.readFileSync(full, 'utf8');
  const after = rules.reduce((text, [re, to]) => text.replace(re, to), before);
  if (after !== before) {
    fs.writeFileSync(full, after, 'utf8');
    console.log(`Updated the endpoint count in ${file}`);
  }
}

console.log(`\n✓ Docs are up to date with the code (${total} endpoints). Open docs/api-map.html in a browser.`);
