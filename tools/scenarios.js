import { transmit } from '../modem/source.js';
import { receive } from '../modem/receiver.js';
import { frameBits } from '../modem/frame.js';
import { textBytes } from '../modem/payload.js';
import { modulate } from '../modem/oscillator.js';
import { pad } from '../modem/padding.js';
import { writeWave } from '../modem/wave-write.js';
import { readWave } from '../modem/wave-read.js';
import { LEADER, GUARD, SYMBOL } from '../modem/profile.js';
const input = '水位复核 04';
const multi = '水位复核 04 · 多字节';
const generated = (text = input, options = {}) => transmit(text, { lead: 213, ...options });
const bodyOffset = (guarded = true) => 213 + (LEADER.length + (guarded ? GUARD.length + 16 : 0)) * SYMBOL;
function decode(wave) { const { status, payload, diagnostics, format, recoveredWindows } = receive(wave); return { status, format, payload, recoveredWindows, diagnostics }; }
function blank(samples, start, count = 1) { samples.fill(0, start, start + count * SYMBOL); return samples; }
function bodyCount(text) { return (textBytes(text).length + 3) * 8; }

export const scenarios = {
  bits() {
    const bits = frameBits(textBytes(input));
    return { leader: bits.slice(0, LEADER.length), guard: bits.slice(LEADER.length, LEADER.length + GUARD.length),
      length: bits.slice(LEADER.length + GUARD.length, LEADER.length + GUARD.length + 8),
      inverse: bits.slice(LEADER.length + GUARD.length + 8, LEADER.length + GUARD.length + 16), symbols: bits.length };
  },
  oscillator() { const { samples } = generated(); return { length: samples.length, peak: samples.reduce((m, x) => Math.max(m, Math.abs(x)), 0) }; },
  wave() { const clip = generated(); return { bytes: clip.wave.byteLength, decodedFrames: readWave(clip.wave).length }; },
  offset() { return decode(writeWave(generated().samples.map(x => x * .7 + .22))); },
  sync() { return decode(generated().wave); },
  silence() { return decode(writeWave(new Float32Array(4000))); },
  truncated() { return decode(writeWave(generated().samples.slice(0, -820))); },
  checksum() {
    const { bits } = generated();
    const index = LEADER.length + GUARD.length + 16 + 8 * 2; // 正文第 3 个字节首位
    bits[index] = 1 - bits[index];
    const parityIndex = LEADER.length + GUARD.length + 16 + bodyCount(input) + (index % 16);
    bits[parityIndex] ^= 1;
    return decode(writeWave(pad(modulate(bits), 213, 120)));
  },
  uncertain() {
    // 旧格式没有保护符号：符号窗失音只能报告不确定。
    const samples = generated(input, { guarded: false }).samples.slice();
    blank(samples, 213 + (LEADER.length + 2 * 8) * SYMBOL);
    return decode(writeWave(samples));
  },
  diagnostic() { return decode(generated().wave); },
  // 新格式验收：八符号遮挡（含跨内部编码分界）、冗余证据不足、删尾、旧录音。
  burst() {
    const clip = generated(multi).samples.slice();
    blank(clip, bodyOffset() + 3 * SYMBOL, 8);
    return decode(writeWave(clip));
  },
  boundary() {
    // 跨内部编码分界：编码区末段是正文末字节与两个校验字节，遮挡从分界前三位
    // 开始、跨过字节边界连续八位，必须恢复原正文与原校验。
    const clip = generated(multi).samples.slice();
    blank(clip, bodyOffset() + (bodyCount(multi) - 11) * SYMBOL, 8);
    return decode(writeWave(clip));
  },
  weak() {
    // 冗余证据不足：正文失位所在的校射线保护位也失位，奇偶无从判定，必须留下歧义。
    const clip = generated(multi).samples.slice();
    blank(clip, bodyOffset() + 4 * SYMBOL);
    blank(clip, bodyOffset() + (bodyCount(multi) + 4) * SYMBOL);
    // 再遮挡同一校射线的第三个正文符号：该线两处失位，本就无法唯一解释。
    blank(clip, bodyOffset() + (4 + 32) * SYMBOL);
    return decode(writeWave(clip));
  },
  tail() { const clip = generated(multi).samples; return decode(writeWave(clip.slice(0, -(SYMBOL * 4 + 10)))); },
  legacy() {
    const samples = generated(input, { guarded: false }).samples;
    return decode(writeWave(samples));
  }
};
