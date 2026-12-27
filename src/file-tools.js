const fs = require('fs');
const path = require('path');
const { isProtectedFile } = require('./safety-guard');

const REPO_ROOT = path.resolve(__dirname, '..');

function resolveSafeRepoPath(relPath) {
  const resolved = path.resolve(REPO_ROOT, relPath);
  if (!resolved.startsWith(REPO_ROOT)) {
    throw new Error(`Path traversal blocked: ${relPath}`);
  }
  return resolved;
}

function readRepoFile(relPath) {
  const full = resolveSafeRepoPath(relPath);
  if (!fs.existsSync(full)) return null;
  return fs.readFileSync(full, 'utf8');
}

function writeRepoFile(relPath, content) {
  if (isProtectedFile(relPath)) {
    throw new Error(`Write blocked: ${relPath} is a protected core file.`);
  }
  const full = resolveSafeRepoPath(relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
  return full;
}

function listPlugins() {
  const dir = path.join(REPO_ROOT, 'plugins');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(f => f.endsWith('.js')).sort();
}

module.exports = {
  REPO_ROOT,
  resolveSafeRepoPath,
  readRepoFile,
  writeRepoFile,
  listPlugins
};
