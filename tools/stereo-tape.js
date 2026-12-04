import { RATE, SYMBOL, TONES } from '../modem/profile.js';

// 按位型与每符号增益表合成一路音轨；gainTable 可逐符号指定音量或静音。
export function buildTrack(bits, gains, { wrongFrequency = null } = {}) {
  const frames = bits.length * SYMBOL;
  const output = new Float32Array(frames);
  let cursor = 0;
  for (let index = 0; index < bits.length; index++) {
    const gain = gains[index] ?? gains.default ?? 0.65;
    if (gain === 0) { cursor += SYMBOL; continue; }
    const tone = wrongFrequency && wrongFrequency.has(index) ? 1700 : TONES[bits[index]];
    const step = 2 * Math.PI * tone / RATE;
    let phase = 0;
    for (let sample = 0; sample < SYMBOL; sample++) {
      output[cursor++] = gain * Math.sin(phase);
      phase += step;
    }
  }
  return output;
}

// 右轨按固定整数时差移动（正数表示右路更晚），并可整路反相。
export function placeTrack(track, frames, offset, { invert = false } = {}) {
  const output = new Float32Array(frames);
  const sign = invert ? -1 : 1;
  for (let frame = 0; frame < track.length; frame++) {
    const target = frame + offset;
    if (target >= 0 && target < frames) output[target] = track[frame] * sign;
  }
  return output;
}

export function silenceMask(gains, indexes) {
  const table = Float32Array.from(gains);
  for (const index of indexes) table[index] = 0;
  return table;
}

export function flipBit(bits, index) {
  const copy = bits.slice();
  copy[index] = 1 - copy[index];
  return copy;
}
