import { leaderScore } from './leader-score.js';
import { RATE, LEADER, SYMBOL, MAX_OFFSET } from './profile.js';

// 左声道前导只在录音头两秒内搜索；双声道再对每个固定整数时差 [-16, 16] 评分。
// 两阶段扫描：先以步长 8 粗扫确认存在命中区，再对全部起点做样点级细化。
// 所有前导位型正确的候选都保留——窗能量无法区分相邻整数错位，
// 交给整帧读取（逐符号证据 + CRC）裁决，错位网格会在静音/缺陷符号处暴露。
export function synchronize(caches, frames) {
  const stereo = caches.length > 1;
  const offsets = stereo ? Array.from({ length: MAX_OFFSET * 2 + 1 }, (_, index) => index - MAX_OFFSET) : [0];
  const bound = Math.min(RATE * 2, frames - LEADER.length * SYMBOL);
  let anyHit = false;
  for (const offset of offsets) {
    for (let cursor = 0; cursor <= bound; cursor += 8) {
      if (leaderScore(caches, cursor, offset) >= 0) { anyHit = true; break; }
    }
    if (anyHit) break;
  }
  if (!anyHit) return [];
  const seen = new Set();
  const candidates = [];
  for (const offset of offsets) {
    for (let shift = 0; shift <= bound; shift++) {
      const score = leaderScore(caches, shift, offset);
      if (score < 0) continue;
      const key = `${shift}:${offset}`;
      if (seen.has(key)) continue;
      seen.add(key);
      candidates.push({ start: shift, offset, score });
    }
  }
  candidates.sort((a, b) => b.score - a.score || a.start - b.start || a.offset - b.offset);
  // 对齐度量对样点错位敏感：只保留取得最高对齐分的候选，
  // 错位网格会被符号起点相位特征显著压低，无法再靠稀释缺陷符号假通过。
  const bestScore = candidates[0].score;
  return candidates.filter(candidate => bestScore - candidate.score <= 1e-9).slice(0, 80);
}
