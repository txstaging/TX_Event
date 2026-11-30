'use strict';

/**
 * Prints every registered HTTP route, grouped by module — the quickest way to see the API surface.
 *   npm run routes              all routes
 *   npm run routes -- admin     only routes containing "admin"
 *   npm run routes -- --md      Markdown table (used to refresh docs/API_ROUTES.md)
 */
const { moduleRouters } = require('../src/routes');

const args = process.argv.slice(2);
const markdown = args.includes('--md');
const filter = args.find((a) => !a.startsWith('--'));

/** Recursively collect `{ method, path }` from a router, following nested `router.use(subRouter)` mounts. */
function collect(router, prefix = '') {
  const out = [];
  for (const layer of router.stack) {
    if (layer.route) {
      for (const method of Object.keys(layer.route.methods)) out.push({ method: method.toUpperCase(), path: prefix + layer.route.path });
    } else if (layer.handle && layer.handle.stack) {
      // express keeps the mount path only as a regexp; support the plain `use('/x', router)` and `use(router)` forms
      const m = layer.regexp && layer.regexp.source.match(/^\^((?:\\\/[^\\?()|[\]]+)+)\\\/\?\(\?=\\\/\|\$\)$/);
      const mount = m ? m[1].replace(/\\\//g, '/') : '';
      out.push(...collect(layer.handle, prefix + mount));
    }
  }
  return out;
}

let total = 0;
const lines = [];
for (const { name, router } of moduleRouters()) {
  const rows = collect(router).filter((r) => !filter || r.path.includes(filter));
  if (!rows.length) continue;
  rows.sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));
  total += rows.length;
  if (markdown) {
    lines.push(`\n### ${name} (${rows.length})\n`, '| Method | Path |', '|---|---|', ...rows.map((r) => `| \`${r.method}\` | \`/v1${r.path}\` |`));
  } else {
    lines.push(`\n# ${name} (${rows.length})`, ...rows.map((r) => `  ${r.method.padEnd(7)} /v1${r.path}`));
  }
}
console.log(lines.join('\n'));
console.log(markdown ? `\n_${total} routes._` : `\n${total} routes`);
process.exit(0);
