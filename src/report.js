'use strict';

const VERDICT_TEXT = {
  match: 'MATCH — target answers are consistent with the reference model',
  inconclusive: 'INCONCLUSIVE — target differs more than the same-model baseline, but not decisively',
  mismatch: 'MISMATCH — target answers are not consistent with the reference model',
  insufficient: 'INSUFFICIENT DATA — too few paired answers for a verdict',
};

function pct(x) { return x === null || x === undefined ? 'n/a' : `${Math.round(x * 100)}%`; }

function markdownReport(result, meta = {}) {
  const lines = [];
  lines.push('# VF-2 model verification report');
  lines.push('');
  if (meta.targetName) lines.push(`- Target: ${meta.targetName}`);
  if (meta.referenceName) lines.push(`- Reference: ${meta.referenceName}`);
  if (meta.seed) lines.push(`- Probe seed: \`${meta.seed}\``);
  if (meta.probeSetHash) lines.push(`- Probe set SHA-256: \`${meta.probeSetHash}\``);
  if (meta.generatedAt) lines.push(`- Generated: ${meta.generatedAt}`);
  lines.push('');
  lines.push(`## Verdict: ${VERDICT_TEXT[result.verdict] || result.verdict}`);
  lines.push('');
  for (const reason of result.reasons) lines.push(`- ${reason}`);
  lines.push('');
  lines.push('## Numbers');
  lines.push('');
  lines.push(`- Paired probes: ${result.pairedProbes}`);
  lines.push(`- Similarity target vs reference: ${result.similarity.targetVsReference}`);
  lines.push(`- Similarity reference vs itself (baseline): ${result.similarity.referenceVsItself ?? 'not measured'}`);
  lines.push(`- Similarity gap: ${result.similarity.gap ?? 'n/a'} (p=${result.similarity.pValue ?? 'n/a'})`);
  lines.push(`- Correctness: target ${pct(result.correctness.target)}, reference ${pct(result.correctness.reference)}`);
  lines.push(`- Mean answer length: target ${result.fingerprint.target.meanChars} chars, reference ${result.fingerprint.reference.meanChars} chars`);
  lines.push(`- Hedging rate: target ${pct(result.fingerprint.target.hedgeRate)}, reference ${pct(result.fingerprint.reference.hedgeRate)}`);
  lines.push('');
  lines.push('## By category');
  lines.push('');
  lines.push('| Category | Probes | Similarity | Target correct | Reference correct |');
  lines.push('|---|---:|---:|---:|---:|');
  for (const c of result.categories) {
    lines.push(`| ${c.category} | ${c.probes} | ${c.simTargetRef} | ${pct(c.targetCorrect)} | ${pct(c.referenceCorrect)} |`);
  }
  lines.push('');
  lines.push('## Least similar answers');
  lines.push('');
  for (const w of result.worstProbes) {
    lines.push(`- \`${w.id}\` (${w.category}, similarity ${w.simTargetRef})`);
    lines.push(`  - target: ${JSON.stringify(w.targetText)}`);
    lines.push(`  - reference: ${JSON.stringify(w.referenceText)}`);
  }
  lines.push('');
  lines.push('A mismatch verdict is statistical evidence about behaviour on this probe set,');
  lines.push('not proof of intent. Re-run with a fresh seed and more probes before acting on it.');
  lines.push('');
  return lines.join('\n');
}

module.exports = { markdownReport, VERDICT_TEXT };
