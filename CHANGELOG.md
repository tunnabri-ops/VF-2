# Changelog

## 1.0.0

- Seeded probe generation across eight categories, every probe with a known
  correct answer, plus a SHA-256 commitment hash for the set.
- Statistical comparison against a same-model baseline: similarity gap,
  paired sign-flip permutation test, exact correctness grading, style
  fingerprint, per-category breakdown and least-similar answers.
- CLI: `demo` (simulated honest/sibling/swapped models, offline), `probes`,
  `run` (any OpenAI-compatible endpoint, keys from environment only),
  `compare` (recorded answers), `serve` (local studio), `mcp` (stdio server).
- Markdown reports; mismatch verdict exits with code 2 for CI gating.
