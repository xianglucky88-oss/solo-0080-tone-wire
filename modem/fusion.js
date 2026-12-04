import { LEVEL_MIN, CONFIDENCE_MIN } from './profile.js';

const UNDECIDED = new Set(['silent', 'weak', 'no-carrier', 'missing']);

// 融合两路同一符号窗的观察结果，输出带证据的符号判定。
// 双弱：两路在同窗都是纯净同一载频（高置信、低能量），功率合并后过旧单轨门限。
export function fuse(left, right) {
  const base = { left, right };
  if (!right) {
    if (left.state === 'missing') return { ...base, bit: null, support: null, reliable: false, reason: 'missing' };
    if (left.reliable) return { ...base, bit: left.bit, support: 'left', reliable: true, reason: 'single-reliable' };
    return { ...base, bit: null, support: null, reliable: false, reason: left.state };
  }
  if (left.reliable && right.reliable) {
    if (left.bit !== right.bit) return { ...base, bit: null, support: null, reliable: false, reason: 'conflict' };
    return { ...base, bit: left.bit, support: 'both', reliable: true, reason: 'dual-reliable' };
  }
  if (left.reliable || right.reliable) {
    const good = left.reliable ? left : right;
    const other = left.reliable ? right : left;
    // 单路可靠即可定符号；另一路静音或缺样都不影响，但证据里保留其状态。
    if (UNDECIDED.has(other.state)) {
      return { ...base, bit: good.bit, support: left.reliable ? 'left' : 'right', reliable: true, reason: 'single-reliable' };
    }
  }
  if (left.state === 'missing' || right.state === 'missing') {
    return { ...base, bit: null, support: null, reliable: false, reason: 'missing' };
  }
  if (left.state === 'weak' && right.state === 'weak' && left.bit === right.bit) {
    const combinedLevel = left.level + right.level;
    const weight = Math.max(left.level + right.level, 1e-10);
    const combinedConfidence = (left.confidence * left.level + right.confidence * right.level) / weight;
    if (combinedLevel >= LEVEL_MIN && combinedConfidence >= CONFIDENCE_MIN) {
      return { ...base, bit: left.bit, support: 'both', reliable: true, reason: 'dual-weak',
        combined: { level: combinedLevel, confidence: combinedConfidence } };
    }
  }
  if (left.state === 'no-carrier' || right.state === 'no-carrier') {
    return { ...base, bit: null, support: null, reliable: false, reason: 'no-carrier' };
  }
  if (left.state === 'silent' || right.state === 'silent') {
    return { ...base, bit: null, support: null, reliable: false, reason: 'silence' };
  }
  return { ...base, bit: null, support: null, reliable: false, reason: 'weak' };
}
