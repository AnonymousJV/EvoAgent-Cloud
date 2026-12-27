/**
 * Safety & Self-Preservation Guardrail
 * Blocks dangerous code patterns and protects core workflow/safety files
 * so autonomous evolution loops never break or compromise the repository.
 */
const path = require('path');

const PROTECTED_FILES = [
  '.github/workflows/evolve.yml',
  'src/safety-guard.js',
  'src/evolve.js',
  'src/llm-router.js',
  'tests/eval.js'
];

const FORBIDDEN_CODE_PATTERNS = [
  { regex: /\bchild_process\b/, reason: 'Direct shell/process spawning is blocked in evolved plugins' },
  { regex: /\bprocess\.env\b/, reason: 'Reading environment secrets is blocked in evolved plugins' },
  { regex: /\bfs\.(rm|unlink|rmdir|writeFile|appendFile)/, reason: 'Destructive/arbitrary filesystem writes are blocked in evolved plugins' },
  { regex: /\beval\s*\(/, reason: 'Dynamic eval() is blocked for safety' },
  { regex: /\bnew\s+Function\s*\(/, reason: 'Dynamic Function constructor is blocked for safety' }
];

function isProtectedFile(relPath) {
  const norm = String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
  return PROTECTED_FILES.includes(norm);
}

function validateGeneratedCode(code, relPath = '') {
  const issues = [];
  if (relPath && isProtectedFile(relPath)) {
    issues.push(`Cannot modify protected system file: ${relPath}`);
  }
  const src = String(code || '');
  if (!src.trim()) issues.push('Generated code is empty');
  if (src.length > 25000) issues.push('Generated file exceeds 25KB safety cap');

  for (const rule of FORBIDDEN_CODE_PATTERNS) {
    if (rule.regex.test(src)) {
      issues.push(rule.reason);
    }
  }
  return { safe: issues.length === 0, issues };
}

module.exports = {
  PROTECTED_FILES,
  isProtectedFile,
  validateGeneratedCode
};
