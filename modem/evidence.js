import { windowAnalysis } from './quadrature.js';

// 与旧接收器一致的可靠性门限：绝对振幅能量门限保留静音识别，
// 置信度门限要求两个频带明显可分。
export const LEVEL_MIN = 0.0004;
export const CONFIDENCE_MIN = 0.46;
// 理想双频正弦的 level / 窗内均方功率约为 2；
// 长度或边界失配时相关能量下降，用它做与音量无关的长度贴合证据。
export const FIT_FULL = 1.6;

export function symbolEvidence(samples, start, length, options = {}) {
  const levelMin = options.levelMin ?? LEVEL_MIN;
  const confidenceMin = options.confidenceMin ?? CONFIDENCE_MIN;
  const analysis = windowAnalysis(samples, start, length);
  if (!analysis) return null;
  const [zero, one] = analysis.energies;
  const sum = zero + one;
  const confidence = Math.abs(one - zero) / Math.max(sum, 1e-10);
  const level = Math.max(zero, one);
  const bit = one > zero ? 1 : 0;
  const fit = level / Math.max(analysis.power, 1e-12);
  const reliable = level >= levelMin && confidence >= confidenceMin;
  return {
    start,
    length,
    end: start + length,
    bit,
    confidence,
    level,
    power: analysis.power,
    fit,
    reliable,
    energies: [zero, one]
  };
}

// 路径排序用的单符号证据分：频带可分性 × 长度/音高贴合度。
// 静音窗 confidence 为 0，得分为 0，不会被当成有效符号。
export function evidenceQuality(evidence) {
  if (!evidence) return -Infinity;
  const fitFactor = Math.max(0, Math.min(1, evidence.fit / FIT_FULL));
  return evidence.confidence * fitFactor;
}

// 固定期望位时的带符号 margin（期望频带占优为正），供前导 DP 使用。
export function signedMargin(evidence, expectedBit) {
  const [zero, one] = evidence.energies;
  return (evidence.energies[expectedBit] - evidence.energies[1 - expectedBit]) / Math.max(zero + one, 1e-10);
}
