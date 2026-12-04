import { RATE, SYMBOL, TONES } from './profile.js';
function buildBasis(tone) {
  return Array.from({ length: SYMBOL }, (_, index) => {
    const angle = 2 * Math.PI * tone * index / RATE;
    return [Math.cos(angle), Math.sin(angle)];
  });
}
const nominalBasis = TONES.map(buildBasis);
const offsetBases = new Map();
function basisFor(offset) {
  if (offset === 0) return nominalBasis;
  if (!offsetBases.has(offset)) {
    offsetBases.set(offset, TONES.map(tone => buildBasis(tone + offset)));
  }
  return offsetBases.get(offset);
}
export function energies(samples, start, offset = 0) {
  const basis = basisFor(offset);
  const results = [];
  for (const lookup of basis) {
    let i = 0, q = 0;
    for (let offsetIndex = 0; offsetIndex < SYMBOL; offsetIndex++) {
      const amplitude = samples[start + offsetIndex];
      i += amplitude * lookup[offsetIndex][0];
      q += amplitude * lookup[offsetIndex][1];
    }
    results.push(4 * (i * i + q * q) / (SYMBOL * SYMBOL));
  }
  return results;
}
