import { RATE } from './profile.js';

// 单频相关幅值：把 [start, start+length) 与频率 frequency 的复指数基做相干相关。
export function correlateMagnitude(samples, start, length, frequency) {
  let real = 0;
  let imag = 0;
  const step = 2 * Math.PI * frequency / RATE;
  for (let k = 0; k < length; k++) {
    const amplitude = samples[start + k];
    const angle = step * k;
    real += amplitude * Math.cos(angle);
    imag -= amplitude * Math.sin(angle);
  }
  return Math.hypot(real, imag);
}

// 宽频粗搜范围：覆盖 8 kHz 采样下双音制式可能出现的任何强单音（含被整体换成另一支音）。
const WIDE_MIN_HZ = 100;
const WIDE_MAX_HZ = 3900;
const WIDE_COARSE_STEP = 5;

// 估计窗内最强单音的实际频率（Hz，浮点）。
// 粗网格（5 Hz）定位主峰 → 整数赫兹细搜 → 0.025 Hz 密网格 + 抛物线插值。
export function estimateToneFrequency(samples, start, length) {
  let bestFrequency = WIDE_MIN_HZ;
  let bestMagnitude = -1;
  for (let frequency = WIDE_MIN_HZ; frequency <= WIDE_MAX_HZ; frequency += WIDE_COARSE_STEP) {
    const magnitude = correlateMagnitude(samples, start, length, frequency);
    if (magnitude > bestMagnitude) {
      bestMagnitude = magnitude;
      bestFrequency = frequency;
    }
  }
  let bestInteger = Math.round(bestFrequency);
  let fineMagnitude = -1;
  for (let frequency = bestInteger - 8; frequency <= bestInteger + 8; frequency++) {
    const magnitude = correlateMagnitude(samples, start, length, frequency);
    if (magnitude > fineMagnitude) {
      fineMagnitude = magnitude;
      bestInteger = frequency;
    }
  }
  const halfStep = 0.025;
  const dense = [];
  for (let offset = bestInteger - 1; offset <= bestInteger + 1 + 1e-12; offset += halfStep) {
    dense.push([offset, correlateMagnitude(samples, start, length, offset)]);
  }
  let peakIndex = 0;
  for (let i = 1; i < dense.length; i++) {
    if (dense[i][1] > dense[peakIndex][1]) peakIndex = i;
  }
  const [peakOffset, peakMagnitude] = dense[peakIndex];
  let refined = peakOffset;
  if (peakIndex > 0 && peakIndex < dense.length - 1) {
    const leftMagnitude = dense[peakIndex - 1][1];
    const rightMagnitude = dense[peakIndex + 1][1];
    const denominator = leftMagnitude - 2 * peakMagnitude + rightMagnitude;
    if (Math.abs(denominator) > 1e-12) {
      const vertex = halfStep * (leftMagnitude - rightMagnitude) / (2 * denominator);
      refined = peakOffset + vertex;
    }
  }
  return refined;
}

// 估计一段导频相对名义频率的实际偏移（Hz，浮点）。
export function measureToneOffset(samples, start, length, nominal) {
  return estimateToneFrequency(samples, start, length) - nominal;
}

// 由相关幅值反推窗内单音振幅（正弦幅值约为 2|C|/length）。
export function toneAmplitude(samples, start, length, frequency) {
  return 2 * correlateMagnitude(samples, start, length, frequency) / length;
}
