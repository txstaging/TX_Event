'use strict';

/**
 * OpenAI-compatible chat-completions client using the global fetch (no SDK dependency).
 * The API key never leaves the server; the request is aborted on timeout (AIC-012).
 */
const config = require('../../../config');

async function complete({ system, messages = [], timeoutMs = config.ai.timeoutMs, maxTokens = 600 }) {
  const { baseUrl, apiKey, model } = config.ai;
  if (!baseUrl || !model) throw new Error('AI provider is not configured (AI_BASE_URL / AI_MODEL)');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
      body: JSON.stringify({
        model,
        max_tokens: maxTokens,
        temperature: 0,
        messages: [...(system ? [{ role: 'system', content: system }] : []), ...messages],
      }),
    });
    if (!res.ok) throw new Error(`AI provider responded ${res.status}`);
    const json = await res.json();
    const text = json.choices && json.choices[0] && json.choices[0].message && json.choices[0].message.content;
    if (typeof text !== 'string') throw new Error('AI provider returned no text');
    const u = json.usage || {};
    return { text, model: json.model || model, usage: { promptTokens: u.prompt_tokens || 0, completionTokens: u.completion_tokens || 0 } };
  } catch (err) {
    if (err.name === 'AbortError') {
      const e = new Error('AI provider timed out');
      e.code = 'AI_TIMEOUT';
      throw e;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { name: 'openai-compatible', deterministic: false, complete };
