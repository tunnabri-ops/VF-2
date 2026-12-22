'use strict';
const readline = require('node:readline');
const { generateProbes, probeSetHash } = require('./probes');
const { compare, fingerprint } = require('./compare');
const { mockAnswers } = require('./mock');

// Minimal MCP stdio server (JSON-RPC 2.0, newline-delimited). Read-only and
// offline: it generates probes and compares recorded answers, but never
// calls an external endpoint or touches API keys.
const TOOLS = [
  {
    name: 'generate_probes',
    description: 'Generate a deterministic seeded probe set for model verification, with its SHA-256 commitment hash.',
    inputSchema: {
      type: 'object',
      properties: {
        seed: { type: 'string' },
        count: { type: 'integer', minimum: 1, maximum: 200 },
      },
    },
  },
  {
    name: 'compare_answers',
    description: 'Compare recorded target answers against reference answers (and an optional second reference run) and return a match/inconclusive/mismatch verdict.',
    inputSchema: {
      type: 'object',
      required: ['probes', 'target', 'reference'],
      properties: {
        probes: { type: 'array' },
        target: { type: 'array' },
        reference: { type: 'array' },
        reference2: { type: 'array' },
        seed: { type: 'string' },
      },
    },
  },
  {
    name: 'fingerprint_answers',
    description: 'Style fingerprint of a list of answers: length, markdown, hedging, refusal and empty rates.',
    inputSchema: {
      type: 'object',
      required: ['answers'],
      properties: { answers: { type: 'array' } },
    },
  },
  {
    name: 'demo_verdict',
    description: 'Run the offline demo: a simulated swapped model checked against a simulated honest reference.',
    inputSchema: {
      type: 'object',
      properties: {
        target: { type: 'string', enum: ['honest', 'sibling', 'swapped'] },
        seed: { type: 'string' },
        count: { type: 'integer', minimum: 12, maximum: 200 },
      },
    },
  },
];

function callTool(name, args = {}) {
  if (name === 'generate_probes') {
    const probes = generateProbes({ seed: args.seed || 'vf2', count: args.count || 40 });
    return { probes, probeSetHash: probeSetHash(probes) };
  }
  if (name === 'compare_answers') {
    return compare({ probes: args.probes, target: args.target, reference: args.reference, reference2: args.reference2 || null, seed: args.seed || 'vf2' });
  }
  if (name === 'fingerprint_answers') return fingerprint(args.answers || []);
  if (name === 'demo_verdict') {
    const seed = args.seed || 'vf2-demo';
    const probes = generateProbes({ seed, count: args.count || 40 });
    return compare({
      probes,
      target: mockAnswers(probes, args.target || 'swapped', `${seed}-target`),
      reference: mockAnswers(probes, 'honest', `${seed}-ref-a`),
      reference2: mockAnswers(probes, 'honest', `${seed}-ref-b`),
      seed,
    });
  }
  throw new Error(`unknown tool ${name}`);
}

function handle(message) {
  const { id, method, params } = message;
  if (method === 'initialize') {
    return { jsonrpc: '2.0', id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'vf-2', version: '1.0.0' } } };
  }
  if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
  if (method === 'tools/call') {
    try {
      const value = callTool(params.name, params.arguments || {});
      return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] } };
    } catch (err) {
      return { jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: err.message }] } };
    }
  }
  if (id === undefined) return null; // notification
  return { jsonrpc: '2.0', id, error: { code: -32601, message: `method not found: ${method}` } };
}

function serveMcp(input = process.stdin, output = process.stdout) {
  const rl = readline.createInterface({ input });
  rl.on('line', (line) => {
    if (!line.trim()) return;
    let message;
    try { message = JSON.parse(line); } catch { return; }
    const response = handle(message);
    if (response) output.write(`${JSON.stringify(response)}\n`);
  });
}

module.exports = { TOOLS, callTool, handle, serveMcp };
