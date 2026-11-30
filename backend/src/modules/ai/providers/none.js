'use strict';

/**
 * Deterministic mode (AI_PROVIDER=none): NO external calls. Callers detect `provider.deterministic`
 * and compose extractive answers themselves, so `complete` must never be reached.
 */
module.exports = {
  name: 'none',
  deterministic: true,
  async complete() {
    throw new Error('Deterministic provider has no completion capability');
  },
};
