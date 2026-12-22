---
name: vf-2
description: Verify whether the model behind a third-party AI API matches the claimed reference model, using seeded probes and a statistical same-model baseline. Use when a user suspects a model swap, wants to check a reseller endpoint, or wants to compare recorded answer sets.
---

# VF-2

Check a target endpoint against a trusted reference with the same seeded
probes, sent twice to the reference for a same-model baseline.

## Commands

- `node src/cli.js demo [--target honest|sibling|swapped]` — offline demo.
- `node src/cli.js probes --seed S --count N --out probes.json` — probe set
  plus its SHA-256 commitment hash. Use a fresh seed per check.
- `node src/cli.js run --config config.json --seed S --count 60 --out run.json --md report.md`
  — live check. Keys come from the environment variables named in the
  config; never put a key in the config file, a report, or chat.
- `node src/cli.js compare --probes probes.json --target t.json --reference r.json [--reference2 r2.json]`
  — verdict from recorded answers.
- `node src/cli.js serve` — local studio (127.0.0.1 only).
- `node src/cli.js mcp` — MCP stdio server, offline tools only.

## Rules

- A mismatch is statistical evidence about behaviour, not proof of intent.
  Recommend a re-run with a fresh seed and 60+ probes before acting.
- Under 12 paired answers the verdict is `insufficient`; do not upgrade it.
- Without a second reference run, say the evidence is weaker.
- Never print, store, or commit API keys. The runner reads them from the
  environment and excludes them from every output.
