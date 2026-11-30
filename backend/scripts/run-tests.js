'use strict';

/**
 * Runs the integration tests against a throw-away database, so nobody has to export DATABASE_URL by hand.
 *
 *   npm run test:db                         all tests, database `tx_events_test`
 *   npm run test:db -- tests/10-commerce.test.js
 *   TEST_DB=tx_events_test_mine npm run test:db -- tests/55-community.test.js
 *
 * Takes the server/credentials from DATABASE_URL in `.env`, swaps the database name for TEST_DB
 * (must contain "test" — it is truncated), creates it when missing, applies pending migrations, runs `node --test`.
 */
require('dotenv').config({ quiet: true });
const { spawnSync } = require('child_process');
const { Client } = require('pg');

const name = process.env.TEST_DB || 'tx_events_test';
if (!/^[a-z0-9_]+$/.test(name) || !name.includes('test')) {
  console.error(`TEST_DB must be lower-case letters/digits/_ and contain "test" (got "${name}")`);
  process.exit(2);
}
if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not set in .env');
  process.exit(2);
}

const admin = new URL(process.env.DATABASE_URL);
const target = new URL(process.env.DATABASE_URL);
target.pathname = `/${name}`;

(async () => {
  const client = new Client({ connectionString: admin.toString() });
  await client.connect();
  const exists = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
  if (!exists.rowCount) await client.query(`CREATE DATABASE "${name}" ENCODING 'UTF8' TEMPLATE template0`);
  await client.end();

  const env = { ...process.env, DATABASE_URL: target.toString() };
  const run = (cmd, args) => spawnSync(cmd, args, { env, stdio: 'inherit', shell: process.platform === 'win32' });

  const migrate = run('npx', ['sequelize-cli', 'db:migrate']);
  if (migrate.status !== 0) process.exit(migrate.status || 1);

  const files = process.argv.slice(2);
  const test = run('node', ['--test', '--test-concurrency=1', ...(files.length ? files : ['tests/'])]);
  process.exit(test.status === null ? 1 : test.status);
})().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
