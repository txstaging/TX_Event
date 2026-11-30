'use strict';

const config = require('./config');
const logger = require('./shared/logger');
const { sequelize } = require('./database');
const createApp = require('./app');
const scheduler = require('./shared/scheduler');

async function main() {
  await sequelize.authenticate();
  logger.info('database connection established');

  const app = createApp();
  const server = app.listen(config.port, () => {
    logger.info(`TX EVENTS API listening on :${config.port} (${config.env})`);
  });

  scheduler.start();

  let closing = false;
  const shutdown = async (signal) => {
    if (closing) return;
    closing = true;
    logger.info({ signal }, 'shutting down');
    scheduler.stop();
    server.close(async () => {
      await sequelize.close().catch(() => {});
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

process.on('unhandledRejection', (err) => logger.error({ err }, 'unhandled promise rejection'));

main().catch((err) => {
  logger.fatal({ err }, 'failed to start');
  process.exit(1);
});
