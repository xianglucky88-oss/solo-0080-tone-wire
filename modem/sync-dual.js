import { leaderScore } from './leader-score.js';
import { leaderTemplate, matchedScore } from './match-filter.js';
import { RATE, LEADER, SYMBOL } from './profile.js';

const LEADER_SAMPLES = LEADER.length * SYMBOL;
const MATCH_FLOOR = 0.65;

// 在头两秒内按 8 样点粗扫可靠前导，再以归一化匹配滤波细化到真实起振首样点；
// 细化候选必须本身通过逐符号前导门控、不越出两秒边界且匹配质量达到门限，
// 避免窗外能量在错位格上凑出可靠符号；再按一个前导窗内只留最强峰做非极大值抑制，
// 因而一帧前后挪一两个样点即使仍可译出，也只认真实起振一次。
export function findLeaders(samples, at, tones) {
  const template = leaderTemplate(tones);
  const bound = Math.min(RATE * 2, samples.length - LEADER_SAMPLES);
  const lastGrid = Math.floor(bound / 8) * 8;
  const candidates = [];
  for (let grid = 0; grid <= lastGrid; grid += 8) {
    if (leaderScore(at, grid) < 0) continue;
    let start = null, best = -Infinity;
    const region = Math.min(bound, grid + 24);
    for (let candidate = Math.max(0, grid - 7); candidate <= region; candidate++) {
      if (leaderScore(at, candidate) < 0) continue;
      const score = matchedScore(samples, candidate, template);
      if (score > best) { best = score; start = candidate; }
    }
    if (start != null && best >= MATCH_FLOOR) candidates.push({ start, score: best });
  }
  candidates.sort((a, b) => b.score - a.score);
  const peaks = [];
  for (const candidate of candidates) {
    if (peaks.some(peak => Math.abs(peak.start - candidate.start) < LEADER_SAMPLES)) continue;
    peaks.push(candidate);
  }
  peaks.sort((a, b) => a.start - b.start);
  return peaks;
}
