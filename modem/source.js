import { textBytes } from './payload.js';
import { frameBits } from './frame.js';
import { modulate } from './oscillator.js';
import { pad } from './padding.js';
import { writeWave } from './wave-write.js';
export function transmit(text, options = {}) {
  const bits = frameBits(textBytes(text), { guarded: options.guarded ?? true });
  const samples = pad(modulate(bits, options.gain), options.lead, options.tail);
  return { bits, samples, wave: writeWave(samples) };
}
