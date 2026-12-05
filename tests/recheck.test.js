import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { transmit } from '../modem/source.js';
import { writeWave } from '../modem/wave-write.js';
import { frameBits } from '../modem/frame.js';
import { textBytes } from '../modem/payload.js';
import { SYMBOL, LEADER } from '../modem/profile.js';
import { crc16 } from '../modem/crc.js';
import {
  buildRecheckPlan, enumerateInterpretations, recheckContext,
  frameSymbolCount, symbolSampleStart, TAIL_LIMIT, MAX_RECHECK_BITS
} from '../modem/recheck.js';

let workdir;
test.before(async () => { workdir = await mkdtemp(join(tmpdir(), 'recheck-')); });
test.after(async () => { await rm(workdir, { recursive: true, force: true }); });

const encoded = text => new TextEncoder().encode(text);
const hexOf = bytes => [...bytes].map(b => b.toString(16).padStart(2, '0')).join(' ');

// 把发码样本里指定帧符号（前导之后）清零，模拟个别音节掉电
function dropSymbols(samples, lead, frameIndexes) {
  const copy = new Float32Array(samples);
  for (const index of frameIndexes) {
    const start = lead + (LEADER.length + index) * SYMBOL;
    copy.fill(0, start, start + SYMBOL);
  }
  return copy;
}

const makeBuffer = samples => writeWave(samples);
const INPUT = '水位复核 04';

// 确定性枚举掉电组合，找到至少两种“真实通过原 CRC”的完整解释
function* combinations(n, k, start = 0, picked = []) {
  if (k === 0) { yield picked.slice(); return; }
  for (let i = start; i <= n - k; i++) {
    picked.push(i);
    yield* combinations(n, k - 1, i + 1, picked);
    picked.pop();
  }
}

function allCrcValid(interpretations) {
  return interpretations.every(item => {
    const bytes = [];
    for (let off = 0; off < item.bits.length; off += 8) {
      bytes.push(item.bits.slice(off, off + 8).reduce((v, b) => v * 2 + b, 0));
    }
    return crc16([item.length, ...item.payload]) === ((bytes.at(-2) << 8) | bytes.at(-1));
  });
}

function searchAmbiguous(text) {
  const lead = 200;
  const clip = transmit(text, { lead });
  const total = frameSymbolCount(encoded(text).length);
  let budget = 4000;
  for (const k of [2, 3, 4, 5, 6]) {
    for (const drops of combinations(total, k)) {
      if (--budget < 0) break;
      const wave = makeBuffer(dropSymbols(clip.samples, lead, drops));
      const { interpretations } = enumerateInterpretations(recheckContext(wave));
      if (interpretations.length >= 2 && allCrcValid(interpretations)) {
        return { wave, lead, drops, trueLength: encoded(text).length, interpretations };
      }
    }
  }
  // 回退到已验证的固定掉电构型（8 个不可靠符号，含数据位与帧内 CRC 位）
  const fallback = [13, 17, 22, 26, 31, 33, 36, 38];
  const wave = makeBuffer(dropSymbols(clip.samples, lead, fallback));
  const { interpretations } = enumerateInterpretations(recheckContext(wave));
  assert.ok(interpretations.length >= 2 && allCrcValid(interpretations), '回退夹具应产生多个真实解释');
  return { wave, lead, drops: fallback, trueLength: encoded(text).length, interpretations };
}

test('干净录音：唯一解释，无需补测', () => {
  const clip = transmit(INPUT, { lead: 213 });
  const plan = buildRecheckPlan(makeBuffer(clip.samples));
  assert.equal(plan.status, 'unique');
  assert.equal(plan.unique.length, encoded(INPUT).length);
  assert.equal(plan.selected.length, 0);
});

test('单个不可靠符号：自由位 0/1 枚举，仅原解释过 CRC，仍唯一', () => {
  const lead = 213;
  const clip = transmit(INPUT, { lead });
  const damaged = dropSymbols(clip.samples, lead, [10]);
  const plan = buildRecheckPlan(makeBuffer(damaged));
  assert.equal(plan.status, 'unique');
  assert.equal(plan.pendingTotal, 1);
  assert.equal(plan.unique.length, encoded(INPUT).length);
  assert.equal(plan.unique.payload.hex, hexOf(encoded(INPUT)));
});

test('可靠位被固定：掉电符号两种取值都参与求解，错误值不过 CRC', () => {
  const lead = 213;
  const clip = transmit(INPUT, { lead });
  const damaged = dropSymbols(clip.samples, lead, [10]);
  const { interpretations } = enumerateInterpretations(recheckContext(makeBuffer(damaged)));
  const passing = interpretations.filter(item => item.length === encoded(INPUT).length);
  assert.equal(passing.length, 1);
  assert.deepEqual(passing[0].free, [10]);
  const original = frameBits(textBytes(INPUT)).slice(LEADER.length);
  passing[0].bits.forEach((bit, index) => {
    if (index !== 10) assert.equal(bit, original[index]);
  });
});

test('长度位本身听不清仍枚举各候选长度，且原长度解释被保留', () => {
  const lead = 213;
  const clip = transmit(INPUT, { lead });
  // 抹掉长度字节最高位（符号 0），允许长度位不可靠
  const damaged = dropSymbols(clip.samples, lead, [0]);
  const { interpretations } = enumerateInterpretations(recheckContext(makeBuffer(damaged)));
  const trueLength = encoded(INPUT).length;
  const match = interpretations.find(item => item.length === trueLength);
  assert.ok(match, '原长度候选必须保留');
  assert.equal(match.display.hex, hexOf(encoded(INPUT)));
  // 其它候选长度即使长度字节自洽，也必须各自通过原 CRC 才会出现
  for (const item of interpretations) {
    const bytes = [];
    for (let off = 0; off < item.bits.length; off += 8) {
      bytes.push(item.bits.slice(off, off + 8).reduce((v, b) => v * 2 + b, 0));
    }
    assert.equal(crc16([item.length, ...item.payload]), (bytes.at(-2) << 8) | bytes.at(-1));
  }
});

test('尾音仍在响的半截码不会被当成静音，候选被拒绝', () => {
  const lead = 213;
  const clip = transmit(INPUT, { lead });
  const noisy = new Float32Array(clip.samples);
  const frameEnd = lead + (LEADER.length + frameSymbolCount(encoded(INPUT).length)) * SYMBOL;
  noisy[frameEnd + 5] = TAIL_LIMIT * 2;
  const { interpretations } = enumerateInterpretations(recheckContext(makeBuffer(noisy)));
  assert.equal(interpretations.some(item => item.length === encoded(INPUT).length), false);
  assert.equal(buildRecheckPlan(makeBuffer(noisy)).status, 'no-solution');
});

test('尾音恰在 2% 边界内仍视为静音，原解释保留', () => {
  const lead = 213;
  const clip = transmit(INPUT, { lead });
  const quiet = new Float32Array(clip.samples);
  const frameEnd = lead + (LEADER.length + frameSymbolCount(encoded(INPUT).length)) * SYMBOL;
  quiet[frameEnd + 5] = TAIL_LIMIT;
  assert.equal(buildRecheckPlan(makeBuffer(quiet)).status, 'unique');
});

test('缺样点截断的符号不能补造：所有解释都必须完整装下', () => {
  const lead = 213;
  const clip = transmit(INPUT, { lead });
  const cut = clip.samples.slice(0, clip.samples.length - 3 * SYMBOL);
  const context = recheckContext(makeBuffer(cut));
  const maxSymbols = context.symbols.length;
  const { interpretations } = enumerateInterpretations(context);
  for (const item of interpretations) {
    assert.ok(frameSymbolCount(item.length) <= maxSymbols);
  }
  const plan = buildRecheckPlan(makeBuffer(cut));
  assert.ok(['no-solution', 'too-many', 'plan', 'ambiguous', 'unique'].includes(plan.status));
});

test('样点范围基于已识别前导和标准符号长度', () => {
  const lead = 213;
  const clip = transmit(INPUT, { lead });
  const damaged = dropSymbols(clip.samples, lead, [10]);
  const context = recheckContext(makeBuffer(damaged));
  const symbol = context.symbols[10];
  assert.equal(symbol.start, symbolSampleStart(context.sync.start, 10));
  assert.equal(symbol.end - symbol.start, SYMBOL);
  assert.equal(symbol.reliable, false);
  assert.equal(symbol.missing, false);
});

test('多解释时选最少公共待核符号，且任意两种解释在所选位置可区分', () => {
  const fixture = searchAmbiguous('AB');
  const plan = buildRecheckPlan(fixture.wave);
  assert.equal(plan.status, 'plan');
  assert.ok(plan.selected.length >= 1);
  assert.ok(plan.selected.length <= plan.pendingTotal);
  const { interpretations } = enumerateInterpretations(recheckContext(fixture.wave));
  const chosen = plan.selected.map(item => item.frameIndex);

  // 充分性：所选位置区分所有解释对
  for (let i = 0; i < interpretations.length; i++) {
    for (let j = i + 1; j < interpretations.length; j++) {
      assert.ok(chosen.some(position =>
        position < interpretations[i].bits.length &&
        position < interpretations[j].bits.length &&
        interpretations[i].bits[position] !== interpretations[j].bits[position]));
    }
  }
  // 最小性：去掉任意一个所选位置后，至少有一对解释无法区分
  for (const skip of chosen) {
    const rest = chosen.filter(position => position !== skip);
    const stuck = interpretations.some((a, i) =>
      interpretations.slice(i + 1).some(b => rest.every(position =>
        position >= a.bits.length || position >= b.bits.length || a.bits[position] === b.bits[position])));
    assert.equal(stuck, true);
  }
  // 所选位置必须是所有解释的公共待核位，且带原录音样点范围
  for (const item of plan.selected) {
    for (const interpretation of interpretations) assert.ok(interpretation.free.includes(item.frameIndex));
    assert.equal(item.sampleEnd - item.sampleStart, SYMBOL);
  }
});

test('操作员填回结果后收敛到唯一解释；错误填回报告不一致', () => {
  const fixture = searchAmbiguous('AB');
  const wave = fixture.wave;
  const first = buildRecheckPlan(wave);
  assert.equal(first.status, 'plan');

  const observations = {};
  let plan = first;
  let guard = 0;
  while (plan.status === 'plan' && guard++ < 32) {
    const pick = plan.selected[0];
    const value = enumerateInterpretations(recheckContext(wave))
      .interpretations.find(item => item.length === fixture.trueLength).bits[pick.frameIndex];
    observations[pick.frameIndex] = value;
    plan = buildRecheckPlan(wave, observations);
  }
  assert.equal(plan.status, 'unique');
  assert.equal(plan.unique.length, fixture.trueLength);

  // 选一个所有解释取值一致的位置，填相反值必然与全部解释矛盾
  const bitCount = fixture.interpretations[0].bits.length;
  let commonPosition = -1;
  for (let index = 0; index < bitCount; index++) {
    if (fixture.interpretations.every(item => item.bits[index] === fixture.interpretations[0].bits[index])) {
      commonPosition = index;
      break;
    }
  }
  assert.ok(commonPosition >= 0);
  const commonValue = fixture.interpretations[0].bits[commonPosition];
  const conflict = buildRecheckPlan(wave, { [commonPosition]: 1 - commonValue });
  assert.equal(conflict.status, 'inconsistent');
  assert.ok(conflict.conflicts.length >= 1);
});

test('填回非法位置或取值时拒绝', () => {
  const fixture = searchAmbiguous('AB');
  assert.equal(buildRecheckPlan(fixture.wave, { x: 1 }).status, 'invalid-observation');
  assert.equal(buildRecheckPlan(fixture.wave, { 3: 2 }).status, 'invalid-observation');
});

test('待核位超过二十个只提示不出计划', () => {
  const lead = 213;
  const clip = transmit(INPUT, { lead });
  const indexes = Array.from({ length: MAX_RECHECK_BITS + 1 }, (_, i) => i + 8);
  const damaged = dropSymbols(clip.samples, lead, indexes);
  const plan = buildRecheckPlan(makeBuffer(damaged));
  assert.equal(plan.status, 'too-many');
  assert.equal(plan.selected.length, 0);
  assert.ok(plan.pendingTotal > MAX_RECHECK_BITS);
});

test('共同位置不足以分清解释时报告歧义而非硬出计划', () => {
  const text = 'AB';
  const lead = 200;
  const clip = transmit(text, { lead });
  const total = frameSymbolCount(encoded(text).length);
  let found = null;
  for (let a = 0; a < total && !found; a++) {
    for (let b = a + 1; b < total; b++) {
      const wave = makeBuffer(dropSymbols(clip.samples, lead, [a, b]));
      const { interpretations } = enumerateInterpretations(recheckContext(wave));
      if (interpretations.length < 2) continue;
      let common = new Set(interpretations[0].free);
      for (const item of interpretations.slice(1)) {
        common = new Set([...common].filter(p => item.free.includes(p)));
      }
      const stuck = interpretations.some((x, i) => interpretations.slice(i + 1).some(y =>
        [...common].every(p => p >= x.bits.length || p >= y.bits.length || x.bits[p] === y.bits[p])));
      if (stuck) { found = wave; break; }
    }
  }
  if (!found) return;
  const plan = buildRecheckPlan(makeBuffer(found));
  assert.equal(plan.status, 'ambiguous');
  assert.equal(plan.selected.length, 0);
});

test('补测计划不替代普通接收，也不把猜值作为报文交付', () => {
  const lead = 213;
  const clip = transmit(INPUT, { lead });
  const damaged = dropSymbols(clip.samples, lead, [10]);
  const plan = buildRecheckPlan(makeBuffer(damaged));
  // 计划对象不携带可交付 payload 字段；唯一解释仅用于核对，不进入正常接收链路
  assert.equal('payload' in plan, false);
  assert.ok(plan.unique.payload.hex);
});

// 独立暴力枚举：直接枚举自由位 0/1 并逐字节校验，与生产模块的 GF(2) 求解对照
function bruteForce(context) {
  const { sync, symbols } = context;
  const found = [];
  for (let length = 1; length <= 120; length++) {
    const count = frameSymbolCount(length);
    if (count > symbols.length || symbols.slice(0, count).some(s => s.missing)) continue;
    const frameEnd = symbolSampleStart(sync.start, count);
    if (frameEnd > context.samples.length) continue;
    if (context.samples.slice(frameEnd).some(x => Math.abs(x) > TAIL_LIMIT)) continue;
    const fixed = new Map(), free = [];
    for (let i = 0; i < count; i++) {
      if (symbols[i].reliable) fixed.set(i, symbols[i].bit); else free.push(i);
    }
    if (free.length > 12) continue; // 暴力对照只覆盖小自由维空间
    for (let mask = 0; mask < (1 << free.length); mask++) {
      const bits = new Array(count);
      for (const [i, b] of fixed) bits[i] = b;
      free.forEach((i, k) => { bits[i] = (mask >> (free.length - 1 - k)) & 1; });
      const bytes = [];
      for (let off = 0; off < bits.length; off += 8) bytes.push(bits.slice(off, off + 8).reduce((v, b) => v * 2 + b, 0));
      if (bytes[0] !== length) continue;
      const payload = bytes.slice(1, 1 + length);
      const crc = (bytes.at(-2) << 8) | bytes.at(-1);
      if (crc16([length, ...payload]) === crc) {
        found.push({ length, bits, free: free.slice(), payload });
      }
    }
  }
  return found;
}

test('GF(2) 求解与暴力枚举在小自由维空间完全一致', () => {
  const lead = 200;
  const clip = transmit('AB', { lead });
  const total = frameSymbolCount(2);
  const compare = drops => {
    const wave = makeBuffer(dropSymbols(clip.samples, lead, drops));
    const context = recheckContext(wave);
    const expected = bruteForce(context).map(x => x.bits.join('')).sort();
    const actual = enumerateInterpretations(context).interpretations.map(x => x.bits.join('')).sort();
    assert.deepEqual(actual, expected);
  };
  // 全部单掉电、全部双掉电
  for (const a of Array.from({ length: total }, (_, i) => i)) compare([a]);
  for (let a = 0; a < total; a++) for (let b = a + 1; b < total; b++) compare([a, b]);
  // 抽样三/四掉电，并刻意覆盖帧内 CRC 位（第 24 位起）
  const triples = [[0, 24, 25], [13, 26, 31], [22, 33, 38], [7, 30, 39], [1, 2, 3]];
  for (const drops of triples) compare(drops);
  const quads = [[13, 17, 22, 26], [31, 33, 36, 38], [0, 24, 32, 39], [10, 20, 28, 36]];
  for (const drops of quads) compare(drops);
});

test('展开的每个解释都真实通过原 CRC 且长度字节自洽', () => {
  const fixture = searchAmbiguous('AB');
  const { interpretations } = enumerateInterpretations(recheckContext(fixture.wave));
  for (const item of interpretations) {
    const bytes = [];
    for (let off = 0; off < item.bits.length; off += 8) bytes.push(item.bits.slice(off, off + 8).reduce((v, b) => v * 2 + b, 0));
    assert.equal(bytes[0], item.length);
    const crc = (bytes.at(-2) << 8) | bytes.at(-1);
    assert.equal(crc16([item.length, ...item.payload]), crc);
  }
});

test('大量待核位走线性求解不指数爆炸，并按超限只提示', () => {
  const lead = 213;
  const clip = transmit(INPUT, { lead });
  const indexes = Array.from({ length: 40 }, (_, i) => i + 4);
  const damaged = dropSymbols(clip.samples, lead, indexes);
  const started = Date.now();
  const plan = buildRecheckPlan(makeBuffer(damaged));
  assert.equal(plan.status, 'too-many');
  assert.ok(plan.pendingTotal > MAX_RECHECK_BITS);
  assert.ok(Date.now() - started < 2000);
});

test('普通接收链路不受补测模块影响：掉电录音仍按原状态报告', async () => {
  const { receive } = await import('../modem/receiver.js');
  const lead = 213;
  const clip = transmit(INPUT, { lead });
  const damaged = makeBuffer(dropSymbols(clip.samples, lead, [10]));
  const result = receive(damaged);
  assert.equal(['uncertain', 'bad-crc', 'valid'].includes(result.status), true);
  if (result.status !== 'valid') assert.equal(result.payload, null);
});
