import { RATE, SYMBOL, TONES } from './profile.js';

// 可校准导频新格式的固定布局（所有时长均以 8 kHz、80 样点/符号计）：
//   [零位音 4 符号][静音 1 符号][一位音 4 符号][静音 1 符号] 之后接原前导。
// 两支导频分别使用本次报文的零位音/一位音频率，且整条报文的两支音共用同一个整数偏移。
export const PILOT_TONE_SYMBOLS = 4;
export const PILOT_GAP_SYMBOLS = 1;
export const PILOT_SEGMENT_SAMPLES = PILOT_TONE_SYMBOLS * SYMBOL; // 320
export const PILOT_GAP_SAMPLES = PILOT_GAP_SYMBOLS * SYMBOL; // 80
export const PILOT_PREFIX_SYMBOLS = 2 * PILOT_TONE_SYMBOLS + 2 * PILOT_GAP_SYMBOLS; // 10
export const PILOT_PREFIX_SAMPLES = PILOT_PREFIX_SYMBOLS * SYMBOL; // 800

export const OFFSET_MIN_HZ = -80;
export const OFFSET_MAX_HZ = 80;
export const PILOT_PAIR_LIMIT_HZ = 4; // 两支导频实测偏移之差上限
export const PILOT_MEAN_LIMIT_HZ = 2; // 各实测偏移距共同整数偏移的上限

export function assertIntegerOffset(offset) {
  if (typeof offset !== 'number' || !Number.isInteger(offset) ||
      offset < OFFSET_MIN_HZ || offset > OFFSET_MAX_HZ) {
    throw Error('导频偏移必须是 -80 到 80 之间的整数赫兹（包含 0）');
  }
  return offset;
}

// 平均值取最近整数；恰在半赫兹时选择绝对值较小的整数（半值向零一侧取整）。
export function nearestIntegerHalfTowardZero(value) {
  const lower = Math.floor(value);
  const fraction = value - lower;
  if (fraction < 0.5) return lower;
  if (fraction > 0.5) return lower + 1;
  return Math.abs(lower) <= Math.abs(lower + 1) ? lower : lower + 1;
}

// 依据两段导频的实测偏移裁决共同偏移与容差。
// zeroOffset/oneOffset 为相对名义 1200/2200 Hz 的实测偏移（Hz，可为小数）。
export function resolvePilotOffset(zeroOffset, oneOffset) {
  const pairDifference = Math.abs(zeroOffset - oneOffset);
  const mean = (zeroOffset + oneOffset) / 2;
  const offset = nearestIntegerHalfTowardZero(mean);
  const zeroDistance = Math.abs(zeroOffset - offset);
  const oneDistance = Math.abs(oneOffset - offset);
  const reasons = [];
  if (pairDifference > PILOT_PAIR_LIMIT_HZ + 1e-9) {
    reasons.push(`两支导频偏移相差 ${pairDifference.toFixed(2)} Hz，超过 ${PILOT_PAIR_LIMIT_HZ} Hz`);
  }
  if (zeroDistance > PILOT_MEAN_LIMIT_HZ + 1e-9) {
    reasons.push(`零位导频偏移距共同整数 ${offset} Hz 为 ${zeroDistance.toFixed(2)} Hz，超过 ${PILOT_MEAN_LIMIT_HZ} Hz`);
  }
  if (oneDistance > PILOT_MEAN_LIMIT_HZ + 1e-9) {
    reasons.push(`一位导频偏移距共同整数 ${offset} Hz 为 ${oneDistance.toFixed(2)} Hz，超过 ${PILOT_MEAN_LIMIT_HZ} Hz`);
  }
  const inRange = offset >= OFFSET_MIN_HZ && offset <= OFFSET_MAX_HZ;
  // 接收裁决只使用题面给出的三条容差规则；±80…+80 是发送页的整数偏移输入边界，
  // 这里把范围作为诊断信息保留，不在接收侧据此拒收。
  return {
    ok: reasons.length === 0,
    offset,
    mean,
    pairDifference,
    zeroDistance,
    oneDistance,
    inRange,
    reasons
  };
}

// 以导频首样点 p 为基准，给出各段与前导起点的样点区间。
export function pilotLayout(p) {
  const zeroStart = p;
  const gapZeroStart = zeroStart + PILOT_SEGMENT_SAMPLES;
  const oneStart = gapZeroStart + PILOT_GAP_SAMPLES;
  const gapOneStart = oneStart + PILOT_SEGMENT_SAMPLES;
  const leaderStart = gapOneStart + PILOT_GAP_SAMPLES;
  return {
    p,
    zeroStart,
    zeroEnd: gapZeroStart,
    gapZeroStart,
    gapZeroEnd: oneStart,
    oneStart,
    oneEnd: gapOneStart,
    gapOneStart,
    gapOneEnd: leaderStart,
    leaderStart
  };
}

// 合成导频前缀（含两段各 4 符号的音与两段各 1 符号的静音），长度固定 800 样点。
export function pilotPrefixSamples(offset, gain = 0.65) {
  assertIntegerOffset(offset);
  if (!Number.isFinite(gain) || gain <= 0 || gain > 1) throw Error('音量应在 0 和 1 之间');
  const output = new Float32Array(PILOT_PREFIX_SAMPLES); // 间隙保持零样点
  writeToneSegment(output, 0, TONES[0] + offset, gain);
  writeToneSegment(output, PILOT_SEGMENT_SAMPLES + PILOT_GAP_SAMPLES, TONES[1] + offset, gain);
  return output;
}

export function writeToneSegment(output, at, frequency, gain) {
  const step = 2 * Math.PI * frequency / RATE;
  let phase = 0;
  for (let i = 0; i < PILOT_SEGMENT_SAMPLES; i++) {
    output[at + i] = gain * Math.sin(phase);
    phase = (phase + step) % (2 * Math.PI);
  }
  return output;
}
