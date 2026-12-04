import { RATE, SYMBOL, TONES } from './profile.js';
import { LENGTHS, speedFrequency } from './speed.js';

// 标准 80 样点基表（与旧接收器完全一致）。
const standardBasis = TONES.map(tone => Array.from({ length: SYMBOL }, (_, index) => {
  const angle = 2 * Math.PI * tone * index / RATE;
  return [Math.cos(angle), Math.sin(angle)];
}));

// 变速符号的匹配基：每个候选长度对应一组随速度缩放的音高。
const speedBasis = new Map();
for (const length of LENGTHS) {
  speedBasis.set(length, TONES.map(tone => {
    const step = 2 * Math.PI * speedFrequency(tone, length) / RATE;
    const cos = new Float64Array(length);
    const sin = new Float64Array(length);
    for (let index = 0; index < length; index++) {
      cos[index] = Math.cos(step * index);
      sin[index] = Math.sin(step * index);
    }
    return { cos, sin };
  }));
}

function correlate(samples, start, cos, sin, length) {
  let i = 0, q = 0, power = 0;
  for (let offset = 0; offset < length; offset++) {
    const amplitude = samples[start + offset];
    i += amplitude * cos[offset];
    q += amplitude * sin[offset];
    power += amplitude * amplitude;
  }
  return { energy: 4 * (i * i + q * q) / (length * length), power: power / length };
}

// 旧接口：固定 80 样点、固定 1200/2200 Hz。
export function energies(samples, start) {
  return standardBasis.map(lookup => {
    let i = 0, q = 0;
    for (let offset = 0; offset < SYMBOL; offset++) {
      const amplitude = samples[start + offset];
      i += amplitude * lookup[offset][0];
      q += amplitude * lookup[offset][1];
    }
    return 4 * (i * i + q * q) / (SYMBOL * SYMBOL);
  });
}

// 任意实际长度的符号窗：按该长度对应的速度音高做正交相关，
// 同时返回两个频带的能量与窗内均方功率（用于长度贴合度）。
export function windowAnalysis(samples, start, length) {
  if (!Number.isInteger(length) || length <= 0 || start < 0 || start + length > samples.length) return null;
  const bases = speedBasis.get(length);
  if (!bases) return null;
  const bands = bases.map(base => correlate(samples, start, base.cos, base.sin, length));
  return {
    energies: [bands[0].energy, bands[1].energy],
    power: bands[0].power // 两个频带遍历的是同一批样点，功率相同
  };
}

export function energiesAt(samples, start, length) {
  const analysis = windowAnalysis(samples, start, length);
  return analysis ? analysis.energies : null;
}
