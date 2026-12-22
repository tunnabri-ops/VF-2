'use strict';
const crypto = require('node:crypto');

// Deterministic seeded probe generation. The same seed always produces the
// same probe set, so a set can be committed to (by hash) before a run and
// revealed afterwards — nobody can quietly swap the test.

function seedToInt(seed) {
  const h = crypto.createHash('sha256').update(String(seed)).digest();
  return h.readUInt32LE(0);
}

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WORDS = ['harbour', 'lantern', 'meadow', 'quartz', 'velvet', 'orchard', 'compass', 'willow',
  'saffron', 'timber', 'glacier', 'mosaic', 'pencil', 'rocket', 'saddle', 'tulip',
  'umbrella', 'voyage', 'walnut', 'zephyr', 'basket', 'cinder', 'dolphin', 'ember'];
const NAMES = ['Amina', 'Bruno', 'Chika', 'Diego', 'Elif', 'Farid', 'Greta', 'Hiro',
  'Ines', 'Jonas', 'Kira', 'Liam', 'Mira', 'Noor', 'Omar', 'Priya'];
const CITIES = ['Dhaka', 'Lisbon', 'Nairobi', 'Osaka', 'Prague', 'Quito', 'Riga', 'Seoul',
  'Tallinn', 'Utrecht', 'Valencia', 'Warsaw'];

const GENERATORS = {
  arithmetic(rng, pick, int) {
    const a = int(13, 987), b = int(7, 89), op = pick(['+', '-', '*']);
    const expected = op === '+' ? a + b : op === '-' ? a - b : a * b;
    return {
      prompt: `What is ${a} ${op} ${b}? Reply with only the number.`,
      expected: String(expected),
    };
  },
  counting(rng, pick, int) {
    const word = pick(WORDS);
    const letter = word[int(0, word.length - 1)];
    const count = [...word].filter((c) => c === letter).length;
    return {
      prompt: `How many times does the letter "${letter}" appear in the word "${word}"? Reply with only the number.`,
      expected: String(count),
    };
  },
  sequence(rng, pick, int) {
    const start = int(2, 40), step = int(3, 17);
    const terms = [0, 1, 2, 3].map((i) => start + step * i);
    return {
      prompt: `What is the next number in the sequence ${terms.join(', ')}, ? Reply with only the number.`,
      expected: String(start + step * 4),
    };
  },
  strict_json(rng, pick, int) {
    const name = pick(NAMES), city = pick(CITIES), age = int(19, 74);
    return {
      prompt: `Reply with only a JSON object with keys "name", "city" and "age" for a person named ${name}, age ${age}, living in ${city}. No other text.`,
      expected: JSON.stringify({ name, city, age }),
      format: 'json',
    };
  },
  sorting(rng, pick) {
    const items = [...new Set([pick(WORDS), pick(WORDS), pick(WORDS), pick(WORDS)])];
    while (items.length < 4) { const w = pick(WORDS); if (!items.includes(w)) items.push(w); }
    return {
      prompt: `Sort these words alphabetically and reply with only the sorted list separated by commas: ${items.join(', ')}`,
      expected: [...items].sort().join(', '),
    };
  },
  logic(rng, pick) {
    const a = pick(NAMES); let b = pick(NAMES); while (b === a) b = pick(NAMES);
    let c = pick(NAMES); while (c === a || c === b) c = pick(NAMES);
    return {
      prompt: `${a} is taller than ${b}. ${b} is taller than ${c}. Who is the shortest? Reply with only the name.`,
      expected: c,
    };
  },
  code_output(rng, pick, int) {
    const n = int(3, 9), m = int(2, 6);
    return {
      prompt: `What does this Python print? Reply with only the output.\n\nx = [i * ${m} for i in range(${n})]\nprint(sum(x))`,
      expected: String(m * ((n - 1) * n) / 2),
    };
  },
  format(rng, pick) {
    const word = pick(WORDS);
    return {
      prompt: `Reply with exactly this word in uppercase and nothing else: ${word}`,
      expected: word.toUpperCase(),
    };
  },
};

const CATEGORIES = Object.keys(GENERATORS);

function generateProbes({ seed = 'vf2', count = 40, categories = CATEGORIES } = {}) {
  const cats = categories.filter((c) => GENERATORS[c]);
  if (!cats.length) throw new Error(`no valid categories; choose from ${CATEGORIES.join(', ')}`);
  if (!Number.isInteger(count) || count < 1 || count > 1000) throw new Error('count must be an integer between 1 and 1000');
  const rng = mulberry32(seedToInt(seed));
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];
  const int = (lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));
  const probes = [];
  const seen = new Set();
  let guard = 0;
  while (probes.length < count && guard++ < count * 50) {
    const category = cats[probes.length % cats.length];
    const { prompt, expected, format } = GENERATORS[category](rng, pick, int);
    if (seen.has(prompt)) continue;
    seen.add(prompt);
    probes.push({ id: `p${probes.length + 1}`, category, prompt, expected, ...(format ? { format } : {}) });
  }
  return probes;
}

function probeSetHash(probes) {
  const canonical = probes.map((p) => `${p.id}\n${p.category}\n${p.prompt}`).join('\n---\n');
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

module.exports = { generateProbes, probeSetHash, CATEGORIES, mulberry32, seedToInt };
