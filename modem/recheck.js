import { LEADER, MAX_PAYLOAD, SYMBOL } from './profile.js';
import { decisionCache } from './decisions.js';
import { centered } from './center.js';
import { readWave } from './wave-read.js';
import { synchronize } from './sync.js';
import { crc16 } from './crc.js';
import { displayPayload } from './payload.js';

// 尾音允许的最大绝对振幅：满幅（归一化后为 1）的 2%
export const TAIL_LIMIT = 0.02;
// 只对可能长度内待核位不超过该数量的录音出计划
export const MAX_RECHECK_BITS = 20;

// 帧结构（前导之后）：长度 1 字节 + 正文 N 字节 + CRC 2 字节，每字节 8 个高位优先符号
export const frameSymbolCount = length => (length + 3) * 8;

// 前导之后第 frameIndex 个符号在整段录音中的样点起点
export function symbolSampleStart(syncStart, frameIndex) {
  return syncStart + (LEADER.length + frameIndex) * SYMBOL;
}

// 建立补测上下文：沿用已识别的前导起点与标准符号长度，逐符号给出判定
export function recheckContext(buffer) {
  const samples = centered(readWave(buffer));
  const at = decisionCache(samples);
  const sync = synchronize(samples, at);
  if (!sync) return { samples, sync: null, symbols: [] };
  const dataStart = sync.start + LEADER.length * SYMBOL;
  const maxSymbols = Math.floor((samples.length - dataStart) / SYMBOL);
  const symbols = Array.from({ length: Math.max(0, maxSymbols) }, (_, index) => {
    const start = dataStart + index * SYMBOL;
    const decision = at(start);
    return {
      frameIndex: index,
      start,
      end: start + SYMBOL,
      missing: !decision,
      reliable: decision ? decision.reliable : false,
      bit: decision ? decision.bit : null,
      confidence: decision ? decision.confidence : null,
      level: decision ? decision.level : null
    };
  });
  return { samples, sync, symbols, dataStart };
}

// 录音里该候选帧之后的“剩余尾音”：从帧末到录音结束的每个样点都必须接近静音
function tailIsSilent(samples, frameEnd) {
  for (let index = frameEnd; index < samples.length; index++) {
    if (Math.abs(samples[index]) > TAIL_LIMIT) return false;
  }
  return true;
}

// 把整帧比特还原为字节序列（高位优先）
function bitsToBytes(bits) {
  const bytes = [];
  for (let offset = 0; offset < bits.length; offset += 8) {
    bytes.push(bits.slice(offset, offset + 8).reduce((value, bit) => value * 2 + bit, 0));
  }
  return bytes;
}

// 在 GF(2) 上解线性方程组：每行用 BigInt 编码，最低 n 位为系数，第 n 位为右端项
// 按列做 Gauss-Jordan 得到最简行阶梯形，直接读出特解与零空间基；不相容返回 null
function solveLinearSystem(rows, variableCount) {
  const rhsBit = 1n << BigInt(variableCount);
  const coefficientMask = rhsBit - 1n;
  const rref = rows.slice();
  const pivotOfRow = []; // 每个主元行实际对应的主元列
  let rank = 0;
  for (let col = 0; col < variableCount; col++) {
    let pivot = -1;
    for (let row = rank; row < rref.length; row++) {
      if (rref[row] & (1n << BigInt(col))) { pivot = row; break; }
    }
    if (pivot === -1) continue; // 该列无主元，成为自由变量
    [rref[rank], rref[pivot]] = [rref[pivot], rref[rank]];
    // 对除主元行外的所有行（含主元行之下的旧行）消去该列
    for (let row = 0; row < rref.length; row++) {
      if (row !== rank && (rref[row] & (1n << BigInt(col)))) rref[row] ^= rref[rank];
    }
    pivotOfRow[rank] = col;
    rank++;
  }
  // 不相容：系数全为零但右端项为 1，即 0 = 1
  for (const row of rref) {
    if (!(row & coefficientMask) && (row & rhsBit)) return null;
  }

  const pivotCols = pivotOfRow.slice(0, rank);
  const pivotSet = new Set(pivotCols);
  const freeVars = [];
  for (let col = 0; col < variableCount; col++) if (!pivotSet.has(col)) freeVars.push(col);

  // 最简行阶梯形下，自由变量取 0 时主元变量直接等于该行右端项
  const particular = new Array(variableCount).fill(0);
  pivotCols.forEach((col, row) => { particular[col] = Number((rref[row] & rhsBit) !== 0n); });

  // 零空间基：每个自由变量取 1，其余自由变量取 0；主元变量取该行该列系数
  const nullBasis = freeVars.map(free => {
    const vector = new Array(variableCount).fill(0);
    vector[free] = 1;
    pivotCols.forEach((col, row) => {
      vector[col] = Number((rref[row] & (1n << BigInt(free))) !== 0n);
    });
    return vector;
  });
  return { particular, nullBasis, freeVars };
}

// 对单个候选长度建立 CRC 线性约束并求解；materialize=false 时只做结构分析不展开解释
function solveLength(length, count, symbols, materialize) {
  const fixed = new Map();
  const free = [];
  for (let index = 0; index < count; index++) {
    if (symbols[index].reliable) fixed.set(index, symbols[index].bit);
    else free.push(index);
  }

  const base = new Array(count);
  for (const [index, bit] of fixed) base[index] = bit;
  free.forEach(index => { base[index] = 0; });

  // 长度字节由该候选长度固定：可靠位必须与之一致，不可靠位被钉死，不作为自由变量
  const lengthBits = Array.from({ length: 8 }, (_, bit) => (length >> (7 - bit)) & 1);
  const pinned = new Map();
  for (let bit = 0; bit < 8; bit++) {
    if (fixed.has(bit)) {
      if (fixed.get(bit) !== lengthBits[bit]) return { free, solutions: [], nullity: null };
    } else pinned.set(bit, lengthBits[bit]);
  }
  for (const [index, bit] of pinned) base[index] = bit;
  // 校验位听不清时本身就是自由变量：除钉死的长度位外，所有不可靠符号都参与求解
  const variables = free.filter(index => !pinned.has(index));
  const byteCount = count / 8;
  const dataByteCount = byteCount - 2;
  const crcFirstBit = dataByteCount * 8;

  // 约束写成齐次式：crc16(前 N-2 字节) XOR 帧内 CRC 字节 = 0
  const baseBytes = bitsToBytes(base);
  const baseCrc = crc16(baseBytes.slice(0, dataByteCount));
  const baseFrameCrc = (baseBytes[dataByteCount] << 8) | baseBytes[dataByteCount + 1];
  const baseResidual = baseCrc ^ baseFrameCrc;

  // 列向量：数据位翻转只改变 crc16 的输出；帧内 16 个 CRC 位是被校验对象，系数恒为 1
  const columns = variables.map((frameIndex, order) => {
    let delta;
    if (frameIndex >= crcFirstBit) {
      // 该自由变量本身是帧内 CRC 的某个比特，对残差对应位的贡献为 1
      delta = 1 << (15 - (frameIndex - crcFirstBit));
    } else {
      const trial = base.slice();
      trial[frameIndex] = 1;
      const trialCrc = crc16(bitsToBytes(trial).slice(0, dataByteCount));
      delta = baseCrc ^ trialCrc;
    }
    return { order, delta, frameIndex };
  });

  // 右端项为 baseResidual：使自由变量取 0 的基线残差被各变量贡献抵消
  const equations = [];
  for (let crcBit = 0; crcBit < 16; crcBit++) {
    let row = BigInt(baseResidual & (1 << crcBit) ? 1 : 0) << BigInt(variables.length);
    for (const { delta, order } of columns) {
      if (delta & (1 << crcBit)) row |= 1n << BigInt(order);
    }
    equations.push(row);
  }
  const solved = solveLinearSystem(equations, variables.length);
  if (!solved) return { free, solutions: [], nullity: null };
  const nullity = solved.nullBasis.length;

  // 待核位 = 需要人工回原始记录核对的不可靠符号数；它或解空间维数超上限都只报结构，不展开猜值
  if (!materialize || free.length > MAX_RECHECK_BITS || nullity > MAX_RECHECK_BITS) {
    return { free, solutions: [], nullity, truncated: free.length > MAX_RECHECK_BITS || nullity > MAX_RECHECK_BITS };
  }

  const solutions = [];
  for (let mask = 0; mask < (1 << nullity); mask++) {
    const values = solved.particular.slice();
    // 第 k 个零空间基对应 solved.freeVars[k]，不能按变量顺序套用
    solved.freeVars.forEach((variable, basisIndex) => {
      if (!(mask & (1 << basisIndex))) return;
      solved.nullBasis[basisIndex].forEach((value, index) => { values[index] ^= value; });
    });
    const bits = base.slice();
    variables.forEach((frameIndex, order) => { bits[frameIndex] = values[order]; });
    const bytes = bitsToBytes(bits);
    const payload = bytes.slice(1, 1 + length);
    solutions.push({ length, bits, free: free.slice(), payload, display: displayPayload(payload) });
  }
  return { free, solutions, nullity };
}

// 枚举出落在原长度范围、录音装得下、尾音静音、且能通过原校验的全部完整解释
// materialize=false 时只返回每个可行长度的解空间结构（nullity），不展开具体解释
export function enumerateInterpretations(context, materialize = true) {
  const { samples, sync, symbols } = context;
  if (!sync) return { interpretations: [], feasible: [], overLimit: [] };
  const interpretations = [];
  const feasible = [];
  const overLimit = [];
  for (let length = 1; length <= MAX_PAYLOAD; length++) {
    const count = frameSymbolCount(length);
    // 缺样点的符号不能补造：候选范围内任何符号超出录音即淘汰
    if (count > symbols.length || symbols.slice(0, count).some(symbol => symbol.missing)) continue;
    const frameEnd = symbolSampleStart(sync.start, count);
    // 录音里确实装得下，且不能把仍在响的半截码当成静音
    if (frameEnd > samples.length || !tailIsSilent(samples, frameEnd)) continue;

    const result = solveLength(length, count, symbols, materialize);
    if (result.nullity === null) continue; // 约束不相容
    if (result.truncated) {
      overLimit.push({ length, freeBits: result.free.length, nullity: result.nullity });
    } else if (materialize) {
      interpretations.push(...result.solutions);
    } else {
      feasible.push({ length, freeBits: result.free.length, nullity: result.nullity });
    }
  }
  return { interpretations, feasible, overLimit };
}

// 找出所有解释共同拥有的待核位置（可靠位在所有解释里同值，不可能参与区分）
function commonFreePositions(interpretations) {
  if (!interpretations.length) return [];
  let common = new Set(interpretations[0].free);
  for (const candidate of interpretations.slice(1)) {
    const owned = new Set(candidate.free);
    common = new Set([...common].filter(position => owned.has(position)));
  }
  return [...common].sort((a, b) => a - b);
}

function differAt(left, right, position) {
  return position < left.bits.length && position < right.bits.length && left.bits[position] !== right.bits[position];
}

// 在公共待核位置里选尽可能少的一组，使任意两种解释在所选位置至少一处不同
function minimumDistinguishingSet(interpretations, common) {
  const pairs = [];
  for (let i = 0; i < interpretations.length; i++) {
    for (let j = i + 1; j < interpretations.length; j++) {
      const options = common.filter(position => differAt(interpretations[i], interpretations[j], position));
      if (!options.length) return { feasible: false, pairs: [[i, j]] };
      pairs.push({ i, j, options: new Set(options) });
    }
  }
  if (!pairs.length) return { feasible: true, chosen: [] };

  // 按可选位置最少的解释对排序，回溯找规模最小的集合覆盖
  pairs.sort((a, b) => a.options.size - b.options.size);
  let best = null;
  const chosen = [];
  const visit = pairIndex => {
    if (best !== null && chosen.length >= best.length) return;
    if (pairIndex === pairs.length) { best = chosen.slice(); return; }
    const pair = pairs[pairIndex];
    if (chosen.some(position => pair.options.has(position))) return visit(pairIndex + 1);
    for (const position of pair.options) {
      if (chosen.includes(position)) continue;
      chosen.push(position);
      visit(pairIndex + 1);
      chosen.pop();
      if (best !== null && best.length <= 1) return;
    }
  };
  visit(0);
  return best === null ? { feasible: false, pairs: [] } : { feasible: true, chosen: best };
}

const withRanges = (context, positions) => positions.map(frameIndex => ({
  frameIndex,
  byteIndex: Math.floor(frameIndex / 8),
  bitInByte: frameIndex % 8,
  sampleStart: symbolSampleStart(context.sync.start, frameIndex),
  sampleEnd: symbolSampleStart(context.sync.start, frameIndex) + SYMBOL
}));

const maxOf = values => values.reduce((max, value) => Math.max(max, value), 0);

// 依据当前解释集合生成补测计划；observations 为操作员核对后填回的 {帧内符号序号: 0|1}
export function buildRecheckPlan(buffer, observations = {}) {
  const context = recheckContext(buffer);
  if (!context.sync) {
    return { status: 'no-leader', note: '录音前两秒内没有识别到完整前导，无法沿用前导定位补测。', interpretations: [] };
  }

  for (const [key, value] of Object.entries(observations)) {
    if (!/^\d+$/.test(key) || (value !== 0 && value !== 1)) {
      return { status: 'invalid-observation', note: `核对结果位置 ${key} 非法，位置必须是非负整数、值必须是 0 或 1。`, interpretations: [] };
    }
  }

  // 第一遍只做结构分析（不展开 2^nullity 个解释），判断可行性与待核位规模
  const structural = enumerateInterpretations(context, false);
  // 待核位口径：需要人工回原始记录核对的不可靠符号数，而非解空间维数
  const pendingTotal = maxOf(structural.feasible.map(item => item.freeBits)
    .concat(structural.overLimit.map(item => item.freeBits)));

  if (!structural.feasible.length) {
    if (structural.overLimit.length) {
      return {
        status: 'too-many',
        note: `可能长度内最多有 ${pendingTotal} 个待核位，超过 ${MAX_RECHECK_BITS} 个的出计划上限，仅提示不出补测计划。`,
        syncStart: context.sync.start,
        possibleLengths: structural.overLimit.map(item => item.length),
        pendingTotal,
        interpretations: [],
        overLimit: structural.overLimit,
        selected: []
      };
    }
    return {
      status: 'no-solution',
      note: '原长度范围内没有任何完整解释能通过原校验：候选符号缺样点、尾音仍在响，或可靠位与校验无法同时满足，无解。',
      syncStart: context.sync.start,
      interpretations: [],
      selected: []
    };
  }

  if (structural.overLimit.length) {
    return {
      status: 'too-many',
      note: `可能长度内最多有 ${pendingTotal} 个待核位，超过 ${MAX_RECHECK_BITS} 个的出计划上限，仅提示不出补测计划。`,
      syncStart: context.sync.start,
      possibleLengths: structural.feasible.map(item => item.length)
        .concat(structural.overLimit.map(item => item.length)).sort((a, b) => a - b),
      pendingTotal,
      interpretations: [],
      overLimit: structural.overLimit,
      selected: []
    };
  }

  // 所有候选长度都在上限内，才展开全部通过原校验的完整解释
  const all = enumerateInterpretations(context, true).interpretations;

  const observationEntries = Object.entries(observations).map(([key, value]) => [Number(key), value]);
  const surviving = [];
  const conflicts = [];
  for (const interpretation of all) {
    const mismatches = observationEntries.filter(([position, value]) =>
      position >= interpretation.bits.length || interpretation.bits[position] !== value);
    if (!mismatches.length) surviving.push(interpretation);
    else for (const [position, observed] of mismatches) {
      conflicts.push({ length: interpretation.length, position, observed,
        expected: position < interpretation.bits.length ? interpretation.bits[position] : null });
    }
  }

  if (!surviving.length) {
    return {
      status: 'inconsistent',
      note: '填回的核对结果与所有通过原校验的完整解释都不一致，原始采集记录与录音或校验前提存在矛盾。',
      interpretations: [],
      conflicts
    };
  }

  const possibleLengths = [...new Set(surviving.map(item => item.length))].sort((a, b) => a - b);
  const survivingPending = maxOf(surviving.map(item => item.free.length));

  const summary = surviving.map(item => ({
    length: item.length,
    freeBits: item.free.length,
    payload: item.display
  }));

  if (surviving.length === 1) {
    const only = surviving[0];
    return {
      status: 'unique',
      note: '通过原校验的完整解释只剩一种；补测收敛，无需再核对其他符号。',
      syncStart: context.sync.start,
      possibleLengths,
      pendingTotal: survivingPending,
      interpretations: summary,
      selected: [],
      unique: { length: only.length, payload: only.display }
    };
  }

  const common = commonFreePositions(surviving);
  const result = minimumDistinguishingSet(surviving, common);
  if (!result.feasible) {
    return {
      status: 'ambiguous',
      note: '这些解释的共同待核位置不足以分清它们：至少一对解释在所有共同位置取值相同，需回到更靠前的采集记录核对。',
      syncStart: context.sync.start,
      possibleLengths,
      pendingTotal: survivingPending,
      interpretations: summary,
      commonPositions: withRanges(context, common),
      selected: []
    };
  }

  return {
    status: 'plan',
    note: `仍有 ${surviving.length} 种通过原校验的完整解释，选中 ${result.chosen.length} 个待核符号即可一次区分；填回核对结果后可继续收敛。`,
    syncStart: context.sync.start,
    possibleLengths,
    pendingTotal: survivingPending,
    interpretations: summary,
    commonPositions: withRanges(context, common),
    selected: withRanges(context, result.chosen)
  };
}
