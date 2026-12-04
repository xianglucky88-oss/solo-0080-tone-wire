import { transmit } from '../modem/source.js';
import { receive } from '../modem/receiver.js';
import { frameBits } from '../modem/frame.js';
import { textBytes } from '../modem/payload.js';
import { modulate } from '../modem/oscillator.js';
import { pad } from '../modem/padding.js';
import { writeWave } from '../modem/wave-write.js';
import { readWave } from '../modem/wave-read.js';
import { generateTape, roundTripSchedule } from './tape-lab.js';
const input = '水位复核 04';
const generated = () => transmit(input, { lead: 213 });

// 演示输出只保留诊断摘要；完整样点区间由 decode-file / verify-recordings / 导出 JSON 给出。
function brief(result) {
  const { intervals, ...diagnostics } = result.diagnostics ?? {};
  return {
    status: result.status,
    payload: result.payload ?? null,
    candidates: result.candidates ?? [],
    diagnostics: {
      ...diagnostics,
      intervalCount: Array.isArray(intervals) ? intervals.length : 0,
      firstInterval: intervals?.[0] ?? null,
      lastInterval: intervals?.at(-1) ?? null
    }
  };
}
function decode(wave) { return brief(receive(wave)); }

const variableText = '速度往返同频复核';
function variableTape() {
  const bits = frameBits(textBytes(variableText));
  return generateTape({ text: variableText, schedule: roundTripSchedule(bits.length) });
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

  // 新能力：速度缓慢往返、中部多枚同频符号。
  roundtrip() {
    const tape = variableTape();
    return { expectedText: variableText, scheduleMin: Math.min(...tape.schedule), scheduleMax: Math.max(...tape.schedule), ...decode(tape.wave) };
  },
  'variable-speed'() { return scenarios.roundtrip(); },

  // 新能力：在校验末位（最后一枚 CRC 符号起点）截断。
  'tail-crc'() {
    const tape = variableTape();
    const cut = generateTape({ text: variableText, schedule: tape.schedule, truncateAtSymbolEnd: tape.bits.length - 1 });
    return { expectedStatus: 'truncated', cut: cut.cut, ...decode(cut.wave) };
  },
  'crc-tail-cut'() { return scenarios['tail-crc'](); },

  // 回归：标准速度旧录音。
  legacy() { return decode(generated().wave); },
  'old-tape'() { return scenarios.legacy(); },

  // 规则：截断之前已出现低信号符号 -> 不确定（而不是缺尾）。
  'hole-and-tail'() {
    const tape = variableTape();
    const hole = tape.intervals[106]; // 中部连续同频段中的一枚符号
    tape.samples.fill(0, hole.start, hole.end);
    const cutAt = tape.intervals[tape.bits.length - 1].start;
    const cutSamples = tape.samples.slice(0, cutAt);
    return { holeIndex: 106, holeInterval: { start: hole.start, end: hole.end }, ...decode(writeWave(cutSamples)) };
  }
};
