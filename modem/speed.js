import { SYMBOL, TONES } from './profile.js';

// 手持录音机变速播放时，每个符号的实际样点长度。
// 允许范围由标准长度的正负 5% 取整得到：80 * 0.95 = 76，80 * 1.05 = 84。
export const LENGTH_MIN = Math.round(SYMBOL * 0.95);
export const LENGTH_MAX = Math.round(SYMBOL * 1.05);
export const LENGTHS = Array.from({ length: LENGTH_MAX - LENGTH_MIN + 1 }, (_, index) => LENGTH_MIN + index);

export function isAllowedLength(length) {
  return Number.isInteger(length) && length >= LENGTH_MIN && length <= LENGTH_MAX;
}

// 相邻符号长度最多相差一个样点；第一个符号没有前导约束，可取全部候选。
export function nextLengths(previous) {
  if (previous == null) return LENGTHS;
  return LENGTHS.filter(length => Math.abs(length - previous) <= 1);
}

// 载波音高随该符号速度一起变：符号越短（播放越快）音高越高，
// 频率按标准频率与实际长度的反比缩放。
export function speedFrequency(tone, length) {
  return tone * SYMBOL / length;
}

// 校验整条长度序列是否满足范围与相邻步长约束。
export function checkSchedule(lengths) {
  for (let index = 0; index < lengths.length; index++) {
    if (!isAllowedLength(lengths[index])) return { ok: false, index, reason: 'length-range' };
    if (index > 0 && Math.abs(lengths[index] - lengths[index - 1]) > 1) {
      return { ok: false, index, reason: 'adjacent-step' };
    }
  }
  return { ok: true };
}

export function scheduleStats(lengths) {
  if (!lengths.length) return null;
  let min = Infinity, max = -Infinity, maxStep = 0;
  for (let index = 0; index < lengths.length; index++) {
    min = Math.min(min, lengths[index]);
    max = Math.max(max, lengths[index]);
    if (index > 0) maxStep = Math.max(maxStep, Math.abs(lengths[index] - lengths[index - 1]));
  }
  return { min, max, maxStep, total: lengths.reduce((sum, value) => sum + value, 0) };
}

export { TONES };
