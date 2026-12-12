// Limit above which two merchants are similar (C4, C5, C10).
export const SIMILAR = 0.5;

// X1. Lowercase, no diacritics, only letters and digits separated by single spaces.
export function norm(s) {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function words(s) {
  const all = norm(s).split(' ').filter(Boolean);
  const kept = all.filter((w) => !/^\d+$/.test(w) && w.length >= 3);
  return kept.length ? kept : all;
}

// X2. How many words two merchants share, 0..1.
export function similarity(a, b) {
  const wa = words(a);
  const wb = words(b);
  if (!wa.length || !wb.length) return 0;
  const usedA = new Set();
  const usedB = new Set();
  let points = 0;
  // 1. equal words
  for (let i = 0; i < wa.length; i++) {
    for (let j = 0; j < wb.length; j++) {
      if (usedB.has(j) || wa[i] !== wb[j]) continue;
      usedA.add(i);
      usedB.add(j);
      points += 1;
      break;
    }
  }
  // 2. one word is the start of the other, the shorter has at least 4 characters.
  // Maximum matching, so the result does not depend on the word order.
  const freeA = [...wa.keys()].filter((i) => !usedA.has(i));
  const freeB = [...wb.keys()].filter((j) => !usedB.has(j));
  const prefixPair = (x, y) => {
    const [short, long] = x.length <= y.length ? [x, y] : [y, x];
    return short.length >= 4 && long.startsWith(short);
  };
  const partner = new Map(); // j -> i
  const augment = (i, seen) => {
    for (const j of freeB) {
      if (seen.has(j) || !prefixPair(wa[i], wb[j])) continue;
      seen.add(j);
      if (!partner.has(j) || augment(partner.get(j), seen)) {
        partner.set(j, i);
        return true;
      }
    }
    return false;
  };
  for (const i of freeA) augment(i, new Set());
  points += 0.8 * partner.size;
  return points / Math.min(wa.length, wb.length);
}
