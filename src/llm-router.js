/**
 * Top Free-Tier AI Baseline Router
 * Tries free cloud models in priority order:
 *   1. Google Gemini (gemini-2.5-flash)
 *   2. Groq (llama-3.3-70b-versatile)
 *   3. OpenRouter (qwen/qwen-2.5-coder-32b-instruct:free -> llama-3.3-70b-instruct:free)
 */

async function callGemini({ systemPrompt, userPrompt, apiKey, model = 'gemini-2.5-flash' }) {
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
  return { provider: `Gemini (${model})`, text };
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
  return { provider: model, text };
}

async function generateWithFreeBaseline({ systemPrompt, userPrompt }) {
  const errors = [];

  if (process.env.GEMINI_API_KEY) {
    try {
      return await callGemini({
        systemPrompt,
        userPrompt,
        apiKey: process.env.GEMINI_API_KEY,
        model: process.env.GEMINI_MODEL || 'gemini-2.5-flash'
      });
    } catch (e) {
      errors.push(e.message);
    }
  }

  if (process.env.GROQ_API_KEY) {
    try {
      return await callOpenAICompatible({
        url: 'https://api.groq.com/openai/v1/chat/completions',
        apiKey: process.env.GROQ_API_KEY,
        model: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
        systemPrompt,
        userPrompt
      });
    } catch (e) {
      errors.push(e.message);
    }
  }

  if (process.env.OPENROUTER_API_KEY) {
    const models = [
      process.env.OPENROUTER_MODEL || 'qwen/qwen-2.5-coder-32b-instruct:free',
      'meta-llama/llama-3.3-70b-instruct:free'
    ];
    for (const model of models) {
      try {
        return await callOpenAICompatible({
          url: 'https://openrouter.ai/api/v1/chat/completions',
          apiKey: process.env.OPENROUTER_API_KEY,
          model,
          systemPrompt,
          userPrompt,
          extraHeaders: { 'HTTP-Referer': 'https://github.com/evo-agent-cloud', 'X-Title': 'EvoAgent-Cloud' }
        });
      } catch (e) {
        errors.push(e.message);
      }
    }
  }

  throw new Error(
    errors.length > 0
      ? `All configured free LLM providers failed: ${errors.join(' | ')}`
      : 'No free API key found. Add GEMINI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY in GitHub Secrets (or run with EVO_DRY_RUN=1).'
  );
}

module.exports = { generateWithFreeBaseline };
