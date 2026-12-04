// 测试带生成：按题目给定的变速模型合成 PCM。
// 每个符号长度 ∈ [76,84]（标准 80 的 ±5% 取整），相邻长度差 ≤ 1，
// 载波频率随该符号长度反比变化（速度越快音高越高），相位跨符号连续。
import { RATE } from '../modem/profile.js';
import { frameBits } from '../modem/frame.js';
import { textBytes } from '../modem/payload.js';
import { writeWave } from '../modem/wave-write.js';
import { LENGTH_MIN, LENGTH_MAX, checkSchedule, speedFrequency } from '../modem/speed.js';

// 缓慢往返的长度曲线：80 -> 76 -> 84 -> 76（覆盖允许范围两端的一次往返），
// 正弦缓变保证取整后相邻长度差不超过一个样点。
export function roundTripSchedule(symbolCount, options = {}) {
  const amplitude = options.amplitude ?? 4;
  const phaseOffset = options.phaseOffset ?? -Math.PI / 2;
  const lengths = [];
  const denominator = Math.max(1, symbolCount - 1);
  for (let index = 0; index < symbolCount; index++) {
    const wave = Math.sin(2 * Math.PI * index / denominator + phaseOffset);
    lengths.push(Math.max(LENGTH_MIN, Math.min(LENGTH_MAX, Math.round(80 + amplitude * wave))));
  }
  const check = checkSchedule(lengths);
  if (!check.ok) throw Error(`速度长度序列违反约束：${JSON.stringify(check)}`);
  return lengths;
}

// 前半段快、后半段慢的单向缓变（供额外场景使用）。
export function fastToSlowSchedule(symbolCount) {
  const lengths = [];
  for (let index = 0; index < symbolCount; index++) {
    const ratio = index / Math.max(1, symbolCount - 1);
    // 76（快）平滑走到 84（慢），相邻差由取整与缓变保证 ≤1。
    lengths.push(Math.round(76 + 8 * ratio));
  }
  const check = checkSchedule(lengths);
  if (!check.ok) throw Error(`速度长度序列违反约束：${JSON.stringify(check)}`);
  return lengths;
}

export function constantSchedule(symbolCount, length = 80) {
  if (length < LENGTH_MIN || length > LENGTH_MAX) throw Error('符号长度超出允许范围');
  return Array.from({ length: symbolCount }, () => length);
}

// 按变速长度序列调制比特流，返回浮点样点与每个符号的实际区间。
export function modulateVariable(bits, lengths, options = {}) {
  if (lengths.length !== bits.length) throw Error('长度序列与符号数不一致');
  const gain = options.gain ?? 0.65;
  if (!Number.isFinite(gain) || gain <= 0 || gain > 1) throw Error('音量应在 0 和 1 之间');
  const total = lengths.reduce((sum, length) => sum + length, 0);
  const output = new Float32Array(total);
  const intervals = [];
  let phase = 0;
  let cursor = 0;
  bits.forEach((bit, index) => {
    const length = lengths[index];
    const tone = bit === 1 ? 2200 : 1200;
    const step = 2 * Math.PI * speedFrequency(tone, length) / RATE;
    const start = cursor;
    for (let sample = 0; sample < length; sample++) {
      output[cursor++] = gain * Math.sin(phase);
      phase = (phase + step) % (2 * Math.PI);
    }
    intervals.push({ index, start, end: cursor, length, bit, frequency: speedFrequency(tone, length) });
  });
  return { samples: output, intervals };
}

export function placeLeadTail(symbolSamples, lead = 213, tail = 120) {
  if (![lead, tail].every(value => Number.isInteger(value) && value >= 0 && value <= 2 * RATE)) {
    throw Error('静音样本数超出范围');
  }
  const output = new Float32Array(lead + symbolSamples.length + tail);
  output.set(symbolSamples, lead);
  return output;
}

// 生成一盘完整测试带。payload 可为文本或字节数组。
export function generateTape(spec = {}) {
  const payload = typeof spec.text === 'string' ? textBytes(spec.text) : (spec.payload ?? textBytes('水位复核 04'));
  const bits = frameBits(payload);
  const schedule = spec.schedule ?? roundTripSchedule(bits.length);
  const { samples: toneSamples, intervals } = modulateVariable(bits, schedule, { gain: spec.gain });
  const lead = spec.lead ?? 213;
  const tail = spec.tail ?? 120;
  const samples = placeLeadTail(toneSamples, lead, tail);
  const shiftedIntervals = intervals.map(interval => ({ ...interval, start: interval.start + lead, end: interval.end + lead }));
  let finalSamples = samples;
  let cut = null;
  if (spec.truncateAtSymbolEnd != null) {
    // 截到某符号边界：保留 [0, lead + Σ_{j<cutIndex} l_j)，即切掉该符号及其后全部内容。
    const cutIndex = spec.truncateAtSymbolEnd;
    const boundary = cutIndex <= 0 ? lead : shiftedIntervals[cutIndex - 1]?.end ?? lead;
    finalSamples = samples.slice(0, boundary);
    cut = { mode: 'symbol-boundary', symbolIndex: cutIndex, sample: boundary };
  } else if (spec.truncateSamples != null) {
    finalSamples = samples.slice(0, spec.truncateSamples);
    cut = { mode: 'sample-count', samples: spec.truncateSamples };
  }
  const wave = writeWave(finalSamples);
  return {
    payload: Uint8Array.from(payload),
    text: new TextDecoder('utf-8', { fatal: false }).decode(payload),
    bits,
    schedule,
    intervals: shiftedIntervals,
    lead,
    tail,
    samples: finalSamples,
    wave,
    cut
  };
}
