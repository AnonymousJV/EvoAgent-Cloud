/**
 * EvoAgent Cloud v3 — Dual-Mode Self-Improving Evolution Engine
 * - Supports OpenAI + Free Baselines (Gemini / Groq / OpenRouter) with adaptive model ranking
 * - Mode 1 ("build"): Uses existing plugin source code to compose & build a brand-new plugin + tests
 * - Mode 2 ("refine"): Refines & optimizes an existing plugin's efficiency, edge cases, and version
 * - Automatically alternates or respects EVO_MODE=build|refine|auto
 */
const fs = require('fs');
const path = require('path');
const { generateWithFreeBaseline } = require('./llm-router');
const { researchTopic } = require('./web-learner');
const { validateGeneratedCode } = require('./safety-guard');
const { readRepoFile, writeRepoFile, listPlugins, REPO_ROOT } = require('./file-tools');
const { runEvaluation } = require('../tests/eval');

const MAX_RETRIES = 5;

function readExistingPluginSnippets(limit = 4) {
  return listPlugins().slice(0, limit).map(file => ({
    file,
    code: (readRepoFile(`plugins/${file}`) || '').slice(0, 1800)
  }));
}

function selectEvolutionPlan(nextGen) {
  const customGoal = String(process.env.EVO_GOAL || '').trim();
  const modeEnv = String(process.env.EVO_MODE || 'auto').toLowerCase();
  const plugins = listPlugins();

  // Refine existing plugin on even generations (when plugins exist and no custom goal overrides)
  if ((modeEnv === 'refine' || (modeEnv === 'auto' && !customGoal && nextGen % 2 === 0)) && plugins.length > 0) {
    const targetFile = plugins[(nextGen / 2 - 1 + plugins.length) % plugins.length] || plugins[0];
    const targetSlug = targetFile.replace(/\.js$/, '');
    return {
      mode: 'refine',
      targetSlug,
      goal: customGoal || `Refine and optimize existing plugin "${targetSlug}" for better performance, cleaner edge-case handling, and richer structured output while keeping backward compatibility.`,
      fromRoadmap: false,
      rawLine: null
    };
  }

  if (customGoal) {
    return { mode: 'build', targetSlug: null, goal: customGoal, fromRoadmap: false, rawLine: null };
  }

  const roadmap = readRepoFile('ROADMAP.md') || '';
  for (const line of roadmap.split(/\r?\n/)) {
    const m = line.match(/^- \[ \] (.+)$/);
    if (m) {
      return { mode: 'build', targetSlug: null, goal: m[1].trim(), fromRoadmap: true, rawLine: line };
    }
  }

  return {
    mode: 'build',
    targetSlug: null,
    goal: 'Build a new composite automation plugin that reuses or builds upon the existing plugins/ codebase with thorough edge-case unit tests.',
    fromRoadmap: false,
    rawLine: null
  };
}

function markRoadmapDone(rawLine) {
  if (!rawLine) return;
  const roadmap = readRepoFile('ROADMAP.md') || '';
  writeRepoFile('ROADMAP.md', roadmap.replace(rawLine, rawLine.replace('- [ ] ', '- [x] ')));
}

function extractJsonBlock(text) {
  const fenced = text.match(/```json\s*([\s\S]*?)```/i);
  const raw = fenced ? fenced[1] : text;
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1 || end === -1) throw new Error('LLM response did not contain a JSON object');
  return JSON.parse(raw.slice(start, end + 1));
}

function buildDryRunCandidate(plan) {
  if (plan.mode === 'refine') {
    const slug = plan.targetSlug || 'text-analyzer';
    const existingCode = readRepoFile(`plugins/${slug}.js`) || '';
    const existingTest = readRepoFile(`tests/plugins/${slug}.test.js`) || '';
    return {
      provider: 'Dry-Run Local Verifier (v3 Refine)',
      payload: {
        slug,
        learningSummary: `Refined ${slug} in dry-run mode while keeping 100% backward compatibility.`,
        pluginCode: existingCode.replace("version: '1.0.0'", "version: '1.0.1'"),
        testCode: existingTest
      }
    };
  }
  return {
    provider: 'Dry-Run Local Verifier (v3 Build)',
    payload: {
      slug: 'dry-run-composite-brief',
      learningSummary: 'Composed existing text-analyzer plugin into a new composite brief generator.',
      pluginCode: `const textAnalyzer = require('./text-analyzer');
module.exports = {
  name: 'dry-run-composite-brief',
  version: '1.0.0',
  description: 'Builds a quick study brief by reusing text-analyzer.',
  run(input) {
    const text = (typeof input === 'string' ? input : (input && typeof input.text === 'string' ? input.text : '')).trim();
    if (!text) return { summary: '', stats: { words: 0, sentences: 0 } };
    const stats = textAnalyzer.run({ text });
    return { summary: text.slice(0, 120), stats };
  }
};`,
      testCode: `const assert = require('assert');
const plugin = require('../../plugins/dry-run-composite-brief');
module.exports = function runTests() {
  const res = plugin.run({ text: 'EvoAgent composes existing plugins cleanly.' });
  assert.ok(res.stats.words >= 5);
  assert.strictEqual(plugin.run({ text: '' }).stats.words, 0);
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

  const plan = selectEvolutionPlan(nextGen);
  console.log(`[EvoAgent v3] Gen ${nextGen} | Mode: ${plan.mode.toUpperCase()} | Baseline Score: ${baselineEval.score}`);
  console.log(`[EvoAgent v3] Goal: ${plan.goal}`);

  const webResearch = process.env.EVO_DRY_RUN === '1'
    ? { topic: plan.goal, findings: ['Dry-run mode skipped live web fetch.'], sources: [] }
    : await researchTopic(plan.goal);

  const existingSnippets = readExistingPluginSnippets(4);
  let lastError = '';

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    console.log(`[EvoAgent v3] Attempt ${attempt}/${MAX_RETRIES}...`);

    let provider = '';
    let candidate = null;

    try {
      if (process.env.EVO_DRY_RUN === '1') {
        const dry = buildDryRunCandidate(plan);
        provider = dry.provider;
        candidate = dry.payload;
      } else {
        const systemPrompt = [
          'You are EvoAgent v3, an autonomous software engineering agent that evolves a zero-dependency Node.js CommonJS plugin library.',
          plan.mode === 'refine'
            ? `MODE: REFINE EXISTING PLUGIN "${plan.targetSlug}". Improve code efficiency, edge-case handling, and bump its version while keeping all existing outputs backward-compatible.`
            : 'MODE: BUILD NEW PLUGIN. You may reuse/require existing plugins from ./plugins/ to compose stronger capabilities.',
          'Return ONLY a valid JSON object wrapped in ```json ... ``` with exact keys:',
          '- "slug": lowercase-hyphenated filename without .js',
          '- "learningSummary": 1-2 sentence summary of what you refined or built',
          '- "pluginCode": complete CommonJS code for plugins/<slug>.js exporting { name, version, description, run(input) }',
          '- "testCode": complete CommonJS test module for tests/plugins/<slug>.test.js using Node built-in assert covering normal + edge cases',
          'STRICT SAFETY RULES: Never use child_process, process.env, fs.writeFile/unlink/rm, eval, new Function, or external npm packages.'
        ].join('\n');

        const userPrompt = [
          `Generation: ${nextGen} (${plan.mode})`,
          `Goal: ${plan.goal}`,
          `Existing Plugins Source Code:\n${JSON.stringify(existingSnippets, null, 2)}`,
          `Live Web & GitHub OSS Research: ${JSON.stringify(webResearch.findings)}`,
          `Prior Knowledge: ${JSON.stringify(knowledge.entries.slice(-4))}`,
          lastError ? `PREVIOUS ATTEMPT FAILED (FIX THIS EXACT ERROR):\n${lastError}` : ''
        ].filter(Boolean).join('\n\n');

        const llm = await generateWithFreeBaseline({ systemPrompt, userPrompt });
        provider = llm.provider;
        candidate = extractJsonBlock(llm.text);
      }

      const slug = (plan.mode === 'refine' && plan.targetSlug)
        ? plan.targetSlug
        : String(candidate.slug || `gen-${nextGen}-plugin`).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');

      const pluginRel = `plugins/${slug}.js`;
      const testRel = `tests/plugins/${slug}.test.js`;

      const check1 = validateGeneratedCode(candidate.pluginCode, pluginRel);
      const check2 = validateGeneratedCode(candidate.testCode, testRel);
      if (!check1.safe || !check2.safe) {
        lastError = `Safety guard rejected code: ${[...check1.issues, ...check2.issues].join('; ')}`;
        console.warn(`[EvoAgent v3] ${lastError}`);
        continue;
      }

      // Backup originals in case rollback is needed
      const prevPlugin = readRepoFile(pluginRel);
      const prevTest = readRepoFile(testRel);

      writeRepoFile(pluginRel, candidate.pluginCode.trim() + '\n');
      writeRepoFile(testRel, candidate.testCode.trim() + '\n');

      const afterEval = runEvaluation();
      const scoreOk = plan.mode === 'refine'
        ? (afterEval.failed === 0 && afterEval.score >= baselineEval.score)
        : (afterEval.failed === 0 && afterEval.score > baselineEval.score);

      if (!scoreOk) {
        if (prevPlugin !== null) writeRepoFile(pluginRel, prevPlugin);
        else fs.unlinkSync(path.join(REPO_ROOT, pluginRel));
        if (prevTest !== null) writeRepoFile(testRel, prevTest);
        else fs.unlinkSync(path.join(REPO_ROOT, testRel));
        const failDetails = afterEval.results.filter(r => r.status === 'failed').map(r => `${r.test}: ${r.error}`).join(' | ');
        lastError = `Eval failed (score ${afterEval.score} vs baseline ${baselineEval.score}): ${failDetails}`;
        console.warn(`[EvoAgent v3] ${lastError}`);
        continue;
      }

      const now = new Date().toISOString();
      knowledge.entries.push({
        topic: `${plan.mode.toUpperCase()}: ${plan.goal}`,
        learnedAt: now,
        summary: candidate.learningSummary || `Verified ${plan.mode} on ${slug}.`,
        sources: webResearch.sources || []
      });
      writeRepoFile('memory/knowledge.json', JSON.stringify(knowledge, null, 2) + '\n');

      evoLog.currentGeneration = nextGen;
      evoLog.history.push({
        generation: nextGen,
        mode: plan.mode,
        timestamp: now,
        goal: plan.goal,
        provider,
        plugin: slug,
        attempts: attempt,
        scoreBefore: baselineEval.score,
        scoreAfter: afterEval.score,
        durationMs: afterEval.durationMs,
        status: 'verified'
      });
      writeRepoFile('memory/evolution_log.json', JSON.stringify(evoLog, null, 2) + '\n');

      const latestMd = [
        `# Latest Evolution: Generation ${nextGen} (${plan.mode.toUpperCase()})`,
        `- **Timestamp (UTC):** ${now}`,
        `- **AI Model Used:** ${provider}`,
        `- **Goal:** ${plan.goal}`,
        `- **Target Plugin:** \`plugins/${slug}.js\``,
        `- **Score:** ${baselineEval.score} -> ${afterEval.score} (${afterEval.passed}/${afterEval.testCount} tests passing in ${afterEval.durationMs}ms)`,
        `- **Summary:** ${candidate.learningSummary || 'Verified implementation passed all tests.'}`,
        webResearch.sources?.length ? `- **Web Sources:** ${webResearch.sources.join(', ')}` : ''
      ].filter(Boolean).join('\n') + '\n';
      writeRepoFile('LATEST_EVOLUTION.md', latestMd);

      if (plan.fromRoadmap) markRoadmapDone(plan.rawLine);

      console.log(`[EvoAgent v3] SUCCESS! Gen ${nextGen} (${plan.mode}: ${slug}) | Score: ${baselineEval.score} -> ${afterEval.score} via ${provider}`);
      return { success: true, generation: nextGen, mode: plan.mode, slug, scoreBefore: baselineEval.score, scoreAfter: afterEval.score };
    } catch (err) {
      lastError = err.message || String(err);
      console.warn(`[EvoAgent v3] Attempt ${attempt} error: ${lastError}`);
    }
  }

  throw new Error(`Evolution failed after ${MAX_RETRIES} attempts. Last error: ${lastError}`);
}

if (require.main === module) {
  evolve().catch(err => {
    console.error('[EvoAgent v3] Fatal:', err.message);
    process.exit(1);
  });
}

module.exports = { evolve };
