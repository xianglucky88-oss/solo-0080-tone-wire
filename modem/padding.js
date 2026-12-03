import { RATE } from './profile.js';
export function pad(samples, lead = 180, tail = 120) {
  if (![lead, tail].every(value => Number.isInteger(value) && value >= 0 && value <= 2 * RATE)) throw Error('静音样本数超出范围');
  const result = new Float32Array(lead + samples.length + tail);
  result.set(samples, lead);
  return result;
}
