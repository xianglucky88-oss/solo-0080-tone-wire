import { leaderScore } from './leader-score.js';
import { RATE, LEADER, SYMBOL } from './profile.js';
export function synchronize(samples, at) {
  const bound = Math.min(RATE * 2, samples.length - LEADER.length * SYMBOL);
  for (let offset = 0; offset <= bound; offset += 8) {
    const score = leaderScore(at, offset);
    if (score < 0) continue;
    let best = { start: offset, score };
    const region = Math.min(bound, offset + 24);
    for (let shift = Math.max(0, offset - 7); shift <= region; shift++) {
      const candidate = leaderScore(at, shift);
      if (candidate > best.score + 1e-7) best = { start: shift, score: candidate };
    }
    return best;
  }
  return null;
}
