'use strict';

/** Provider registry. Add a gateway by dropping `<name>.js` here implementing { createCheckout, verifyWebhook, refund }. */
const config = require('../../../../config');
const mock = require('./mock');

const providers = { mock };

const getProvider = (name) => providers[name] || null;
const activeProvider = () => providers[config.payments.provider] || mock;

module.exports = { getProvider, activeProvider };
