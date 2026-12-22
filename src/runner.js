'use strict';

// Calls any OpenAI-compatible chat endpoint. API keys are read from the
// environment variable named in the config and are never written to disk,
// logged, or included in reports.

async function callModel(endpoint, probe, { timeoutMs = 60000, maxTokens = 300, fetchImpl = fetch } = {}) {
  const base = String(endpoint.baseUrl || '').replace(/\/$/, '');
  if (!/^https?:\/\//.test(base)) throw new Error(`endpoint "${endpoint.name || '?'}" needs an http(s) baseUrl`);
  if (!endpoint.model) throw new Error(`endpoint "${endpoint.name || '?'}" needs a model name`);
  const headers = { 'content-type': 'application/json' };
  if (endpoint.apiKeyEnv) {
    const key = process.env[endpoint.apiKeyEnv];
    if (!key) throw new Error(`environment variable ${endpoint.apiKeyEnv} is not set (needed for "${endpoint.name}")`);
    headers.authorization = `Bearer ${key}`;
  }
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${base}/chat/completions`, {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        model: endpoint.model,
        temperature: 0,
        top_p: 1,
        max_tokens: maxTokens,
        messages: [{ role: 'user', content: probe.prompt }],
      }),
    });
    if (!res.ok) throw new Error(`${endpoint.name} returned HTTP ${res.status}`);
    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content ?? '';
    return {
      id: probe.id,
      text: String(text),
      latencyMs: Date.now() - started,
      ...(data?.usage ? { usage: data.usage } : {}),
      ...(data?.model ? { reportedModel: data.model } : {}),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function runEndpoint(endpoint, probes, { concurrency = 4, ...options } = {}) {
  const answers = new Array(probes.length);
  const errors = [];
  let next = 0;
  async function worker() {
    while (next < probes.length) {
      const i = next++;
      try {
        answers[i] = await callModel(endpoint, probes[i], options);
      } catch (err) {
        errors.push({ id: probes[i].id, error: err.message });
        answers[i] = { id: probes[i].id, text: '', error: err.message };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, probes.length) }, worker));
  return { answers, errors };
}

module.exports = { callModel, runEndpoint };
