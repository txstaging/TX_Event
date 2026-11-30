'use strict';

/**
 * Provider registry. `AI_PROVIDER=none` (default) = deterministic, no network. To add a provider drop a file
 * here exporting `{ name, deterministic, complete({system, messages, timeoutMs, maxTokens}) }`.
 */
const config = require('../../../config');

const registry = {
  none: require('./none'),
  'openai-compatible': require('./openaiCompatible'),
};

let override = null;

function getProvider() {
  if (override) return override;
  return registry[config.ai.provider] || registry.none;
}

/** Test hook: force a provider (e.g. a stub that times out). Pass null to restore. */
function setProviderForTests(provider) {
  override = provider;
}

module.exports = { getProvider, setProviderForTests };
