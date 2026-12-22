# VF-2

**Is the model behind that API the one you are paying for?**

Third-party endpoints sometimes quietly serve a cheaper model under a
premium name. VF-2 checks: it sends the same seeded probe set to the target
endpoint and to a reference (the model maker's own API, or a local model you
trust), twice to the reference to measure how similar the reference is to
itself, then asks statistically whether the target is less similar than that
same-model baseline.

Zero dependencies. Node 18+. No account, no chain, nothing leaves your
machine except the API calls you configure.

Inspired by [kyronelabs/kyrone](https://github.com/kyronelabs/kyrone).

## Quick start

```sh
node src/cli.js demo                    # offline demo, simulated models
node src/cli.js demo --target honest    # the real model: MATCH
node src/cli.js demo --target sibling   # different but capable: MISMATCH, high correctness
node src/cli.js serve                   # local studio on http://127.0.0.1:4177
npm test                                # 18 tests
```

Demo output (swapped stand-in vs honest reference, 40 probes):

```
MISMATCH — target answers are not consistent with the reference model
  - similarity gap 0.815 vs same-model baseline (p=<0.0001, 40 paired probes)
  - correctness 43% target vs 95% reference
  - target hedges far more often (100% vs 0% of answers)
```

## Checking a real endpoint

Copy `examples/config.example.json`, point `target` at the endpoint you are
checking and `reference` at the maker's own API (or a local
[Ollama](https://ollama.com) at `http://127.0.0.1:11434/v1`). Keys are read
from the environment variables named in the config — never stored, logged,
or written into reports.

```sh
export VF2_TARGET_KEY=...        # your key, in your shell only
node src/cli.js run --config config.json --seed my-check-1 --count 60 \
  --out run.json --md report.md
```

Exit code is `2` on a mismatch verdict, so it can gate a CI job or a cron
watch. `run.json` records every answer, so anyone can re-derive the verdict
offline:

```sh
node src/cli.js probes --seed my-check-1 --count 60 --out probes.json
node src/cli.js compare --probes probes.json --target t.json --reference r.json --reference2 r2.json
```

## How it works

- **Probes.** Eight categories (arithmetic, counting, sequences, strict
  JSON, sorting, logic, code output, format-following), generated from a
  seed. Every probe has a known correct answer, so correctness is graded
  exactly, not judged by another model. The probe set's SHA-256 is printed
  before any call: commit to the hash first, reveal the seed later, and
  nobody can claim the test was swapped after the fact. Use a fresh seed
  for each check so a provider cannot train on your set.
- **Calls.** Temperature 0, fixed token cap, same prompts to target and
  reference. Any OpenAI-compatible `/chat/completions` endpoint works.
- **Similarity.** Exact match, character-trigram cosine and token overlap,
  blended into a 0–1 score. Deterministic; no embeddings, no judge model.
- **Verdict.** Paired sign-flip permutation test (10,000 seeded rounds) on
  `sim(reference, reference) − sim(target, reference)`:
  `match`, `inconclusive`, `mismatch`, or `insufficient` under 12 paired
  answers. Without a second reference run the verdict falls back to
  absolute similarity and correctness, and says so — weaker evidence.
- **Fingerprint.** Answer length, markdown, hedging, refusal and empty
  rates for both sides. A cheap stand-in usually gives itself away in style
  before it fails a maths probe.

## Reading a verdict

A mismatch means the target's behaviour on this probe set is not consistent
with the reference. It is statistical evidence, not proof of intent: a
provider may route to a different quantisation, a fine-tune, or a newer
snapshot. The `sibling` demo shows the shape of that case — mismatch
verdict, correctness still high. Re-run with a fresh seed and more probes
(60+ recommended) before confronting a provider or switching.

## Limits, stated plainly

- Probes are short and deterministic by design. They catch model swaps and
  heavy quantisation; they do not measure long-form quality, tool use, or
  safety behaviour.
- Similarity is surface-level. Two different models that both answer tersely
  and correctly will look alike on easy probes; harder seeds and more
  probes sharpen the test, they do not make it proof.
- The reference is only as trustworthy as where you point it. If both
  endpoints are the same reseller, VF-2 can only tell you they agree.
- The studio is API-tested locally; it has not been visually tested in a
  real browser.

## MCP

`node src/cli.js mcp` starts a stdio MCP server with four offline tools
(`generate_probes`, `compare_answers`, `fingerprint_answers`,
`demo_verdict`). It never calls external endpoints or touches keys, so an
agent can analyse recorded answers safely.

## Layout

```
src/probes.js    seeded probe generation + commitment hash
src/stats.js     similarity + sign-flip permutation test
src/compare.js   verdict, correctness, style fingerprint
src/runner.js    OpenAI-compatible endpoint calls (keys from env only)
src/mock.js      simulated honest / sibling / swapped models for the demo
src/report.js    Markdown report
src/server.js    local studio server (127.0.0.1 only)
src/mcp.js       MCP stdio server
src/cli.js       demo / probes / run / compare / serve / mcp
studio/          studio page
tests/           node --test suite
examples/        config example
```

MIT licensed. See `SKILL.md` for agent usage notes.
