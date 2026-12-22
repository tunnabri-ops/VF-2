'use strict';
const { mulberry32, seedToInt } = require('./probes');

// Built-in simulated models so the detector can be exercised offline with no
// API key. `honest` answers tersely and correctly; `swapped` is a cheaper
// stand-in: verbose, hedging, and wrong much more often; `sibling` is a
// different but capable model: correct, but with its own formatting habits.
const PROFILES = {
  honest: { accuracy: 0.97, style: 'terse' },
  sibling: { accuracy: 0.94, style: 'labelled' },
  swapped: { accuracy: 0.55, style: 'verbose' },
};

function wrongAnswer(probe, rng) {
  const expected = String(probe.expected ?? '');
  if (/^-?\d+$/.test(expected)) return String(Number(expected) + 1 + Math.floor(rng() * 9));
  if (probe.format === 'json') return '{"name": "Unknown", "city": "Unknown", "age": 0}';
  return 'unknown';
}

function styleAnswer(probe, answer, style, rng) {
  if (style === 'terse') return answer;
  if (style === 'labelled') return probe.format === 'json' ? answer : `Answer: ${answer}`;
  const openers = ['Sure! ', 'Certainly! ', 'Great question! ', 'Of course! '];
  const opener = openers[Math.floor(rng() * openers.length)];
  return probe.format === 'json'
    ? `${opener}Here is the JSON you asked for:\n\`\`\`json\n${answer}\n\`\`\`\nLet me know if you need anything else!`
    : `${opener}I think the answer is ${answer}. Let me know if you need anything else!`;
}

function mockAnswers(probes, profileName = 'honest', seed = 'vf2-demo') {
  const profile = PROFILES[profileName];
  if (!profile) throw new Error(`unknown mock profile "${profileName}"; choose ${Object.keys(PROFILES).join(', ')}`);
  return probes.map((probe) => {
    const rng = mulberry32(seedToInt(`${seed}:${profileName}:${probe.id}:${probe.prompt}`));
    const correct = rng() < profile.accuracy;
    const base = correct ? String(probe.expected ?? '') : wrongAnswer(probe, rng);
    return { id: probe.id, text: styleAnswer(probe, base, profile.style, rng), latencyMs: 40 + Math.floor(rng() * 120) };
  });
}

module.exports = { mockAnswers, PROFILES };
