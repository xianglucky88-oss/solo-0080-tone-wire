import { LEADER, SYMBOL } from './profile.js';
import { readEvidence } from './evidence.js';

// 符号起点相位度量：本制式每个符号都从相位 0 起振，
// 正确网格下每个符号窗起点的样值近似过零，错位一个样点即明显非零。
// 这是对整数样点错位最敏感、且对直流偏置与整路反相免疫的对齐特征。
export function alignmentScore(caches, start, offset) {
  let total = 0;
  let counted = 0;
  for (let track = 0; track < caches.length; track++) {
    const samples = caches[track].samples;
    const base = start + (track === 1 ? offset : 0);
    for (let index = 0; index < LEADER.length; index++) {
      const at = base + index * SYMBOL;
      if (at < 0 || at >= samples.length) continue;
      total += samples[at] ** 2;
      counted += 1;
    }
  }
  return counted ? total / counted : Infinity;
}

// 前导评分：16 个前导符号必须全部有可靠证据且位型一致，否则该候选作废。
// 两个互补的对齐特征共同主导排序：
//  1) 符号起点过零程度——每符号从相位 0 起振，错位即非零；
//  2) 前导平均置信度——正确网格的正交相关达到完美置信，错位窗置信度下降。
// 得分越高越对齐，符号周期偏移也会被置信度项压制。
export function leaderScore(caches, start, offset) {
  let confidence = 0;
  let energy = 0;
  for (const [index, bit] of LEADER.entries()) {
    const symbol = readEvidence(caches, start, offset, index);
    if (!symbol.reliable || symbol.bit !== bit) return -1;
    confidence += symbol.left.confidence ?? 0;
    if (symbol.right) confidence += symbol.right.confidence ?? 0;
    energy += symbol.left.rms ** 2;
    if (symbol.right && symbol.right.rms != null) energy += symbol.right.rms ** 2;
  }
  const meanConfidence = confidence / (LEADER.length * caches.length);
  const alignment = 1 / (1 + alignmentScore(caches, start, offset));
  return alignment + meanConfidence + energy / (LEADER.length * caches.length) * 1e-6;
}
