import { decision } from './decision.js';
import { basis } from './quadrature.js';
export function decisionCache(samples, lookupBasis = basis()) {
  const cache = new Map();
  return start => {
    if (!cache.has(start)) cache.set(start, decision(samples, start, lookupBasis));
    return cache.get(start);
  };
}
