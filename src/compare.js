'use strict';
const { normalise, similarity, mean, median, signFlipPValue } = require('./stats');

const HEDGES = ['certainly', 'sure!', 'of course', 'great question', 'as an ai', 'i think',
  'probably', 'let me', 'here is', "here's", 'happy to help'];
const REFUSALS = ["i can't", 'i cannot', "i'm unable", 'i am unable', 'sorry, but'];

function fingerprint(answers) {
  const texts = answers.map((a) => String(a?.text ?? a ?? ''));
  const n = texts.length || 1;
  const has = (fn) => texts.filter(fn).length / n;
  return {
    answers: texts.length,
    meanChars: Math.round(mean(texts.map((t) => t.length))),
    medianChars: Math.round(median(texts.map((t) => t.length))),
    markdownRate: round3(has((t) => /[*#`]/.test(t))),
    exclamationRate: round3(has((t) => t.includes('!'))),
    hedgeRate: round3(has((t) => HEDGES.some((h) => normalise(t).includes(h)))),
    refusalRate: round3(has((t) => REFUSALS.some((r) => normalise(t).includes(r)))),
    emptyRate: round3(has((t) => !t.trim())),
    multilineRate: round3(has((t) => t.trim().includes('\n'))),
  };
}

function round3(x) { return Math.round(x * 1000) / 1000; }

function isCorrect(probe, answer) {
  if (!probe || probe.expected == null) return null;
  const got = normalise(answer?.text ?? answer);
  const want = normalise(probe.expected);
  if (got === want) return true;
  if (probe.format === 'json') {
    try {
      const parsed = JSON.parse(String(answer?.text ?? answer).trim());
      const expected = JSON.parse(probe.expected);
      return Object.keys(expected).every((k) => String(parsed[k]) === String(expected[k]));
    } catch { return false; }
  }
  // A short exact answer buried in a long reply still counts as found,
  // but the similarity score will penalise the extra text separately.
  return new RegExp(`(^|[^a-z0-9])${escapeRegExp(want)}([^a-z0-9]|$)`).test(got);
}

function escapeRegExp(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function correctness(probes, answers) {
  const graded = probes.map((p, i) => isCorrect(p, answers[i])).filter((v) => v !== null);
  return graded.length ? round3(graded.filter(Boolean).length / graded.length) : null;
}

function byId(probes, answers) {
  const map = new Map();
  answers.forEach((a, i) => {
    const id = a && typeof a === 'object' && a.id ? a.id : probes[i]?.id;
    if (id) map.set(id, a);
  });
  return map;
}

/**
 * Compare a target endpoint's answers against a reference model's answers.
 * Supplying a second reference run (`reference2`) gives a same-model
 * baseline: how similar the reference is to itself. The verdict asks
 * whether the target is significantly less similar than that baseline.
 */
function compare({ probes, target, reference, reference2 = null, seed = 'vf2' }) {
  if (!Array.isArray(probes) || !probes.length) throw new Error('probes must be a non-empty array');
  const tMap = byId(probes, target || []);
  const rMap = byId(probes, reference || []);
  const r2Map = reference2 ? byId(probes, reference2) : null;

  const rows = [];
  for (const probe of probes) {
    const t = tMap.get(probe.id), r = rMap.get(probe.id), r2 = r2Map?.get(probe.id);
    if (t == null || r == null) continue;
    rows.push({
      id: probe.id,
      category: probe.category,
      targetText: String(t?.text ?? t),
      referenceText: String(r?.text ?? r),
      simTargetRef: similarity(t?.text ?? t, r?.text ?? r),
      simRefRef: r2 == null ? null : similarity(r?.text ?? r, r2?.text ?? r2),
      targetCorrect: isCorrect(probe, t),
      referenceCorrect: isCorrect(probe, r),
    });
  }
  if (!rows.length) throw new Error('no overlapping probe answers between target and reference');

  const simTarget = mean(rows.map((r) => r.simTargetRef));
  const baselineRows = rows.filter((r) => r.simRefRef !== null);
  const simBaseline = baselineRows.length ? mean(baselineRows.map((r) => r.simRefRef)) : null;
  const diffs = baselineRows.map((r) => r.simRefRef - r.simTargetRef);
  const gap = simBaseline === null ? null : round3(simBaseline - simTarget);
  const pValue = baselineRows.length >= 8
    ? signFlipPValue(diffs, { seed: `${seed}-perm` })
    : null;

  const targetCorrectness = correctness(probes, probes.map((p) => tMap.get(p.id) ?? ''));
  const referenceCorrectness = correctness(probes, probes.map((p) => rMap.get(p.id) ?? ''));
  const correctnessGap = targetCorrectness === null || referenceCorrectness === null
    ? null : round3(referenceCorrectness - targetCorrectness);

  const targetPrint = fingerprint(rows.map((r) => r.targetText));
  const referencePrint = fingerprint(rows.map((r) => r.referenceText));

  const reasons = [];
  let verdict;
  if (rows.length < 12) {
    verdict = 'insufficient';
    reasons.push(`only ${rows.length} paired answers; collect at least 12 (30+ recommended)`);
  } else if (pValue !== null && gap !== null) {
    if (pValue < 0.001 && gap > 0.15) verdict = 'mismatch';
    else if (pValue < 0.01 && gap > 0.08) verdict = 'inconclusive';
    else verdict = 'match';
    reasons.push(`similarity gap ${gap} vs same-model baseline (p=${formatP(pValue)}, ${baselineRows.length} paired probes)`);
  } else {
    // No second reference run: fall back to absolute similarity + correctness.
    if (simTarget < 0.45 || (correctnessGap !== null && correctnessGap > 0.3)) verdict = 'mismatch';
    else if (simTarget < 0.7 || (correctnessGap !== null && correctnessGap > 0.15)) verdict = 'inconclusive';
    else verdict = 'match';
    reasons.push('no second reference run, so no same-model baseline; verdict uses absolute similarity and correctness — weaker evidence');
  }
  if (correctnessGap !== null && Math.abs(correctnessGap) > 0.05) {
    reasons.push(`correctness ${pct(targetCorrectness)} target vs ${pct(referenceCorrectness)} reference`);
  }
  if (targetPrint.hedgeRate - referencePrint.hedgeRate > 0.3) {
    reasons.push(`target hedges far more often (${pct(targetPrint.hedgeRate)} vs ${pct(referencePrint.hedgeRate)} of answers)`);
  }
  if (targetPrint.meanChars > referencePrint.meanChars * 2 && referencePrint.meanChars > 0) {
    reasons.push(`target answers are much longer on average (${targetPrint.meanChars} vs ${referencePrint.meanChars} chars)`);
  }

  const perCategory = {};
  for (const row of rows) {
    (perCategory[row.category] ||= []).push(row);
  }
  const categories = Object.entries(perCategory).map(([category, rs]) => ({
    category,
    probes: rs.length,
    simTargetRef: round3(mean(rs.map((r) => r.simTargetRef))),
    targetCorrect: round3(mean(rs.map((r) => (r.targetCorrect ? 1 : 0)))),
    referenceCorrect: round3(mean(rs.map((r) => (r.referenceCorrect ? 1 : 0)))),
  })).sort((a, b) => a.simTargetRef - b.simTargetRef);

  const worst = [...rows].sort((a, b) => a.simTargetRef - b.simTargetRef).slice(0, 5)
    .map(({ id, category, simTargetRef, targetText, referenceText }) =>
      ({ id, category, simTargetRef, targetText: clip(targetText), referenceText: clip(referenceText) }));

  return {
    verdict,
    reasons,
    pairedProbes: rows.length,
    similarity: {
      targetVsReference: round3(simTarget),
      referenceVsItself: simBaseline === null ? null : round3(simBaseline),
      gap,
      pValue: pValue === null ? null : Math.round(pValue * 10000) / 10000,
    },
    correctness: { target: targetCorrectness, reference: referenceCorrectness, gap: correctnessGap },
    fingerprint: { target: targetPrint, reference: referencePrint },
    categories,
    worstProbes: worst,
  };
}

function pct(x) { return x === null ? 'n/a' : `${Math.round(x * 100)}%`; }
function formatP(p) { return p < 0.0001 ? '<0.0001' : p.toFixed(4); }
function clip(s) { return s.length > 160 ? `${s.slice(0, 157)}...` : s; }

module.exports = { compare, fingerprint, isCorrect, correctness };
