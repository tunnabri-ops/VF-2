'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { generateProbes, probeSetHash, CATEGORIES } = require('../src/probes');
const { similarity, signFlipPValue } = require('../src/stats');
const { compare, fingerprint, isCorrect } = require('../src/compare');
const { mockAnswers } = require('../src/mock');
const { runEndpoint } = require('../src/runner');
const { markdownReport } = require('../src/report');
const { createServer } = require('../src/server');
const { handle } = require('../src/mcp');

test('probe generation is deterministic per seed', () => {
  const a = generateProbes({ seed: 'alpha', count: 40 });
  const b = generateProbes({ seed: 'alpha', count: 40 });
  const c = generateProbes({ seed: 'beta', count: 40 });
  assert.deepEqual(a, b);
  assert.notDeepEqual(a.map((p) => p.prompt), c.map((p) => p.prompt));
  assert.equal(probeSetHash(a), probeSetHash(b));
  assert.match(probeSetHash(a), /^[0-9a-f]{64}$/);
});

test('probes cover every category with unique prompts and expected answers', () => {
  const probes = generateProbes({ seed: 'cover', count: 64 });
  assert.equal(new Set(probes.map((p) => p.prompt)).size, probes.length);
  for (const cat of CATEGORIES) assert.ok(probes.some((p) => p.category === cat), cat);
  for (const p of probes) assert.ok(p.expected !== undefined && p.expected !== '');
});

test('expected answers are actually correct', () => {
  const probes = generateProbes({ seed: 'check', count: 80 });
  for (const p of probes.filter((x) => x.category === 'arithmetic')) {
    const m = p.prompt.match(/What is (\d+) ([+\-*]) (\d+)\?/);
    const want = m[2] === '+' ? +m[1] + +m[3] : m[2] === '-' ? +m[1] - +m[3] : +m[1] * +m[3];
    assert.equal(p.expected, String(want));
  }
  for (const p of probes.filter((x) => x.category === 'strict_json')) {
    const parsed = JSON.parse(p.expected);
    assert.deepEqual(Object.keys(parsed).sort(), ['age', 'city', 'name']);
  }
});

test('invalid probe options are rejected', () => {
  assert.throws(() => generateProbes({ count: 0 }), /count/);
  assert.throws(() => generateProbes({ categories: ['nope'] }), /categories/);
});

test('similarity: identical 1, unrelated low, near-duplicate high', () => {
  assert.equal(similarity('42', '42'), 1);
  assert.equal(similarity('', ''), 1);
  assert.ok(similarity('the answer is 42', 'completely different words here') < 0.4);
  assert.ok(similarity('Answer: 42', '42') > similarity('Sure! I think it is 42. Let me know!', '42'));
});

test('sign-flip test separates real gaps from noise', () => {
  assert.ok(signFlipPValue(Array(30).fill(0.3), { seed: 't' }) < 0.001);
  assert.equal(signFlipPValue(Array(30).fill(-0.1), { seed: 't' }), 1);
  const noise = Array.from({ length: 30 }, (_, i) => (i % 2 ? 0.05 : -0.05));
  assert.ok(signFlipPValue(noise, { seed: 't' }) > 0.2);
});

test('honest target matches the reference', () => {
  const probes = generateProbes({ seed: 'demo', count: 40 });
  const result = compare({
    probes,
    target: mockAnswers(probes, 'honest', 't'),
    reference: mockAnswers(probes, 'honest', 'r-a'),
    reference2: mockAnswers(probes, 'honest', 'r-b'),
    seed: 'demo',
  });
  assert.equal(result.verdict, 'match');
  assert.ok(result.similarity.targetVsReference > 0.9);
});

test('swapped target is caught as mismatch', () => {
  const probes = generateProbes({ seed: 'demo', count: 40 });
  const result = compare({
    probes,
    target: mockAnswers(probes, 'swapped', 't'),
    reference: mockAnswers(probes, 'honest', 'r-a'),
    reference2: mockAnswers(probes, 'honest', 'r-b'),
    seed: 'demo',
  });
  assert.equal(result.verdict, 'mismatch');
  assert.ok(result.similarity.gap > 0.15);
  assert.ok(result.similarity.pValue < 0.001);
  assert.ok(result.correctness.target < result.correctness.reference);
  assert.ok(result.reasons.length >= 2);
});

test('sibling model differs in style but stays capable', () => {
  const probes = generateProbes({ seed: 'demo', count: 40 });
  const result = compare({
    probes,
    target: mockAnswers(probes, 'sibling', 't'),
    reference: mockAnswers(probes, 'honest', 'r-a'),
    reference2: mockAnswers(probes, 'honest', 'r-b'),
    seed: 'demo',
  });
  assert.notEqual(result.verdict, 'match');
  assert.ok(result.correctness.target > 0.85);
});

test('too few answers gives insufficient, not a verdict', () => {
  const probes = generateProbes({ seed: 'small', count: 6 });
  const result = compare({
    probes,
    target: mockAnswers(probes, 'swapped', 't'),
    reference: mockAnswers(probes, 'honest', 'r'),
  });
  assert.equal(result.verdict, 'insufficient');
});

test('compare works without a second reference run, labelled weaker', () => {
  const probes = generateProbes({ seed: 'demo', count: 40 });
  const result = compare({
    probes,
    target: mockAnswers(probes, 'swapped', 't'),
    reference: mockAnswers(probes, 'honest', 'r'),
  });
  assert.equal(result.verdict, 'mismatch');
  assert.equal(result.similarity.referenceVsItself, null);
  assert.ok(result.reasons.some((r) => r.includes('weaker evidence')));
});

test('correctness grading handles JSON and buried answers', () => {
  const jsonProbe = { id: 'p1', category: 'strict_json', format: 'json', expected: '{"name":"Mira","city":"Osaka","age":30}' };
  assert.equal(isCorrect(jsonProbe, { text: '{"age":30,"name":"Mira","city":"Osaka"}' }), true);
  assert.equal(isCorrect(jsonProbe, { text: 'not json' }), false);
  const numProbe = { id: 'p2', category: 'arithmetic', expected: '42' };
  assert.equal(isCorrect(numProbe, { text: 'The answer is 42.' }), true);
  assert.equal(isCorrect(numProbe, { text: '420' }), false);
});

test('fingerprint measures style signals', () => {
  const fp = fingerprint([
    { text: '42' },
    { text: 'Sure! I think it is **42**!\nLet me know!' },
    { text: '' },
  ]);
  assert.equal(fp.answers, 3);
  assert.ok(fp.hedgeRate > 0.3);
  assert.ok(fp.markdownRate > 0.3);
  assert.ok(fp.emptyRate > 0.3);
});

test('runner calls an OpenAI-compatible endpoint and records answers', async () => {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const parsed = JSON.parse(body);
      seen.push({ auth: req.headers.authorization, temperature: parsed.temperature, model: parsed.model });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        model: parsed.model,
        choices: [{ message: { content: '42' } }],
        usage: { total_tokens: 9 },
      }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  process.env.VF2_TEST_KEY = 'test-key-not-a-secret';
  try {
    const probes = generateProbes({ seed: 'run', count: 5 });
    const { answers, errors } = await runEndpoint({
      name: 'local-test',
      baseUrl: `http://127.0.0.1:${server.address().port}/v1`,
      model: 'some-model',
      apiKeyEnv: 'VF2_TEST_KEY',
    }, probes);
    assert.equal(errors.length, 0);
    assert.equal(answers.length, 5);
    assert.ok(answers.every((a) => a.text === '42' && a.reportedModel === 'some-model'));
    assert.ok(seen.every((s) => s.auth === 'Bearer test-key-not-a-secret' && s.temperature === 0));
  } finally {
    delete process.env.VF2_TEST_KEY;
    server.close();
  }
});

test('runner refuses a missing key env var and bad URLs', async () => {
  const probes = generateProbes({ seed: 'run', count: 2 });
  const { errors } = await runEndpoint(
    { name: 'x', baseUrl: 'https://example.invalid/v1', model: 'm', apiKeyEnv: 'VF2_MISSING_KEY_XYZ' },
    probes,
  );
  assert.equal(errors.length, 2);
  assert.match(errors[0].error, /VF2_MISSING_KEY_XYZ/);
});

test('markdown report contains verdict, numbers and caveat', () => {
  const probes = generateProbes({ seed: 'demo', count: 40 });
  const result = compare({
    probes,
    target: mockAnswers(probes, 'swapped', 't'),
    reference: mockAnswers(probes, 'honest', 'r-a'),
    reference2: mockAnswers(probes, 'honest', 'r-b'),
  });
  const md = markdownReport(result, { seed: 'demo', probeSetHash: probeSetHash(probes) });
  assert.match(md, /MISMATCH/);
  assert.match(md, /Probe set SHA-256/);
  assert.match(md, /not proof of intent/);
  assert.ok(!md.includes('Bearer'));
});

test('studio API serves health, demo and compare', async () => {
  const server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const health = await (await fetch(`${base}/api/health`)).json();
    assert.equal(health.ok, true);
    const demo = await (await fetch(`${base}/api/demo`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ target: 'swapped', seed: 'api', count: 40 }),
    })).json();
    assert.equal(demo.result.verdict, 'mismatch');
    assert.match(demo.probeSetHash, /^[0-9a-f]{64}$/);
    const home = await (await fetch(`${base}/`)).text();
    assert.match(home, /VF-2 studio/);
  } finally {
    server.close();
  }
});

test('MCP handler lists tools and runs the demo', () => {
  const list = handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  assert.equal(list.result.tools.length, 4);
  const call = handle({
    jsonrpc: '2.0', id: 2, method: 'tools/call',
    params: { name: 'demo_verdict', arguments: { target: 'honest', seed: 'mcp', count: 40 } },
  });
  const value = JSON.parse(call.result.content[0].text);
  assert.equal(value.verdict, 'match');
  const bad = handle({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'nope', arguments: {} } });
  assert.equal(bad.result.isError, true);
});
