/**
 * Safe Internet Research & Learning Module
 * Fetches public knowledge (DuckDuckGo Instant Answer + Wikipedia REST API)
 * so the agent can research concepts before writing improved plugins.
 */

async function fetchJsonWithTimeout(url, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'EvoAgent-Cloud/1.0 (Educational Open-Source Agent)' }
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function researchTopic(topic) {
  const clean = String(topic || '').trim();
  if (!clean) return { topic: '', findings: [], sources: [] };

  const findings = [];
  const sources = [];

  // 1. DuckDuckGo Instant Answer API (free, no key)
  const ddgUrl = `https://api.duckduckgo.com/?q=${encodeURIComponent(clean)}&format=json&no_html=1&skip_disambig=1`;
  const ddg = await fetchJsonWithTimeout(ddgUrl);
  if (ddg) {
    if (ddg.AbstractText) {
      findings.push(ddg.AbstractText);
      if (ddg.AbstractURL) sources.push(ddg.AbstractURL);
    }
    if (Array.isArray(ddg.RelatedTopics)) {
      for (const item of ddg.RelatedTopics.slice(0, 3)) {
        if (item && item.Text) findings.push(item.Text);
        if (item && item.FirstURL) sources.push(item.FirstURL);
      }
    }
  }

  // 2. Wikipedia REST Summary API (free, no key)
  const wikiTitle = clean.split(/\s+/).slice(0, 4).join('_');
  const wikiUrl = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(wikiTitle)}`;
  const wiki = await fetchJsonWithTimeout(wikiUrl);
  if (wiki && wiki.extract) {
    findings.push(wiki.extract);
    if (wiki.content_urls?.desktop?.page) sources.push(wiki.content_urls.desktop.page);
  }

  return {
    topic: clean,
    fetchedAt: new Date().toISOString(),
    findings: [...new Set(findings)].slice(0, 5),
    sources: [...new Set(sources)].slice(0, 5)
  };
}

module.exports = { researchTopic };
