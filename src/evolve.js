/**
 * EvoAgent Cloud v2 (Boosted) — Fast Self-Improving Evolution Engine
 * - Parallel web + GitHub OSS research via web-learner.js
 * - 5-attempt self-correcting Coder -> Safety Guard -> Automated Eval loop
 * - Enforces edge-case tests (empty, invalid, and normal inputs)
 * - Writes LATEST_EVOLUTION.md summary on every verified generation
 */
const fs = require('fs');
const path = require('path');
const { generateWithFreeBaseline } = require('./llm-router');
const { researchTopic } = require('./web-learner');
const { validateGeneratedCode } = require('./safety-guard');
const { readRepoFile, writeRepoFile, listPlugins, REPO_ROOT } = require('./file-tools');
const { runEvaluation } = require('../tests/eval');

const MAX_RETRIES = 5;

function pickGoalFromRoadmap() {
  const custom = String(process.env.EVO_GOAL || '').trim();
  if (custom) return { goal: custom, fromRoadmap: false, rawLine: null };

  const roadmap = readRepoFile('ROADMAP.md') || '';
  const lines = roadmap.split(/\r?\n/);
  for (const line of lines) {
    const m = line.match(/^- \[ \] (.+)$/);
    if (m) return { goal: m[1].trim(), fromRoadmap: true, rawLine: line };
  }
  return {
    goal: 'Invent a practical new zero-dependency automation plugin (data parsing, study helper, or developer utility) not yet in plugins/ and verify it with thorough edge-case tests.',
    fromRoadmap: false,
    rawLine: null
  };
}

function markRoadmapDone(rawLine) {
  if (!rawLine) return;
  const roadmap = readRepoFile('ROADMAP.md') || '';
  const updated = roadmap.replace(rawLine, rawLine.replace('- [ ] ', '- [x] '));
  writeRepoFile('ROADMAP.md', updated);
}

function extractJsonBlock(text) {
  const fenced = text.match(/```json\s*([\s\S]*?)```/i);
  const raw = fenced ? fenced[1] : text;
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1 || end === -1) throw new Error('LLM response did not contain a JSON object');
  return JSON.parse(raw.slice(start, end + 1));
}

function buildDryRunCandidate() {
  return {
    provider: 'Dry-Run Local Verifier (v2)',
    payload: {
      slug: 'dry-run-study-helper',
      learningSummary: 'Verified boosted v2 evolution loop, parallel web learner, and LATEST_EVOLUTION.md generation.',
      pluginCode: `module.exports = {
  name: 'dry-run-study-helper',
  version: '2.0.0',
  description: 'Extracts bullet points and handles empty inputs safely.',
  run(input) {
    const text = (typeof input === 'string' ? input : (input && typeof input.text === 'string' ? input.text : '')).trim();
    if (!text) return { count: 0, bullets: [] };
    const bullets = text.split(/[.!?]+/).map(s => s.trim()).filter(Boolean);
    return { count: bullets.length, bullets };
  }
};`,
      testCode: `const assert = require('assert');
const plugin = require('../../plugins/dry-run-study-helper');
module.exports = function runTests() {
  const res = plugin.run({ text: 'First point. Second point!' });
  assert.strictEqual(res.count, 2);
  const empty = plugin.run({ text: '' });
  assert.strictEqual(empty.count, 0);
};`
    }
  };
}

async function evolve() {
  const baselineEval = runEvaluation();
  if (baselineEval.failed > 0) {
    throw new Error(`Baseline tests are failing (${baselineEval.failed} failed). Fix baseline first.`);
  }

  const evoLog = JSON.parse(readRepoFile('memory/evolution_log.json') || '{"currentGeneration":0,"history":[]}');
  const knowledge = JSON.parse(readRepoFile('memory/knowledge.json') || '{"entries":[]}');
  const nextGen = (evoLog.currentGeneration || 0) + 1;

  const { goal, fromRoadmap, rawLine } = pickGoalFromRoadmap();
  console.log(`[EvoAgent v2] Starting Generation ${nextGen} | Baseline Score: ${baselineEval.score}`);
  console.log(`[EvoAgent v2] Goal: ${goal}`);

  const webResearch = process.env.EVO_DRY_RUN === '1'
    ? { topic: goal, findings: ['Dry-run mode skipped live web fetch.'], sources: [] }
    : await researchTopic(goal);

  const existingPlugins = listPlugins();
  let lastError = '';

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    console.log(`[EvoAgent v2] Attempt ${attempt}/${MAX_RETRIES}...`);

    let provider = '';
    let candidate = null;

    try {
      if (process.env.EVO_DRY_RUN === '1') {
        const dry = buildDryRunCandidate();
        provider = dry.provider;
        candidate = dry.payload;
      } else {
        const systemPrompt = [
          'You are EvoAgent v2, an autonomous software engineering agent evolving a zero-dependency Node.js CommonJS plugin library.',
          'Return ONLY a valid JSON object wrapped in ```json ... ``` with exact keys:',
          '- "slug": lowercase-hyphenated filename without .js',
          '- "learningSummary": 1-2 sentence summary of what you learned and built',
          '- "pluginCode": complete, clean CommonJS module for plugins/<slug>.js exporting { name, version, description, run(input) } with defensive handling for empty/malformed input',
          '- "testCode": complete CommonJS test module for tests/plugins/<slug>.test.js exporting a function using Node built-in assert that tests BOTH normal cases AND edge cases (empty/null input)',
          'STRICT SAFETY RULES: Never use child_process, process.env, fs.writeFile/unlink/rm, eval, new Function, or external npm packages.'
        ].join('\n');

        const userPrompt = [
          `Generation: ${nextGen}`,
          `Goal: ${goal}`,
          `Existing plugins: ${existingPlugins.join(', ')}`,
          `Live Web & GitHub OSS Research: ${JSON.stringify(webResearch.findings)}`,
          `Prior Knowledge: ${JSON.stringify(knowledge.entries.slice(-4))}`,
          lastError ? `PREVIOUS ATTEMPT FAILED (FIX THIS EXACT ERROR):\n${lastError}` : ''
        ].filter(Boolean).join('\n\n');

        const llm = await generateWithFreeBaseline({ systemPrompt, userPrompt });
        provider = llm.provider;
        candidate = extractJsonBlock(llm.text);
      }

      const slug = String(candidate.slug || `gen-${nextGen}-plugin`)
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/^-+|-+$/g, '');

      const pluginRel = `plugins/${slug}.js`;
      const testRel = `tests/plugins/${slug}.test.js`;

      const check1 = validateGeneratedCode(candidate.pluginCode, pluginRel);
      const check2 = validateGeneratedCode(candidate.testCode, testRel);
      if (!check1.safe || !check2.safe) {
        lastError = `Safety guard rejected code: ${[...check1.issues, ...check2.issues].join('; ')}`;
        console.warn(`[EvoAgent v2] ${lastError}`);
        continue;
      }

      writeRepoFile(pluginRel, candidate.pluginCode.trim() + '\n');
      writeRepoFile(testRel, candidate.testCode.trim() + '\n');

      const afterEval = runEvaluation();
      if (afterEval.failed > 0 || afterEval.score <= baselineEval.score) {
        fs.unlinkSync(path.join(REPO_ROOT, pluginRel));
        fs.unlinkSync(path.join(REPO_ROOT, testRel));
        const failDetails = afterEval.results.filter(r => r.status === 'failed').map(r => `${r.test}: ${r.error}`).join(' | ');
        lastError = `Eval failed (score ${afterEval.score} vs baseline ${baselineEval.score}): ${failDetails}`;
        console.warn(`[EvoAgent v2] ${lastError}`);
        continue;
      }

      const now = new Date().toISOString();
      knowledge.entries.push({
        topic: goal,
        learnedAt: now,
        summary: candidate.learningSummary || `Implemented verified plugin ${slug}.`,
        sources: webResearch.sources || []
      });
      writeRepoFile('memory/knowledge.json', JSON.stringify(knowledge, null, 2) + '\n');

      evoLog.currentGeneration = nextGen;
      evoLog.history.push({
        generation: nextGen,
        timestamp: now,
        goal,
        provider,
        plugin: slug,
        attempts: attempt,
        scoreBefore: baselineEval.score,
        scoreAfter: afterEval.score,
        status: 'verified'
      });
      writeRepoFile('memory/evolution_log.json', JSON.stringify(evoLog, null, 2) + '\n');

      const latestMd = [
        `# Latest Evolution: Generation ${nextGen}`,
        `- **Timestamp (UTC):** ${now}`,
        `- **AI Baseline Used:** ${provider}`,
        `- **Goal:** ${goal}`,
        `- **New/Upgraded Plugin:** \`plugins/${slug}.js\``,
        `- **Score Improvement:** ${baselineEval.score} -> ${afterEval.score} (${afterEval.passed}/${afterEval.testCount} tests passing)`,
        `- **What It Learned:** ${candidate.learningSummary || 'Verified implementation passed all tests.'}`,
        webResearch.sources?.length ? `- **Web Sources:** ${webResearch.sources.join(', ')}` : ''
      ].filter(Boolean).join('\n') + '\n';
      writeRepoFile('LATEST_EVOLUTION.md', latestMd);

      if (fromRoadmap) markRoadmapDone(rawLine);

      console.log(`[EvoAgent v2] SUCCESS! Generation ${nextGen} verified (${slug}) | Score: ${baselineEval.score} -> ${afterEval.score} via ${provider}`);
      return { success: true, generation: nextGen, slug, scoreBefore: baselineEval.score, scoreAfter: afterEval.score };
    } catch (err) {
      lastError = err.message || String(err);
      console.warn(`[EvoAgent v2] Attempt ${attempt} error: ${lastError}`);
    }
  }

  throw new Error(`Evolution failed after ${MAX_RETRIES} attempts. Last error: ${lastError}`);
}

if (require.main === module) {
  evolve().catch(err => {
    console.error('[EvoAgent v2] Fatal:', err.message);
    process.exit(1);
  });
}

module.exports = { evolve };
