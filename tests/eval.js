/**
 * Automated Evaluation & Scoring Suite
 * Runs every plugin test under tests/plugins/*.test.js and computes an evolution score.
 */
const fs = require('fs');
const path = require('path');

const PLUGINS_DIR = path.resolve(__dirname, '..', 'plugins');
const TESTS_DIR = path.resolve(__dirname, 'plugins');

function runEvaluation() {
  const start = Date.now();
  const pluginFiles = fs.existsSync(PLUGINS_DIR)
    ? fs.readdirSync(PLUGINS_DIR).filter(f => f.endsWith('.js')).sort()
    : [];
  const testFiles = fs.existsSync(TESTS_DIR)
    ? fs.readdirSync(TESTS_DIR).filter(f => f.endsWith('.test.js')).sort()
    : [];

  let passed = 0;
  let failed = 0;
  const results = [];

  for (const tf of testFiles) {
    const full = path.join(TESTS_DIR, tf);
    // Clear require cache so updated plugins re-evaluate cleanly in the same process
    for (const k of Object.keys(require.cache)) {
      if (k.startsWith(PLUGINS_DIR) || k.startsWith(TESTS_DIR)) delete require.cache[k];
    }
    try {
      const fn = require(full);
      if (typeof fn !== 'function') throw new Error('Test file must export a function');
      fn();
      passed++;
      results.push({ test: tf, status: 'passed' });
    } catch (err) {
      failed++;
      results.push({ test: tf, status: 'failed', error: err.message });
    }
  }

  const passRate = testFiles.length > 0 ? passed / testFiles.length : 0;
  // Score rewards verified plugins with passing tests (0 if any test fails)
  const score = failed === 0 ? Math.round(passRate * 100 + pluginFiles.length * 10) : 0;

  return {
    timestamp: new Date().toISOString(),
    durationMs: Date.now() - start,
    pluginCount: pluginFiles.length,
    testCount: testFiles.length,
    passed,
    failed,
    score,
    results
  };
}

if (require.main === module) {
  const report = runEvaluation();
  console.log(JSON.stringify(report, null, 2));
  if (report.failed > 0) process.exit(1);
}

module.exports = { runEvaluation };
