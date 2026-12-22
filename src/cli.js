#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const { generateProbes, probeSetHash, CATEGORIES } = require('./probes');
const { compare } = require('./compare');
const { mockAnswers, PROFILES } = require('./mock');
const { runEndpoint } = require('./runner');
const { markdownReport, VERDICT_TEXT } = require('./report');
const { serve } = require('./server');
const { serveMcp } = require('./mcp');

const HELP = `VF-2 — is the model behind that API the one you are paying for?

Usage:
  vf2 demo [--target honest|sibling|swapped] [--seed S] [--count N] [--md]
      Offline demo with simulated models. No API key needed.
  vf2 probes [--seed S] [--count N] [--out probes.json]
      Generate a seeded probe set and print its commitment hash.
  vf2 run --config config.json [--seed S] [--count N] [--out run.json] [--md report.md]
      Call the target and reference endpoints in the config (OpenAI-compatible),
      twice for the reference, and print the verdict. Keys come from the
      environment variables named in the config; they are never stored.
  vf2 compare --probes probes.json --target answers.json --reference answers.json
              [--reference2 answers.json] [--md report.md]
      Verdict from recorded answers, no network.
  vf2 serve [--port 4177]     Local studio on 127.0.0.1.
  vf2 mcp                     MCP stdio server (offline tools only).

Probe categories: ${CATEGORIES.join(', ')}
`;

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) args[key] = argv[++i];
      else args[key] = true;
    } else args._.push(a);
  }
  return args;
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function printResult(result, meta, args) {
  if (args.md) {
    const md = markdownReport(result, meta);
    if (typeof args.md === 'string') {
      fs.writeFileSync(args.md, md);
      console.log(`report written to ${args.md}`);
    } else {
      console.log(md);
      return;
    }
  }
  console.log(VERDICT_TEXT[result.verdict]);
  for (const reason of result.reasons) console.log(`  - ${reason}`);
  console.log(`  similarity target/reference ${result.similarity.targetVsReference}` +
    `, reference/itself ${result.similarity.referenceVsItself ?? 'n/a'}` +
    `, correctness target ${result.correctness.target}, reference ${result.correctness.reference}`);
}

async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const command = args._[0] || 'help';
  const seed = String(args.seed || 'vf2-demo');
  const count = Number(args.count) || 40;

  if (command === 'help' || args.help) { console.log(HELP); return; }

  if (command === 'demo') {
    const target = PROFILES[args.target] ? args.target : 'swapped';
    const probes = generateProbes({ seed, count });
    const result = compare({
      probes,
      target: mockAnswers(probes, target, `${seed}-target`),
      reference: mockAnswers(probes, 'honest', `${seed}-ref-a`),
      reference2: mockAnswers(probes, 'honest', `${seed}-ref-b`),
      seed,
    });
    console.log(`demo: mock:${target} vs mock:honest, ${count} probes, seed "${seed}"`);
    console.log(`probe set SHA-256: ${probeSetHash(probes)}`);
    printResult(result, { seed, probeSetHash: probeSetHash(probes), targetName: `mock:${target}`, referenceName: 'mock:honest' }, args);
    return;
  }

  if (command === 'probes') {
    const probes = generateProbes({ seed, count });
    const payload = { seed, probeSetHash: probeSetHash(probes), probes };
    if (args.out) {
      fs.writeFileSync(args.out, JSON.stringify(payload, null, 2));
      console.log(`${probes.length} probes written to ${args.out}`);
      console.log(`probe set SHA-256: ${payload.probeSetHash}`);
    } else {
      console.log(JSON.stringify(payload, null, 2));
    }
    return;
  }

  if (command === 'run') {
    if (!args.config) throw new Error('run needs --config config.json (see examples/config.example.json)');
    const config = readJson(args.config);
    if (!config.target || !config.reference) throw new Error('config needs "target" and "reference" endpoints');
    const probes = generateProbes({ seed, count });
    const hash = probeSetHash(probes);
    console.log(`probe set SHA-256: ${hash} (${probes.length} probes, seed "${seed}")`);
    console.log(`calling target "${config.target.name || config.target.model}"...`);
    const targetRun = await runEndpoint(config.target, probes);
    console.log(`calling reference "${config.reference.name || config.reference.model}" (twice for the baseline)...`);
    const refRun = await runEndpoint(config.reference, probes);
    const ref2Run = await runEndpoint(config.reference, probes);
    for (const [label, run] of [['target', targetRun], ['reference', refRun], ['reference2', ref2Run]]) {
      if (run.errors.length) console.log(`warning: ${label} had ${run.errors.length} failed calls`);
    }
    const result = compare({
      probes,
      target: targetRun.answers,
      reference: refRun.answers,
      reference2: ref2Run.answers,
      seed,
    });
    const meta = {
      seed, probeSetHash: hash,
      targetName: `${config.target.name || ''} (${config.target.model})`.trim(),
      referenceName: `${config.reference.name || ''} (${config.reference.model})`.trim(),
      generatedAt: new Date().toISOString(),
    };
    if (args.out) {
      fs.writeFileSync(args.out, JSON.stringify({
        meta, probes,
        target: targetRun.answers, reference: refRun.answers, reference2: ref2Run.answers,
        result,
      }, null, 2));
      console.log(`recorded answers written to ${args.out}`);
    }
    printResult(result, meta, args);
    if (result.verdict === 'mismatch') process.exitCode = 2;
    return;
  }

  if (command === 'compare') {
    if (!args.probes || !args.target || !args.reference) {
      throw new Error('compare needs --probes, --target and --reference files');
    }
    const probeFile = readJson(args.probes);
    const probes = Array.isArray(probeFile) ? probeFile : probeFile.probes;
    const answers = (file) => {
      const data = readJson(file);
      return Array.isArray(data) ? data : data.answers;
    };
    const result = compare({
      probes,
      target: answers(args.target),
      reference: answers(args.reference),
      reference2: args.reference2 ? answers(args.reference2) : null,
      seed,
    });
    printResult(result, { seed, probeSetHash: probeSetHash(probes) }, args);
    if (result.verdict === 'mismatch') process.exitCode = 2;
    return;
  }

  if (command === 'serve') { serve(Number(args.port) || 4177); return; }
  if (command === 'mcp') { serveMcp(); return; }

  console.error(`unknown command "${command}"\n`);
  console.log(HELP);
  process.exitCode = 1;
}

if (require.main === module) {
  main().catch((err) => { console.error(`error: ${err.message}`); process.exitCode = 1; });
}

module.exports = { main, parseArgs };
