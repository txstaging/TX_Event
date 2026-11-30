'use strict';

const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const compression = require('compression');
const pinoHttp = require('pino-http');

const config = require('./config');
const logger = require('./shared/logger');
const requestContext = require('./shared/middleware/requestContext');
const { globalLimiter } = require('./shared/middleware/rateLimit');
const { errorHandler, notFoundHandler } = require('./shared/middleware/errorHandler');
const { sequelize } = require('./database');
const buildRoutes = require('./routes');
const uploads = require('./modules/app/uploads.service');

function createApp() {
  const app = express();
  require('./shared/bus').loadListeners();

  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxyHops);

  app.use(requestContext);
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => req.ctx.correlationId,
      customProps: (req) => ({ userId: req.user && req.user.id, eventId: req.ctx.event && req.ctx.event.id }),
      autoLogging: { ignore: (req) => req.url === '/health' },
      quietReqLogger: true,
    }),
  );
  app.use(helmet());
  app.use(
    cors({
      origin(origin, cb) {
        if (!origin || config.corsOrigins.includes(origin) || config.corsOrigins.includes('*')) return cb(null, true);
        return cb(null, false);
      },
      credentials: true,
      allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key', 'X-Request-Id', 'X-Client', 'Accept-Language'],
      exposedHeaders: ['X-Request-Id', 'Idempotent-Replayed'],
    }),
  );
  app.use(compression());

  // Keep the raw body: payment webhooks verify an HMAC over the exact bytes received (TK-005).
  // (POST /v1/uploads is skipped here: it parses its own, larger body after authentication — modules/app/uploads.service.js.)
  app.use(uploads.exceptUploadRoute(express.json({ limit: '1mb', verify: (req, res, buf) => { req.rawBody = buf; } })));
  app.use(express.text({ type: ['text/csv', 'text/plain'], limit: '5mb' }));
  app.use(express.urlencoded({ extended: false, limit: '100kb' }));

  // Liveness / readiness
  app.get('/health', (req, res) => res.json({ status: 'ok', uptime: process.uptime() }));
  app.get('/health/ready', async (req, res) => {
    try {
      await sequelize.authenticate();
      res.json({ status: 'ready', database: 'up' });
    } catch (err) {
      res.status(503).json({ status: 'unavailable', database: 'down' });
    }
  });

  // Uploaded images (avatars, post images) — read-only static files.
  app.use('/uploads', uploads.serve());

  app.use('/v1', globalLimiter, buildRoutes());

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

module.exports = createApp;
