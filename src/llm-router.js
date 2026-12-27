/**
 * EvoAgent v3 Adaptive Multi-Model Router
 * Supports:
 *   - OpenAI (OPENAI_API_KEY, default: gpt-4o-mini)
 *   - Google Gemini Free Tier (GEMINI_API_KEY, default: gemini-2.5-flash)
 *   - Groq Free Tier (GROQ_API_KEY, default: llama-3.3-70b-versatile)
 *   - OpenRouter Free Tier (OPENROUTER_API_KEY, default: qwen/qwen-2.5-coder-32b-instruct:free)
 *
 * Automatically tracks success rate & latency in memory/model_stats.json
 * and prioritizes the most efficient, reliable configured provider.
 */
const fs = require('fs');
const path = require('path');

const STATS_PATH = path.resolve(__dirname, '..', 'memory', 'model_stats.json');

function loadStats() {
  try {
    if (fs.existsSync(STATS_PATH)) {
      return JSON.parse(fs.readFileSync(STATS_PATH, 'utf8'));
    }
  } catch {}
  return { providers: {} };
}

function recordProviderStat(providerKey, { ok, latencyMs }) {
  const stats = loadStats();
  const prev = stats.providers[providerKey] || { calls: 0, successes: 0, avgLatencyMs: 0 };
  const calls = prev.calls + 1;
  const successes = prev.successes + (ok ? 1 : 0);
  const avgLatencyMs = Math.round(((prev.avgLatencyMs * prev.calls) + latencyMs) / calls);
  stats.providers[providerKey] = {
    calls,
    successes,
    successRate: Number((successes / calls).toFixed(3)),
    avgLatencyMs,
    lastUsed: new Date().toISOString()
  };
  try {
    fs.mkdirSync(path.dirname(STATS_PATH), { recursive: true });
    fs.writeFileSync(STATS_PATH, JSON.stringify(stats, null, 2) + '\n', 'utf8');
  } catch {}
}

async function callGemini({ systemPrompt, userPrompt, apiKey, model }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: systemPrompt ? { parts: [{ text: systemPrompt }] } : undefined,
      contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
      generationConfig: { temperature: 0.3 }
    })
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`Gemini error: ${data.error?.message || res.status}`);
  const text = data.candidates?.[0]?.content?.parts?.map(p => p.text).join('') || '';
  if (!text) throw new Error('Gemini returned empty text');
  return text;
}

async function callOpenAICompatible({ url, apiKey, model, systemPrompt, userPrompt, extraHeaders = {} }) {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
      ...extraHeaders
    },
    body: JSON.stringify({
      model,
      temperature: 0.3,
      messages: [
        ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
        { role: 'user', content: userPrompt }
      ]
    })
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`${model} error: ${data.error?.message || res.status}`);
  const text = data.choices?.[0]?.message?.content || '';
  if (!text) throw new Error(`${model} returned empty text`);
  return text;
}

function getConfiguredCandidates() {
  const list = [];
  if (process.env.OPENAI_API_KEY) {
    const model = process.env.OPENAI_MODEL || 'gpt-4o-mini';
    list.push({
      key: `openai:${model}`,
      label: `OpenAI (${model})`,
      run: (s, u) => callOpenAICompatible({
        url: 'https://api.openai.com/v1/chat/completions',
        apiKey: process.env.OPENAI_API_KEY,
        model,
        systemPrompt: s,
        userPrompt: u
      })
    });
  }
  if (process.env.GEMINI_API_KEY) {
    const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
    list.push({
      key: `gemini:${model}`,
      label: `Gemini (${model})`,
      run: (s, u) => callGemini({ systemPrompt: s, userPrompt: u, apiKey: process.env.GEMINI_API_KEY, model })
    });
  }
  if (process.env.GROQ_API_KEY) {
    const model = process.env.GROQ_MODEL || 'llama-3.3-70b-versatile';
    list.push({
      key: `groq:${model}`,
      label: `Groq (${model})`,
      run: (s, u) => callOpenAICompatible({
        url: 'https://api.groq.com/openai/v1/chat/completions',
        apiKey: process.env.GROQ_API_KEY,
        model,
        systemPrompt: s,
        userPrompt: u
      })
    });
  }
  if (process.env.OPENROUTER_API_KEY) {
    const model = process.env.OPENROUTER_MODEL || 'qwen/qwen-2.5-coder-32b-instruct:free';
    list.push({
      key: `openrouter:${model}`,
      label: `OpenRouter (${model})`,
      run: (s, u) => callOpenAICompatible({
        url: 'https://openrouter.ai/api/v1/chat/completions',
        apiKey: process.env.OPENROUTER_API_KEY,
        model,
        systemPrompt: s,
        userPrompt: u,
        extraHeaders: { 'HTTP-Referer': 'https://github.com/AnonymousJV/EvoAgent-Cloud', 'X-Title': 'EvoAgent-Cloud' }
      })
    });
  }

  // Dynamically rank by historical successRate (desc), then avgLatencyMs (asc)
  const stats = loadStats().providers || {};
  return list.sort((a, b) => {
    const sa = stats[a.key];
    const sb = stats[b.key];
    if (!sa || !sb) return 0;
    if (sb.successRate !== sa.successRate) return sb.successRate - sa.successRate;
    return sa.avgLatencyMs - sb.avgLatencyMs;
  });
}

async function generateWithFreeBaseline({ systemPrompt, userPrompt }) {
  const candidates = getConfiguredCandidates();
  if (candidates.length === 0) {
    throw new Error('No API key found. Add OPENAI_API_KEY, GEMINI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY in GitHub Secrets.');
  }

  const errors = [];
  for (const c of candidates) {
    const t0 = Date.now();
    try {
      const text = await c.run(systemPrompt, userPrompt);
      const latencyMs = Date.now() - t0;
      recordProviderStat(c.key, { ok: true, latencyMs });
      return { provider: c.label, latencyMs, text };
    } catch (err) {
      recordProviderStat(c.key, { ok: false, latencyMs: Date.now() - t0 });
      errors.push(`${c.label}: ${err.message}`);
    }
  }

  throw new Error(`All configured AI models failed: ${errors.join(' | ')}`);
}

module.exports = { generateWithFreeBaseline, getConfiguredCandidates, loadStats };
