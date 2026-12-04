import { decision } from './decision.js';
export function decisionCache(samples, offset = 0) {
  const cache = new Map();
  return start => {
    const key = `${offset}:${start}`;
    if (!cache.has(key)) cache.set(key, decision(samples, start, offset));
    return cache.get(key);
  };
}
