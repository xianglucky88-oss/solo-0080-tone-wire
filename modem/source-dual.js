import { textBytes } from './payload.js';
import { frameBits } from './frame.js';
import { modulate } from './oscillator.js';
import { pad } from './padding.js';
import { writeWave } from './wave-write.js';
import { CHANNELS, DUAL_GAIN, SYMBOL } from './profile.js';

// 双路发码：两路各自给出正文和从共同起拍算起的非负整数符号偏移，
// 以各自 0.4 标称峰值线性混成一条 8 kHz 单声道 PCM16 录音。
export function transmitDual(entries, options = {}) {
  if (!Array.isArray(entries) || entries.length !== CHANNELS.length) {
    throw Error('双路模式需要甲、乙两路配置');
  }
  const lead = options.lead ?? 180;
  const tail = options.tail ?? 120;
  const tracks = entries.map((entry, index) => {
    const profile = CHANNELS[index];
    if (entry == null || entry.text === '' || entry.text == null) {
      return { channel: profile.id, active: false, offset: 0, bits: null, samples: null, start: null, end: null };
    }
    const offset = entry.offset;
    if (!Number.isInteger(offset) || offset < 0) throw Error(`${profile.label}符号偏移需要非负整数`);
    const bits = frameBits(textBytes(String(entry.text)));
    const samples = modulate(bits, options.gain ?? DUAL_GAIN, profile.tones);
    return {
      channel: profile.id, active: true, offset, bits, samples,
      start: lead + offset * SYMBOL, end: lead + offset * SYMBOL + samples.length
    };
  });
  const active = tracks.filter(track => track.active);
  if (active.length === 0) throw Error('双路模式至少需要一路正文');
  const contentLength = Math.max(...active.map(track => track.end)) - lead;
  const mixed = new Float32Array(lead + contentLength + tail);
  for (const track of active) {
    for (let i = 0; i < track.samples.length; i++) {
      mixed[track.start + i] += track.samples[i];
    }
  }
  return {
    tracks,
    samples: mixed,
    wave: writeWave(mixed),
    origin: lead
  };
}
