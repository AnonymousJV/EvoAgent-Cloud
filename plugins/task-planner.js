/**
 * Gen 0 Starter Plugin: Priority Task Planner
 * Sorts tasks by urgency/priority and builds a clean daily action plan.
 */
module.exports = {
  name: 'task-planner',
  version: '1.0.0',
  description: 'Prioritizes a list of tasks into a structured action schedule.',
  run(input) {
    const tasks = Array.isArray(input?.tasks) ? input.tasks : [];
    const weight = { high: 3, medium: 2, low: 1 };
    const sorted = [...tasks].sort((a, b) => {
      const wa = weight[String(a.priority || 'medium').toLowerCase()] || 2;
      const wb = weight[String(b.priority || 'medium').toLowerCase()] || 2;
      return wb - wa;
    });
    return {
      totalTasks: sorted.length,
      orderedPlan: sorted.map((t, i) => ({
        order: i + 1,
        title: String(t.title || 'Untitled task'),
        priority: String(t.priority || 'medium').toLowerCase()
      }))
    };
  }
};
