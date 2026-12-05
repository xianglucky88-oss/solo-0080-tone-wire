import { RATE, SYMBOL, TONES } from './profile.js';
export function modulate(bits, gain = 0.65, tones = TONES) {
  if (!Number.isFinite(gain) || gain <= 0 || gain > 1) throw Error('音量应在 0 和 1 之间');
  const output = new Float32Array(bits.length * SYMBOL);
  let phase = 0, cursor = 0;
  for (const bit of bits) {
    const step = 2 * Math.PI * tones[bit] / RATE;
    for (let sample = 0; sample < SYMBOL; sample++) {
      output[cursor++] = gain * Math.sin(phase);
      phase = (phase + step) % (2 * Math.PI);
    }
  }
  return output;
}
