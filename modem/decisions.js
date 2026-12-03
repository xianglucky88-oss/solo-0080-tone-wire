import { decision } from './decision.js';
export function decisionCache(samples) {
  const cache = new Map();
  return start => {
    if (!cache.has(start)) cache.set(start, decision(samples, start));
    return cache.get(start);
  };
}
