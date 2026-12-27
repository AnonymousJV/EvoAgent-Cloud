const http = require('http');
const fs = require('fs');
const path = require('path');
const { listPlugins, readRepoFile, REPO_ROOT } = require('../src/file-tools');
const { runEvaluation } = require('../tests/eval');

const PORT = Number(process.env.PORT || 7860);

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data, null, 2));
}

function createDashboardServer() {
  return http.createServer((req, res) => {
    const urlObj = new URL(req.url, 'http://localhost');
    if (req.method === 'GET' && urlObj.pathname === '/api/state') {
      const evoLog = JSON.parse(readRepoFile('memory/evolution_log.json') || '{"currentGeneration":0,"history":[]}');
      const knowledge = JSON.parse(readRepoFile('memory/knowledge.json') || '{"entries":[]}');
      const evalReport = runEvaluation();
      const plugins = listPlugins().map(f => {
        const mod = require(path.join(REPO_ROOT, 'plugins', f));
        return { file: f, name: mod.name, version: mod.version, description: mod.description };
      });
      return sendJson(res, 200, { evoLog, knowledge, evalReport, plugins });
    }

    if (req.method === 'POST' && urlObj.pathname === '/api/run-plugin') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', () => {
        try {
          const { name, input } = JSON.parse(body || '{}');
          const safe = String(name || '').replace(/[^a-z0-9-]/gi, '');
          const mod = require(path.join(REPO_ROOT, 'plugins', `${safe}.js`));
          const output = mod.run(input);
          return sendJson(res, 200, { plugin: safe, output });
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      });
      return;
    }

    const htmlPath = path.join(__dirname, 'index.html');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    fs.createReadStream(htmlPath).pipe(res);
  });
}

if (require.main === module) {
  createDashboardServer().listen(PORT, '0.0.0.0', () => {
    console.log(`EvoAgent Cloud Dashboard running at http://localhost:${PORT}`);
  });
}

module.exports = { createDashboardServer };
