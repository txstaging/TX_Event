'use strict';

/**
 * DEVELOPMENT ONLY — drops every table, re-runs all migrations, optionally seeds demo data.
 *   npm run db:reset            (migrate only)
 *   npm run db:reset -- --seed  (migrate + demo data)
 */
const { execSync } = require('child_process');
const config = require('../src/config');
const { sequelize } = require('../src/database');

async function main() {
  if (config.isProd) throw new Error('Refusing to reset a production database.');
  const target = config.db.url || `${config.db.host}:${config.db.port}/${config.db.name}`;
  console.log(`Resetting database ${target.replace(/:\/\/[^@]*@/, '://***@')} …`);
  await sequelize.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await sequelize.close();
  execSync('npx sequelize-cli db:migrate', { stdio: 'inherit' });
  if (process.argv.includes('--seed')) execSync('node src/database/seed.js', { stdio: 'inherit' });
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
