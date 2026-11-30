'use strict';

/**
 * Guards the generated documentation: if a route was added, removed or renamed and `npm run docs` was not run,
 * this test fails and says so. It reads the route list from the code and compares it with the generated files.
 * (No database access — only the route tables are inspected.)
 */
process.env.NODE_ENV = 'test';
process.env.ENABLE_SCHEDULER = 'false';
process.env.LOG_LEVEL = 'silent';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const docs = path.join(__dirname, '..', 'docs');
const { collect, moduleRouters } = require('../scripts/generate-api-docs');

const inCode = () => moduleRouters().flatMap(({ router }) => collect(router).map((r) => `${r.method} /v1${r.path}`)).sort();
const hint = 'Run `npm run docs` and commit the result.';

test('docs: API_ROUTES.md lists exactly the routes in the code', () => {
  const text = fs.readFileSync(path.join(docs, 'API_ROUTES.md'), 'utf8');
  const documented = [...text.matchAll(/^\| `([A-Z]+)` \| `([^`]+)` \|$/gm)].map((m) => `${m[1]} ${m[2]}`).sort();
  const code = inCode();
  const missing = code.filter((r) => !documented.includes(r));
  const stale = documented.filter((r) => !code.includes(r));
  assert.deepEqual({ missing, stale }, { missing: [], stale: [] }, `Generated docs are out of date. ${hint}`);
});

test('docs: API_REFERENCE.md, the Postman collection and api-map.html cover every route', () => {
  const code = inCode();
  const reference = fs.readFileSync(path.join(docs, 'API_REFERENCE.md'), 'utf8');
  const html = fs.readFileSync(path.join(docs, 'api-map.html'), 'utf8');
  const postman = JSON.parse(fs.readFileSync(path.join(docs, 'postman', 'TX-EVENTS.postman_collection.json'), 'utf8'));
  const count = (items) => items.reduce((n, it) => n + (it.item ? count(it.item) : 1), 0);

  const notInReference = code.filter((r) => !reference.includes(`#### \`${r}\``));
  assert.deepEqual(notInReference, [], `API_REFERENCE.md is out of date. ${hint}`);

  const mapped = JSON.parse(html.split('\n').find((l) => l.startsWith('DATA = ')).slice(7).replace(/;\s*$/, '')).map((e) => `${e.m} ${e.p}`).sort();
  assert.deepEqual(mapped, code, `api-map.html is out of date. ${hint}`);

  assert.equal(count(postman.item), code.length, `The Postman collection is out of date. ${hint}`);
});

test('docs: every endpoint named in MOBILE_APP.md exists', () => {
  const { missing } = require('../scripts/generate-api-html').build();
  assert.deepEqual(missing, [], 'docs/MOBILE_APP.md names endpoints that are not in the code — fix the page or the route.');
});
