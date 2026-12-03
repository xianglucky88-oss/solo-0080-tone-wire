import { LEADER, SYMBOL } from './profile.js';
export function leaderScore(at, start) {
  let total = 0;
  for (const [i, bit] of LEADER.entries()) {
    const sample = at(start + i * SYMBOL);
    if (!sample?.reliable || sample.bit !== bit) return -1;
    total += sample.confidence;
  }
  return total / LEADER.length;
}
