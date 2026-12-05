import { energies, basis } from './quadrature.js';
import { SYMBOL, TONES } from './profile.js';
export function decision(samples, start, lookupBasis = basis(TONES)) {
  if (start < 0 || start + SYMBOL > samples.length) return null;
  const [zero, one] = energies(samples, start, lookupBasis);
  const confidence = Math.abs(one - zero) / Math.max(zero + one, 1e-10);
  const level = Math.max(zero, one);
  return { bit: Number(one > zero), confidence, level, reliable: level >= 0.0004 && confidence >= 0.46 };
}
