const assert = require('assert');
const plugin = require('../../plugins/text-analyzer');

module.exports = function runTests() {
  const res = plugin.run({ text: 'AI agents automate workflows. AI agents learn from tests and improve code.' });
  assert.ok(res.words >= 12, 'Should count words');
  assert.strictEqual(res.sentences, 2, 'Should count sentences');
  assert.ok(res.topKeywords.some(k => k.word === 'agents'), 'Should extract keyword');
};
