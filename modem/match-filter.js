import { RATE, SYMBOL, LEADER } from './profile.js';

// 前导匹配模板：以单位峰值合成完整前导，相位与发码台振荡器一致（零相位起振）
const templateCache = new Map();
export function leaderTemplate(tones) {
  const key = tones.join('/');
  if (templateCache.has(key)) return templateCache.get(key);
  const length = LEADER.length * SYMBOL;
  const template = new Float32Array(length);
  let phase = 0, cursor = 0;
  for (const bit of LEADER) {
    const step = 2 * Math.PI * tones[bit] / RATE;
    for (let sample = 0; sample < SYMBOL; sample++) {
      template[cursor++] = Math.sin(phase);
      phase = (phase + step) % (2 * Math.PI);
    }
  }
  const norm = Math.sqrt(template.reduce((sum, value) => sum + value * value, 0));
  const normalized = Float32Array.from(template, value => value / norm);
  templateCache.set(key, normalized);
  return normalized;
}

// 归一化互相关：真实起振首样点处取得唯一尖峰，与幅度无关，对直流偏置稳健
export function matchedScore(samples, start, template) {
  const length = template.length;
  if (start < 0 || start + length > samples.length) return -Infinity;
  let dot = 0, signalNorm = 0;
  for (let i = 0; i < length; i++) {
    const value = samples[start + i];
    dot += value * template[i];
    signalNorm += value * value;
  }
  if (signalNorm < 1e-12) return 0;
  return dot / Math.sqrt(signalNorm);
}
