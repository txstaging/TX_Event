'use strict';

/**
 * Payment gateway callbacks (TK-005). The webhook has NO user authentication: it is authenticated by the HMAC
 * signature over the raw body. The dev simulator exists only for the mock provider outside production.
 */
const express = require('express');
const config = require('../../config');
const { asyncHandler, ok } = require('../../shared/http');
const validate = require('../../shared/middleware/validate');
const { authenticate } = require('../../shared/middleware/auth');
const { isUuid } = require('../../shared/middleware/guard');
const { notFound } = require('../../shared/errors');
const v = require('./commerce.validation');
const payments = require('./payment.service');

const router = express.Router();

router.post('/webhooks/payments/:provider', asyncHandler(async (req, res) => {
  const result = await payments.handleWebhook({ providerName: req.params.provider, rawBody: req.rawBody, headers: req.headers, correlationId: req.ctx.correlationId });
  ok(res, result);
}));

if (!config.isProd && config.payments.provider === 'mock') {
  router.post('/dev/payments/:orderId/simulate', authenticate, validate({ body: v.simulate }), asyncHandler(async (req, res) => {
    if (!isUuid(req.params.orderId)) throw notFound('Order');
    ok(res, await payments.simulate(req, req.params.orderId, req.body));
  }));
}

module.exports = router;
