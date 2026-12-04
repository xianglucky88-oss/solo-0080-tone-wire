import { energies } from './quadrature.js';
import { SYMBOL, LEVEL_MIN, CONFIDENCE_MIN, SILENCE_RMS } from './profile.js';

// 对一个声道的一个符号窗取证据：窗内去直流后计算能量、置信度与窗状态。
// 能量判决只依赖相关功率，因此整路反相不会改变判定。
export function observe(samples, start) {
  if (start < 0 || start + SYMBOL > samples.length) {
    return { state: 'missing', reliable: false, bit: null, confidence: null, level: null, rms: null, start, end: null };
  }
  let sum = 0;
  for (let offset = 0; offset < SYMBOL; offset++) sum += samples[start + offset];
  const mean = sum / SYMBOL;
  const windowed = new Float32Array(SYMBOL);
  let power = 0;
  for (let offset = 0; offset < SYMBOL; offset++) {
    const value = samples[start + offset] - mean;
    windowed[offset] = value;
    power += value * value;
  }
  const rms = Math.sqrt(power / SYMBOL);
  const [zero, one] = energies(windowed, 0);
  const level = Math.max(zero, one);
  const confidence = Math.abs(one - zero) / Math.max(zero + one, 1e-10);
  const bit = one > zero ? 1 : 0;
  const reliable = level >= LEVEL_MIN && confidence >= CONFIDENCE_MIN;
  let state;
  if (rms < SILENCE_RMS) state = 'silent';
  else if (!reliable && confidence < CONFIDENCE_MIN) state = 'no-carrier';
  else if (!reliable) state = 'weak';
  else state = 'audible';
  return { state, reliable, bit, confidence, level, rms, start, end: start + SYMBOL };
}
