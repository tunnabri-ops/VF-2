'use strict';
const { mulberry32, seedToInt } = require('./probes');

function normalise(text) {
  return String(text ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function tokens(text) {
  return normalise(text).split(/[^a-z0-9]+/).filter(Boolean);
}

function trigrams(text) {
  const s = `  ${normalise(text)}  `;
  const out = new Map();
  for (let i = 0; i + 3 <= s.length; i++) {
    const g = s.slice(i, i + 3);
    out.set(g, (out.get(g) || 0) + 1);
  }
  return out;
}

function cosine(a, b) {
  let dot = 0, na = 0, nb = 0;
  for (const [k, v] of a) { na += v * v; if (b.has(k)) dot += v * b.get(k); }
  for (const v of b.values()) nb += v * v;
  if (!na || !nb) return 0;
  return dot / Math.sqrt(na * nb);
}

// Similarity in [0, 1]: exact match short-circuits, otherwise a blend of
// character-trigram cosine and token overlap. Deterministic, no embeddings.
function similarity(a, b) {
  const na = normalise(a), nb = normalise(b);
  if (!na && !nb) return 1;
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const tri = cosine(trigrams(na), trigrams(nb));
  const ta = new Set(tokens(na)), tb = new Set(tokens(nb));
  const shared = [...ta].filter((t) => tb.has(t)).length;
  const jaccard = ta.size + tb.size - shared ? shared / (ta.size + tb.size - shared) : 0;
  return Math.round((0.7 * tri + 0.3 * jaccard) * 10000) / 10000;
}

function mean(xs) { return xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0; }

function median(xs) {
  if (!xs.length) return 0;
  const sorted = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// One-sided paired sign-flip permutation test: is the mean of `diffs`
// larger than chance sign assignment would produce? Seeded, reproducible.
function signFlipPValue(diffs, { rounds = 10000, seed = 'vf2-perm' } = {}) {
  if (!diffs.length) return 1;
  const observed = mean(diffs);
  if (observed <= 0) return 1;
  const rng = mulberry32(seedToInt(seed));
  let extreme = 0;
  for (let r = 0; r < rounds; r++) {
    let sum = 0;
    for (const d of diffs) sum += rng() < 0.5 ? d : -d;
    if (sum / diffs.length >= observed) extreme++;
  }
  return (extreme + 1) / (rounds + 1);
}

module.exports = { normalise, tokens, similarity, mean, median, signFlipPValue };
