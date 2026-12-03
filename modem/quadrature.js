import { RATE, SYMBOL, TONES } from './profile.js';
const basis = TONES.map(tone => Array.from({ length: SYMBOL }, (_, index) => {
  const angle = 2 * Math.PI * tone * index / RATE;
  return [Math.cos(angle), Math.sin(angle)];
}));
export function energies(samples, start) {
  const results = [];
  for (const lookup of basis) {
    let i = 0, q = 0;
    for (let offset = 0; offset < SYMBOL; offset++) {
      const amplitude = samples[start + offset];
      i += amplitude * lookup[offset][0];
      q += amplitude * lookup[offset][1];
    }
    results.push(4 * (i * i + q * q) / (SYMBOL * SYMBOL));
  }
  return results;
}
