'use strict';

/**
 * Minimal in-process job runner. Each module may export `src/modules/<module>/jobs.js`:
 *
 *   module.exports = [{ name: 'news.publish-due', run: async () => { ... } }];
 *
 * Jobs run every SCHEDULER_INTERVAL_SECONDS, never overlap with themselves, and must be idempotent
 * (use `FOR UPDATE SKIP LOCKED` or status transitions so running several API instances is safe).
 * For heavier workloads, move jobs to a real queue (BullMQ/pg-boss) and keep the same `run` functions.
 */
const fs = require('fs');
const path = require('path');
const config = require('../config');
const logger = require('./logger');

const modulesDir = path.join(__dirname, '..', 'modules');
let timer = null;
const running = new Set();

function loadJobs() {
  return fs
    .readdirSync(modulesDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(modulesDir, d.name, 'jobs.js')))
    .flatMap((d) => require(path.join(modulesDir, d.name, 'jobs.js')));
}

async function tick(jobs) {
  for (const job of jobs) {
    if (running.has(job.name)) continue;
    running.add(job.name);
    Promise.resolve()
      .then(() => job.run())
      .catch((err) => logger.error({ err, job: job.name }, 'scheduled job failed'))
      .finally(() => running.delete(job.name));
  }
}

function start() {
  if (!config.scheduler.enabled || timer) return;
  const jobs = loadJobs();
  logger.info({ jobs: jobs.map((j) => j.name) }, 'scheduler started');
  timer = setInterval(() => tick(jobs), config.scheduler.intervalSeconds * 1000);
  timer.unref();
}

function stop() {
  if (timer) clearInterval(timer);
  timer = null;
}

module.exports = { start, stop, loadJobs, tick };
