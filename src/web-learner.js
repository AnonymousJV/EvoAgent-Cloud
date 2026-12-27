/**
 * Boosted Internet Research & Learning Module
 * Fetches public knowledge in parallel from:
 *   1. DuckDuckGo Instant Answer API
 *   2. Wikipedia REST Summary API
 *   3. GitHub Public Repository Search API (open-source patterns & descriptions)
 */

async function fetchJsonWithTimeout(url, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'EvoAgent-Cloud/2.0 (Educational Open-Source Agent)',
        'Accept': 'application/json'
      }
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

  const ddgUrl = `https://api.duckduckgo.com/?q=${encodeURIComponent(clean)}&format=json&no_html=1&skip_disambig=1`;
  const wikiTitle = clean.split(/\s+/).slice(0, 4).join('_');
  const wikiUrl = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(wikiTitle)}`;
  const ghUrl = `https://api.github.com/search/repositories?q=${encodeURIComponent(clean + ' javascript')}&sort=stars&per_page=3`;

  const [ddg, wiki, gh] = await Promise.all([
    fetchJsonWithTimeout(ddgUrl),
    fetchJsonWithTimeout(wikiUrl),
    fetchJsonWithTimeout(ghUrl)
  ]);

  const findings = [];
  const sources = [];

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

  if (wiki && wiki.extract) {
    findings.push(wiki.extract);
    if (wiki.content_urls?.desktop?.page) sources.push(wiki.content_urls.desktop.page);
  }

  if (gh && Array.isArray(gh.items)) {
    for (const repo of gh.items.slice(0, 3)) {
      if (repo.full_name && repo.description) {
        findings.push(`GitHub OSS (${repo.full_name}, ${repo.stargazers_count} stars): ${repo.description}`);
        if (repo.html_url) sources.push(repo.html_url);
      }
    }
  }

  return {
    topic: clean,
    fetchedAt: new Date().toISOString(),
    findings: [...new Set(findings)].slice(0, 8),
    sources: [...new Set(sources)].slice(0, 8)
  };
}

module.exports = { researchTopic };
