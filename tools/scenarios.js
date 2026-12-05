import { transmit } from '../modem/source.js';
import { receive } from '../modem/receiver.js';
import { frameBits } from '../modem/frame.js';
import { textBytes } from '../modem/payload.js';
import { modulate } from '../modem/oscillator.js';
import { pad } from '../modem/padding.js';
import { writeWave } from '../modem/wave-write.js';
import { readWave } from '../modem/wave-read.js';
import { transmitDual } from '../modem/source-dual.js';
import { receiveDual } from '../modem/receiver-dual.js';
import { CHANNELS, SYMBOL } from '../modem/profile.js';
const input = '水位复核 04';
const generated = () => transmit(input, { lead: 213 });
function decode(wave) { const { status, payload, diagnostics } = receive(wave); return { status, payload, diagnostics }; }
function shift(samples, extraLead) {
  const out = new Float32Array(extraLead + samples.length);
  out.set(samples, extraLead);
  return out;
}
function dualSummary(result) {
  return {
    mode: 'dual',
    channels: Object.fromEntries(Object.entries(result.channels).map(([id, channel]) => [id, {
      withhold: channel.withhold,
      delivered: channel.delivered.map(frame => ({
        start: frame.start, end: frame.end, grid: frame.grid, text: frame.payload.text
      }))
    }])),
    frames: Object.fromEntries(Object.entries(result.diagnostics.channels).map(([id, channel]) => [id,
      channel.frames.map(frame => ({ start: frame.start, end: frame.end, grid: frame.grid, status: frame.status }))
    ]))
  };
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
  dual() {
    const clip = transmitDual([
      { text: '甲路双频报文', offset: 0 },
      { text: '乙路双频报文', offset: 2 }
    ], { lead: 200, tail: 100 });
    return dualSummary(receiveDual(writeWave(shift(clip.samples, 13))));
  },
  dualSilentLane() {
    const clip = transmitDual([{ text: '只有甲路发声', offset: 0 }, { text: '' }], { lead: 120, tail: 80 });
    return dualSummary(receiveDual(clip.wave));
  },
  dualBadCrc() {
    const clip = transmitDual([
      { text: '甲路校验会坏', offset: 0 },
      { text: '乙路保持完好', offset: 2 }
    ], { lead: 180, tail: 120 });
    const samples = Float32Array.from(clip.samples);
    const track = clip.tracks[0];
    const symbol = track.bits.length - 1;
    const pos = track.start + symbol * SYMBOL;
    const replacement = modulate([1 - track.bits[symbol]], 0.4, CHANNELS[0].tones);
    for (let i = 0; i < SYMBOL; i++) samples[pos + i] = replacement[i];
    return dualSummary(receiveDual(writeWave(samples)));
  }
};
