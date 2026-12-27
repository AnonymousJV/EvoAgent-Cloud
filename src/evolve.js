/**
 * EvoAgent Cloud — Self-Improving Evolution Engine
 * 1. Picks next goal from EVO_GOAL or ROADMAP.md
 * 2. Researches public internet context via web-learner.js
 * 3. Loops up to MAX_RETRIES using top free-tier LLM APIs to generate a plugin + test
 * 4. Enforces safety-guard.js and verifies via tests/eval.js
 * 5. Saves learnings to memory/knowledge.json and evolution_log.json
 */
const fs = require('fs');
const path = require('path');
const { generateWithFreeBaseline } = require('./llm-router');
const { researchTopic } = require('./web-learner');
const { validateGeneratedCode } = require('./safety-guard');
const { readRepoFile, writeRepoFile, listPlugins, REPO_ROOT } = require('./file-tools');
const { runEvaluation } = require('../tests/eval');

const MAX_RETRIES = 4;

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
    goal: 'Build a reusable utility plugin that improves text or data automation with zero external dependencies.',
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
    provider: 'Dry-Run Local Verifier',
    payload: {
      slug: 'dry-run-study-helper',
      learningSummary: 'Verified end-to-end self-improvement loop, safety guard, and automated scoring.',
      pluginCode: `module.exports = {
  name: 'dry-run-study-helper',
  version: '1.0.0',
  description: 'Extracts bullet points and key terms from study text.',
  run(input) {
    const text = String(input?.text || input || '').trim();
    const bullets = text.split(/[.!?]+/).map(s => s.trim()).filter(Boolean);
    return { count: bullets.length, bullets };
  }
};`,
      testCode: `const assert = require('assert');
const plugin = require('../../plugins/dry-run-study-helper');
module.exports = function runTests() {
  const res = plugin.run({ text: 'First point. Second point!' });
  assert.strictEqual(res.count, 2);
};`
    }
  };
}

async function evolve() {
  const baselineEval = runEvaluation();
  if (baselineEval.failed > 0) {
    throw new Error(`Baseline tests are already failing (${baselineEval.failed} failed). Fix baseline first.`);
  }

  const evoLog = JSON.parse(readRepoFile('memory/evolution_log.json') || '{"currentGeneration":0,"history":[]}');
  const knowledge = JSON.parse(readRepoFile('memory/knowledge.json') || '{"entries":[]}');
  const nextGen = (evoLog.currentGeneration || 0) + 1;

  const { goal, fromRoadmap, rawLine } = pickGoalFromRoadmap();
  console.log(`[EvoAgent] Starting Generation ${nextGen} | Baseline Score: ${baselineEval.score}`);
  console.log(`[EvoAgent] Goal: ${goal}`);

  // Step 1: Internet Research
  const webResearch = process.env.EVO_DRY_RUN === '1'
    ? { topic: goal, findings: ['Dry-run mode skipped live web fetch.'], sources: [] }
    : await researchTopic(goal);

  const existingPlugins = listPlugins();
  let lastError = '';

  // Step 2: Self-Correcting Build -> Safety Check -> Test Loop
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    console.log(`[EvoAgent] Attempt ${attempt}/${MAX_RETRIES}...`);

    let provider = '';
    let candidate = null;

    try {
      if (process.env.EVO_DRY_RUN === '1') {
        const dry = buildDryRunCandidate();
        provider = dry.provider;
        candidate = dry.payload;
      } else {
        const systemPrompt = [
          'You are EvoAgent, an autonomous software engineering agent that evolves a zero-dependency Node.js CommonJS plugin library.',
          'Return ONLY a valid JSON object (wrapped in ```json ... ```) with exact keys:',
          '- "slug": lowercase-hyphenated filename without .js (e.g. "csv-insights")',
          '- "learningSummary": 1-2 sentence summary of what you learned and implemented',
          '- "pluginCode": complete CommonJS code for plugins/<slug>.js exporting { name, version, description, run(input) }',
          '- "testCode": complete CommonJS code for tests/plugins/<slug>.test.js exporting a function that uses Node built-in assert',
          'STRICT SAFETY RULES: Never use child_process, process.env, fs.writeFile/unlink/rm, eval, or external npm packages. Pure JavaScript + Node built-in assert only.'
        ].join('\n');

        const userPrompt = [
          `Generation: ${nextGen}`,
          `Goal: ${goal}`,
          `Existing plugins: ${existingPlugins.join(', ')}`,
          `Web Research Findings: ${JSON.stringify(webResearch.findings)}`,
          `Prior Knowledge: ${JSON.stringify(knowledge.entries.slice(-3))}`,
          lastError ? `PREVIOUS ATTEMPT FAILED WITH ERROR (FIX THIS):\n${lastError}` : ''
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

      // Static safety scan
      const check1 = validateGeneratedCode(candidate.pluginCode, pluginRel);
      const check2 = validateGeneratedCode(candidate.testCode, testRel);
      if (!check1.safe || !check2.safe) {
        lastError = `Safety guard rejected code: ${[...check1.issues, ...check2.issues].join('; ')}`;
        console.warn(`[EvoAgent] ${lastError}`);
        continue;
      }

      // Write candidate files and run automated evaluator
      writeRepoFile(pluginRel, candidate.pluginCode.trim() + '\n');
      writeRepoFile(testRel, candidate.testCode.trim() + '\n');

      const afterEval = runEvaluation();
      if (afterEval.failed > 0 || afterEval.score <= baselineEval.score) {
        // Roll back failed candidate files before retrying
        fs.unlinkSync(path.join(REPO_ROOT, pluginRel));
        fs.unlinkSync(path.join(REPO_ROOT, testRel));
        const failDetails = afterEval.results.filter(r => r.status === 'failed').map(r => `${r.test}: ${r.error}`).join(' | ');
        lastError = `Eval failed (score ${afterEval.score} vs baseline ${baselineEval.score}): ${failDetails}`;
        console.warn(`[EvoAgent] ${lastError}`);
        continue;
      }

      // SUCCESS! Persist learnings and evolution record
      knowledge.entries.push({
        topic: goal,
        learnedAt: new Date().toISOString(),
        summary: candidate.learningSummary || `Implemented verified plugin ${slug}.`,
        sources: webResearch.sources || []
      });
      writeRepoFile('memory/knowledge.json', JSON.stringify(knowledge, null, 2) + '\n');

      evoLog.currentGeneration = nextGen;
      evoLog.history.push({
        generation: nextGen,
        timestamp: new Date().toISOString(),
        goal,
        provider,
        plugin: slug,
        attempts: attempt,
        scoreBefore: baselineEval.score,
        scoreAfter: afterEval.score,
        status: 'verified'
      });
      writeRepoFile('memory/evolution_log.json', JSON.stringify(evoLog, null, 2) + '\n');

      if (fromRoadmap) markRoadmapDone(rawLine);

      console.log(`[EvoAgent] SUCCESS! Generation ${nextGen} verified (${slug}) | Score: ${baselineEval.score} -> ${afterEval.score} via ${provider}`);
      return { success: true, generation: nextGen, slug, scoreBefore: baselineEval.score, scoreAfter: afterEval.score };
    } catch (err) {
      lastError = err.message || String(err);
      console.warn(`[EvoAgent] Attempt ${attempt} error: ${lastError}`);
    }
  }

  throw new Error(`Evolution failed after ${MAX_RETRIES} attempts. Last error: ${lastError}`);
}

if (require.main === module) {
  evolve().catch(err => {
    console.error('[EvoAgent] Fatal:', err.message);
    process.exit(1);
  });
}

module.exports = { evolve };
