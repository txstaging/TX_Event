'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync(require.resolve('../src/config'), 'utf8');
const strongSecret = 'a'.repeat(96);

// Evaluate the real config against an isolated environment, without loading a developer's .env.
function loadConfig(overrides = {}) {
  const context = {
    module: { exports: {} },
    process: { env: { NODE_ENV: 'production', JWT_ACCESS_SECRET: strongSecret, SCAN_BUNDLE_SECRET: strongSecret, ...overrides } },
    require(name) {
      return name === 'dotenv' ? { config() {} } : require(name);
    },
  };
  vm.runInNewContext(source, context, { filename: 'src/config/index.js' });
  return context.module.exports;
}

test('production mock payments boot without a configured webhook secret', () => {
  const config = loadConfig({ PAYMENT_PROVIDER: 'mock', PAYMENT_WEBHOOK_SECRET: '' });
  assert.equal(config.payments.provider, 'mock');
  assert.match(config.payments.webhookSecret, /^[a-f0-9]{96}$/);
});

test('default mock provider also generates a webhook key when the variable is absent', () => {
  const config = loadConfig();
  assert.equal(config.payments.provider, 'mock');
  assert.match(config.payments.webhookSecret, /^[a-f0-9]{96}$/);
});

test('automatic mock webhook keys differ between application starts', () => {
  assert.notEqual(loadConfig().payments.webhookSecret, loadConfig().payments.webhookSecret);
});

test('explicit strong webhook secrets remain stable in mock mode', () => {
  assert.equal(loadConfig({ PAYMENT_WEBHOOK_SECRET: strongSecret }).payments.webhookSecret, strongSecret);
});

test('real payment providers still require an explicitly configured strong webhook secret', () => {
  for (const secret of ['', 'short', 'change-me'.repeat(12)]) {
    assert.throws(() => loadConfig({ PAYMENT_PROVIDER: 'real-gateway', PAYMENT_WEBHOOK_SECRET: secret }), /PAYMENT_WEBHOOK_SECRET/);
  }
  assert.equal(loadConfig({ PAYMENT_PROVIDER: 'real-gateway', PAYMENT_WEBHOOK_SECRET: strongSecret }).payments.webhookSecret, strongSecret);
});

test('mock mode still rejects weak explicit webhook secrets and weak authentication/scanner secrets', () => {
  assert.throws(() => loadConfig({ PAYMENT_WEBHOOK_SECRET: 'weak' }), /PAYMENT_WEBHOOK_SECRET/);
  assert.throws(() => loadConfig({ JWT_ACCESS_SECRET: '' }), /JWT_ACCESS_SECRET/);
  assert.throws(() => loadConfig({ SCAN_BUNDLE_SECRET: '' }), /SCAN_BUNDLE_SECRET/);
});

test('development retains the webhook key used by the local Postman environment', () => {
  assert.equal(loadConfig({ NODE_ENV: 'development' }).payments.webhookSecret, 'dev-webhook-secret');
});
