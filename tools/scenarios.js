import { transmit } from '../modem/source.js';
import { receive } from '../modem/receiver.js';
import { frameBits } from '../modem/frame.js';
import { textBytes } from '../modem/payload.js';
import { modulate } from '../modem/oscillator.js';
import { pad } from '../modem/padding.js';
import { writeWave } from '../modem/wave-write.js';
import { readWave } from '../modem/wave-read.js';
import { PILOT_SEGMENT_SAMPLES, PILOT_GAP_SAMPLES } from '../modem/pilot.js';
const input = '水位复核 04';
const generated = () => transmit(input, { lead: 213 });
function decode(wave) { const { status, payload, diagnostics } = receive(wave); return { status, payload, diagnostics }; }
function tone(frequency, samples, gain = 0.65) {
  const out = new Float32Array(samples);
  const step = 2 * Math.PI * frequency / 8000;
  let phase = 0;
  for (let i = 0; i < samples; i++) { out[i] = gain * Math.sin(phase); phase = (phase + step) % (2 * Math.PI); }
  return out;
}
export const scenarios = {
  bits() { const bits = frameBits(textBytes(input)); return { leader: bits.slice(0, 16), symbols: bits.length }; },
  oscillator() { const { samples } = generated(); return { length: samples.length, peak: samples.reduce((m, x) => Math.max(m, Math.abs(x)), 0) }; },
  wave() { const clip = generated(); return { bytes: clip.wave.byteLength, decodedFrames: readWave(clip.wave).length }; },
  offset() { return decode(writeWave(generated().samples.map(x => x * .7 + .22))); },
  sync() { return decode(generated().wave); },
  silence() { return decode(writeWave(new Float32Array(4000))); },
  truncated() { return decode(writeWave(generated().samples.slice(0, -820))); },
  checksum() { const { bits } = generated(); bits[30] = 1 - bits[30]; return decode(writeWave(pad(modulate(bits)))); },
  uncertain() { const clip = generated(); clip.samples.fill(0, 213 + 25 * 80, 213 + 26 * 80); return decode(writeWave(clip.samples)); },
  diagnostic() { return decode(generated().wave); },
  pilot() {
    const clip = transmit(input, { format: 'pilot', offset: 37, lead: 213 });
    const decoded = receive(clip.wave);
    return { format: clip.format, offset: clip.offset, status: decoded.status, payload: decoded.payload, pilot: decoded.diagnostics.pilot };
  },
  'pilot-zero'() {
    const clip = transmit(input, { format: 'pilot', offset: 0, lead: 1200 });
    const decoded = receive(clip.wave);
    return { offset: clip.offset, status: decoded.status, text: decoded.payload?.text, pilot: decoded.diagnostics.pilot };
  },
  'pilot-tamper'() {
    const lead = 240;
    const clip = transmit(input, { format: 'pilot', offset: 0, lead, tail: 90 });
    const tampered = new Float32Array(clip.samples);
    const oneAt = lead + PILOT_SEGMENT_SAMPLES + PILOT_GAP_SAMPLES;
    tampered.set(tone(2200 + 55, PILOT_SEGMENT_SAMPLES), oneAt);
    const decoded = receive(writeWave(tampered));
    return { status: decoded.status, payload: decoded.payload, reasons: decoded.diagnostics.pilot?.reasons ?? [] };
  },
  'pilot-ambiguous'() {
    const first = transmit('站点甲 01', { format: 'pilot', offset: 12, lead: 200 });
    const second = transmit('站点乙 99', { format: 'pilot', offset: -34, lead: 300 });
    const combined = new Float32Array(first.samples.length + second.samples.length);
    combined.set(first.samples, 0);
    combined.set(second.samples, first.samples.length);
    const decoded = receive(writeWave(combined));
    return { status: decoded.status, interpretations: decoded.diagnostics.ambiguity?.interpretations };
  }
};
