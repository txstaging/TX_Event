'use strict';

/**
 * Route auto-loader. Every `src/modules/<module>/routes.js` must export an Express Router whose paths are
 * relative to `/v1` (e.g. `router.get('/admin/events/:eventId/sessions', ...)`).
 * To add an API area: create a module folder with a routes.js — nothing to register here.
 */
const fs = require('fs');
const path = require('path');
const express = require('express');

const modulesDir = path.join(__dirname, 'modules');

function moduleRouters() {
  return fs
    .readdirSync(modulesDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(modulesDir, d.name, 'routes.js')))
    .map((d) => ({ name: d.name, router: require(path.join(modulesDir, d.name, 'routes.js')) }));
}

function buildRoutes() {
  const router = express.Router();
  router.get('/', (req, res) => res.json({ name: 'TX EVENTS API', version: 'v1' }));
  for (const { router: moduleRouter } of moduleRouters()) router.use(moduleRouter);
  return router;
}

module.exports = buildRoutes;
module.exports.moduleRouters = moduleRouters;
