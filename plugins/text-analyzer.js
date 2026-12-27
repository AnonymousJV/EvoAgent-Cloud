/**
 * Gen 0 Starter Plugin: Text Analyzer
 * Computes word count, sentence count, estimated reading time, and top keywords.
 */
module.exports = {
  name: 'text-analyzer',
  version: '1.0.0',
  description: 'Analyzes any text for word count, reading time, and top keywords.',
  run(input) {
    const text = String(input?.text || input || '').trim();
    if (!text) return { words: 0, sentences: 0, readingTimeMin: 0, topKeywords: [] };

    const words = text.split(/\s+/).filter(Boolean);
    const sentences = text.split(/[.!?]+/).map(s => s.trim()).filter(Boolean).length || 1;
    const stop = new Set(['the', 'and', 'for', 'that', 'with', 'this', 'from', 'have', 'your', 'into', 'are', 'was']);
    const freq = {};
    for (const w of words) {
      const clean = w.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (clean.length > 3 && !stop.has(clean)) freq[clean] = (freq[clean] || 0) + 1;
    }
    const topKeywords = Object.entries(freq)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([word, count]) => ({ word, count }));

    return {
      words: words.length,
      sentences,
      readingTimeMin: Number((words.length / 200).toFixed(2)),
      topKeywords
    };
  }
};
