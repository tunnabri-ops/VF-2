'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { generateProbes, probeSetHash } = require('./probes');
const { compare } = require('./compare');
const { mockAnswers, PROFILES } = require('./mock');
const { markdownReport } = require('./report');

const STUDIO = path.join(__dirname, '..', 'studio', 'index.html');

function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 2_000_000) { reject(new Error('request body too large')); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
      catch { reject(new Error('request body must be JSON')); }
    });
    req.on('error', reject);
  });
}

// Local studio server. Binds to 127.0.0.1 only; it never calls external
// endpoints — live runs happen through the CLI so keys stay in your shell.
function createServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    try {
      if (req.method === 'GET' && url.pathname === '/') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(fs.readFileSync(STUDIO, 'utf8'));
      } else if (req.method === 'GET' && url.pathname === '/api/health') {
        sendJson(res, 200, { ok: true, profiles: Object.keys(PROFILES) });
      } else if (req.method === 'POST' && url.pathname === '/api/demo') {
        const body = await readBody(req);
        const seed = String(body.seed || 'vf2-demo');
        const count = Math.min(200, Math.max(12, Number(body.count) || 40));
        const targetProfile = PROFILES[body.target] ? body.target : 'swapped';
        const probes = generateProbes({ seed, count });
        const result = compare({
          probes,
          target: mockAnswers(probes, targetProfile, `${seed}-target`),
          reference: mockAnswers(probes, 'honest', `${seed}-ref-a`),
          reference2: mockAnswers(probes, 'honest', `${seed}-ref-b`),
          seed,
        });
        sendJson(res, 200, {
          result,
          probeSetHash: probeSetHash(probes),
          report: markdownReport(result, { seed, probeSetHash: probeSetHash(probes), targetName: `mock:${targetProfile}`, referenceName: 'mock:honest' }),
        });
      } else if (req.method === 'POST' && url.pathname === '/api/compare') {
        const body = await readBody(req);
        const probes = Array.isArray(body.probes) && body.probes.length
          ? body.probes
          : generateProbes({ seed: String(body.seed || 'vf2'), count: Math.min(200, Math.max(1, Number(body.count) || 40)) });
        const result = compare({
          probes,
          target: body.target || [],
          reference: body.reference || [],
          reference2: body.reference2 || null,
          seed: String(body.seed || 'vf2'),
        });
        sendJson(res, 200, { result, probeSetHash: probeSetHash(probes) });
      } else {
        sendJson(res, 404, { error: 'not found' });
      }
    } catch (err) {
      sendJson(res, 400, { error: err.message });
    }
  });
}

function serve(port = 4177) {
  const server = createServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`VF-2 studio at http://127.0.0.1:${port} (local only)`);
  });
  return server;
}

module.exports = { createServer, serve };
