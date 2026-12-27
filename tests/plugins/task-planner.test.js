const assert = require('assert');
const plugin = require('../../plugins/task-planner');

module.exports = function runTests() {
  const res = plugin.run({
    tasks: [
      { title: 'Clean folder', priority: 'low' },
      { title: 'Submit MCA assignment', priority: 'high' },
      { title: 'Edit YT Short', priority: 'medium' }
    ]
  });
  assert.strictEqual(res.totalTasks, 3);
  assert.strictEqual(res.orderedPlan[0].title, 'Submit MCA assignment');
  assert.strictEqual(res.orderedPlan[2].priority, 'low');
};
