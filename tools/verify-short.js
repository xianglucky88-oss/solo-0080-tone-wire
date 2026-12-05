// 短短信格式验收脚本：所有结论都来自写出的真实 WAV 文件的采样分析，
// 不依据编码后的文本判断。运行：npm run verify 或 node tools/verify-short.js
//
// 覆盖题目要求的五项验收：
//   A. 全同的最长正文（120 个 0x00）短格式 WAV：实际符号数/频率/连音/往返；
//   B. 一次需要缩尾静音的请求（请求尾静音 16000 -> 缩到 2300，整文件恰 14 秒），
//      并核对前置静音样点数原样保留、不可行请求被清楚拒绝；
//   C. 前导交界恰好三连（实际录音频率序列 1200,2200,2200,2200,1200）；
//   D. 长串中仅一个符号被改坏的非法 WAV：收端先判非法、不回退旧格式，
//      独立采样分析在录音中定位到同一处连音违规，且与原录音只有一个符号不同；
//   E. 一个旧格式 WAV（同样 120 个全同字节，含 963 连音）仍按旧规则读出。
// 另含 L=1..120 的 1.4 倍预算/可逆编码穷举、抽样真实 WAV 往返和内置场景回归。

import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { transmitBytes } from '../modem/source.js';
import { receive } from '../modem/receiver.js';
import { frameBits } from '../modem/frame.js';
import { modulate } from '../modem/oscillator.js';
import { pad } from '../modem/padding.js';
import { writeWave } from '../modem/wave-write.js';
import {
  shortFrameBits,
  inspectShortFrame,
  shortFrameSymbolCount,
  oldFrameSymbolCount,
  shortSizeLimit,
  maxConsecutiveRun,
  SHORT_BLOCK,
  SHORT_MAX_RUN
} from '../modem/short-code.js';
import { LEADER, RATE, SYMBOL, TONES, MAX_PAYLOAD, MAX_RECORDING } from '../modem/profile.js';
import { scenarios } from './scenarios.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'verify-out');
await mkdir(outDir, { recursive: true });

const results = [];
let failures = 0;
function check(id, name, condition, detail = '') {
  const pass = Boolean(condition);
  if (!pass) failures++;
  results.push({ id, name, pass, detail: typeof detail === 'string' ? detail : JSON.stringify(detail) });
  console.log(`${pass ? 'PASS' : 'FAIL'}  [${id}] ${name}${detail ? `  ——  ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`);
  return pass;
}
const freqOf = bit => TONES[bit];
const bitSequence = windows => windows.map(w => w.bit);
function runInfo(bits) { return maxConsecutiveRun(bits); }

// ---- 独立 WAV 解析（不经过 modem/wave-read） ----
function parseWav(buffer) {
  const view = new DataView(buffer);
  const tag = offset => String.fromCharCode(view.getUint8(offset), view.getUint8(offset + 1), view.getUint8(offset + 2), view.getUint8(offset + 3));
  if (buffer.byteLength < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('不是 RIFF/WAVE 文件');
  const riffEnd = 8 + view.getUint32(4, true);
  let offset = 12;
  let fmt = null;
  let data = null;
  while (offset + 8 <= riffEnd) {
    const id = tag(offset);
    const length = view.getUint32(offset + 4, true);
    const start = offset + 8;
    if (id === 'fmt ') fmt = { start, length };
    if (id === 'data') data = { start, length };
    offset = start + length + (length % 2);
  }
  if (!fmt || !data) throw new Error('WAV 缺少 fmt/data 块');
  const sampleRate = view.getUint32(fmt.start + 4, true);
  const channels = view.getUint16(fmt.start + 2, true);
  const bitsPerSample = view.getUint16(fmt.start + 14, true);
  const count = data.length / 2;
  const samples = new Int16Array(count);
  for (let i = 0; i < count; i++) samples[i] = view.getInt16(data.start + 2 * i, true);
  return { sampleRate, channels, bitsPerSample, samples, dataSamples: count, wavBytes: buffer.byteLength };
}

// ---- 独立双频能量分类（与 modem/quadrature 同数学但本脚本自写，直接读采样） ----
function classifyWindow(samples, start) {
  const energy = [0, 0];
  for (let tone = 0; tone < 2; tone++) {
    let i = 0;
    let q = 0;
    const frequency = TONES[tone];
    for (let n = 0; n < SYMBOL; n++) {
      const amplitude = samples[start + n] / 32768;
      const angle = 2 * Math.PI * frequency * n / RATE;
      i += amplitude * Math.cos(angle);
      q += amplitude * Math.sin(angle);
    }
    energy[tone] = 4 * (i * i + q * q) / (SYMBOL * SYMBOL);
  }
  const bit = energy[1] > energy[0] ? 1 : 0;
  return {
    bit,
    frequency: freqOf(bit),
    level: Math.max(energy[0], energy[1]),
    confidence: Math.abs(energy[1] - energy[0]) / Math.max(energy[0] + energy[1], 1e-10)
  };
}
function extractSymbols(parsed, origin, count) {
  const windows = [];
  for (let k = 0; k < count; k++) windows.push(classifyWindow(parsed.samples, origin + k * SYMBOL));
  return windows;
}
function countToneWindows(parsed, origin, maxCount) {
  let count = 0;
  for (let k = 0; k < maxCount; k++) {
    const window = classifyWindow(parsed.samples, origin + k * SYMBOL);
    if (window.level < 0.0004) break;
    count++;
  }
  return count;
}
function countNonZero(samples, from, to) {
  let n = 0;
  for (let i = from; i < to; i++) if (samples[i] !== 0) n++;
  return n;
}
function crc16Independent(bytes) {
  let crc = 0xffff;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit++) crc = ((crc << 1) ^ ((crc & 0x8000) ? 0x1021 : 0)) & 0xffff;
  }
  return crc;
}
async function writeArtifact(name, wave) {
  const path = join(outDir, name);
  await writeFile(path, Buffer.from(wave));
  const file = await readFile(path);
  // readFile 可能返回池化 Buffer；切出与文件等长的独立 ArrayBuffer 供生产收端/解析使用
  const arrayBuffer = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength);
  return { path, bytes: file.length, arrayBuffer };
}
function frequencyTally(bits) {
  const at1200 = bits.filter(bit => bit === 0).length;
  return { symbols: bits.length, '1200Hz': at1200, '2200Hz': bits.length - at1200 };
}

console.log('=== 耳线检波 · 短短信格式 WAV 级验收 ===');
console.log(`产物目录：${outDir}\n`);

const ZERO_BODY = new Uint8Array(MAX_PAYLOAD); // 120 个全同 0x00（旧格式下会形成 963 连音）
const LEAD = 213;
const TAIL = 120;
const SHORT_SYMBOLS = shortFrameSymbolCount(MAX_PAYLOAD); // 1369
const OLD_SYMBOLS = oldFrameSymbolCount(MAX_PAYLOAD);     // 1000

// ---------------------------------------------------------------- A. 全同最长正文
const caseA = transmitBytes(ZERO_BODY, { format: 'short', lead: LEAD, tail: TAIL });
const artifactA = await writeArtifact('short-all-zero-120.wav', caseA.wave);
const parsedA = parseWav(artifactA.arrayBuffer);
const recA = receive(artifactA.arrayBuffer);
const windowsA = extractSymbols(parsedA, LEAD, SHORT_SYMBOLS);
const actualBitsA = bitSequence(windowsA);
const toneCountA = countToneWindows(parsedA, LEAD, SHORT_SYMBOLS + 4);
const runA = runInfo(actualBitsA);
const tallyA = frequencyTally(actualBitsA);
const independentCrcA = crc16Independent([MAX_PAYLOAD, ...ZERO_BODY]);

check('A1-wav-format', 'A  WAV 为 8kHz/单声道/16bit 且数据样点数与帧相符',
  parsedA.sampleRate === RATE && parsedA.channels === 1 && parsedA.bitsPerSample === 16 &&
  parsedA.dataSamples === caseA.samples.length && parsedA.wavBytes === caseA.wave.byteLength,
  { rate: parsedA.sampleRate, channels: parsedA.channels, bits: parsedA.bitsPerSample, dataSamples: parsedA.dataSamples });
check('A2-receive-valid', 'A  生产收端对真实 WAV 判决 valid（短格式）',
  recA.status === 'valid' && recA.format === 'short' && recA.payload?.hex?.split(' ').length === MAX_PAYLOAD &&
  recA.payload.hex.split(' ').every(h => h === '00'),
  { status: recA.status, format: recA.format, start: recA.diagnostics.start, examined: recA.diagnostics.examined });
check('A3-sync-start', 'A  收端样点级起点与请求前置静音一致（213）', recA.diagnostics.start === LEAD && recA.diagnostics.score === 1,
  { start: recA.diagnostics.start, score: recA.diagnostics.score });
check('A4-actual-symbol-count', 'A  独立采样分析在真实录音中数出 1369 个符号窗（含前导）',
  toneCountA === SHORT_SYMBOLS && windowsA.length === SHORT_SYMBOLS,
  { countedToneWindows: toneCountA, expected: SHORT_SYMBOLS });
check('A5-actual-frequencies-match-encoding', 'A  每个实际符号的频率判决与生产帧符号逐位一致（不凭编码文本）',
  actualBitsA.length === caseA.bits.length && actualBitsA.every((bit, i) => bit === caseA.bits[i]),
  tallyA);
check('A6-no-run-over-3', 'A  真实录音全串最长同频连音 ≤ 3', runA.max <= SHORT_BLOCK && runA.max === 3, runA);
check('A7-crc-over-recovered-data', 'A  收端校验值等于对恢复原始数据 [120, 0x00×120] 独立重算的 CRC',
  recA.diagnostics.crc.expected === independentCrcA && recA.diagnostics.crc.actual === independentCrcA,
  { receiver: recA.diagnostics.crc, independent: independentCrcA.toString(16) });
check('A8-receiver-symbol-agreement', 'A  收端逐符号判决与独立分析在后导区 1353 个符号上完全一致',
  Array.isArray(recA.symbols) && recA.symbols.length === SHORT_SYMBOLS - LEADER.length - 0 &&
  recA.symbols.map(s => s.bit).every((bit, i) => bit === actualBitsA[LEADER.length + i]),
  { receiverRegionSymbols: recA.symbols.length, regionExpected: SHORT_SYMBOLS - LEADER.length });

// ---------------------------------------------------------------- C. 前导交界恰好三连
const junctionFrame = actualBitsA.slice(13, 18); // 帧符号 13..17：LEADER[13..15] + 识别位/首码字前两位
const junctionFreqs = windowsA.slice(13, 18).map(w => w.frequency);
check('C1-junction-sequence', 'C  前导交界实际频率为 1200,2200,2200,2200,1200（末尾前导两位+识别位三连）',
  junctionFrame.join('') === '01110' && junctionFreqs.join(',') === '1200,2200,2200,2200,1200',
  { bits: junctionFrame.join(''), frequencies: junctionFreqs });
const junctionRun = runInfo(actualBitsA.slice(13, 17)); // 索引 14..16 的三连
check('C2-junction-exactly-three', 'C  交界 2200Hz 连音恰好 3 个符号，两侧均被 1200Hz 断开',
  actualBitsA[13] === 0 && actualBitsA[14] === 1 && actualBitsA[15] === 1 && actualBitsA[16] === 1 && actualBitsA[17] === 0 &&
  runInfo(actualBitsA.slice(14, 17)).max === 3,
  { runStart: 14, runEnd: 16, length: 3 });

// ---------------------------------------------------------------- B. 缩尾静音
const caseB = transmitBytes(ZERO_BODY, { format: 'short', lead: 180, tail: 16000 });
const expectedTailB = MAX_RECORDING - 180 - SHORT_SYMBOLS * SYMBOL; // 2300
const artifactB = await writeArtifact('short-tail-shrink.wav', caseB.wave);
const parsedB = parseWav(artifactB.arrayBuffer);
const recB = receive(artifactB.arrayBuffer);
const windowsB = extractSymbols(parsedB, 180, SHORT_SYMBOLS);
const actualBitsB = bitSequence(windowsB);
check('B1-shrink-arithmetic', 'B  请求尾静音 16000 超 14 秒，只把尾部缩到可留最大值 2300',
  caseB.padding.shrunk === true && caseB.padding.requestedTail === 16000 && caseB.padding.tail === expectedTailB &&
  caseB.padding.tail === 2300 && caseB.samples.length === MAX_RECORDING,
  caseB.padding);
check('B2-wav-exactly-14s', 'B  写出的 WAV 数据恰为 112000 样点（14.000 秒），元数据相符',
  parsedB.dataSamples === MAX_RECORDING && parsedB.wavBytes === 44 + MAX_RECORDING * 2,
  { dataSamples: parsedB.dataSamples, seconds: parsedB.dataSamples / RATE, wavBytes: parsedB.wavBytes });
check('B3-lead-silence-preserved', 'B  前置静音 180 样点原样保留（录音开头全零）',
  countNonZero(parsedB.samples, 0, 180) === 0, { lead: 180, nonZero: countNonZero(parsedB.samples, 0, 180) });
const tailStartB = 180 + SHORT_SYMBOLS * SYMBOL;
const lastWindowB = classifyWindow(parsedB.samples, tailStartB - SYMBOL);
check('B4-tail-silence-only-shrunk', 'B  缩后尾部 2300 样点全为静音，最后一个帧符号窗仍有正常双频能量（帧未被裁切）',
  countNonZero(parsedB.samples, tailStartB, MAX_RECORDING) === 0 && lastWindowB.level > 0.1 && lastWindowB.confidence > 0.46,
  { tailRange: [tailStartB, MAX_RECORDING], tailNonZero: countNonZero(parsedB.samples, tailStartB, MAX_RECORDING), lastWindow: { bit: lastWindowB.bit, level: Number(lastWindowB.level.toFixed(3)), confidence: Number(lastWindowB.confidence.toFixed(3)) } });
check('B5-receive-after-shrink', 'B  缩尾后的真实 WAV 仍完整通过收端并恢复 120 个零字节',
  recB.status === 'valid' && recB.format === 'short' && recB.payload?.hex?.split(' ').length === 120 &&
  actualBitsB.every((bit, i) => bit === caseB.bits[i]) && runInfo(actualBitsB).max === 3,
  { status: recB.status, examined: recB.diagnostics.examined, maxRun: runInfo(actualBitsB).max });
const controlB = transmitBytes(ZERO_BODY, { format: 'short', lead: 180, tail: 120 });
check('B6-no-shrink-control', 'B  不超时的请求保留所请尾静音 120（对照组）',
  controlB.padding.shrunk === false && controlB.padding.tail === 120 && controlB.samples.length === 180 + SHORT_SYMBOLS * SYMBOL + 120,
  controlB.padding);
let refusalMessage = null;
try {
  transmitBytes(ZERO_BODY, { format: 'short', lead: 2 * RATE, tail: 120 }); // 16000 前置 + 完整帧 > 14s
  check('B7-impossible-refused', 'B  完整帧加前置静音都放不下时清楚说明并拒绝生成', false, '未抛错');
} catch (error) {
  refusalMessage = error.message;
  check('B7-impossible-refused', 'B  完整帧加前置静音都放不下时清楚说明并拒绝生成',
    /14\s*秒/.test(refusalMessage) && /上限|拒绝生成/.test(refusalMessage) && refusalMessage.includes(String(2 * RATE + SHORT_SYMBOLS * SYMBOL)),
    refusalMessage);
}

// ---------------------------------------------------------------- D. 单符号改坏的非法长串
const originalBitsD = [...caseA.bits];
let corruptPosition = -1;
let corruptRun = null;
for (let i = LEADER.length + SHORT_BLOCK * 20; i < LEADER.length + SHORT_BLOCK * 110; i++) {
  const trial = [...originalBitsD];
  trial[i] = 1 - trial[i];
  const run = runInfo(trial);
  if (run.max > SHORT_MAX_RUN) { corruptPosition = i; corruptRun = run; break; }
}
if (corruptPosition < 0) throw Error('未能构造单符号违规样例');
const corruptedBits = [...originalBitsD];
corruptedBits[corruptPosition] = 1 - corruptedBits[corruptPosition];
const corruptWave = writeWave(pad(modulate(corruptedBits, 0.65), LEAD, TAIL));
const artifactD = await writeArtifact('corrupt-one-symbol.wav', corruptWave);
const parsedD = parseWav(artifactD.arrayBuffer);
const recD = receive(artifactD.arrayBuffer);
const windowsD = extractSymbols(parsedD, LEAD, SHORT_SYMBOLS);
const actualBitsD = bitSequence(windowsD);
const runD = runInfo(actualBitsD);
const diffPositions = actualBitsD.map((bit, i) => (bit === actualBitsA[i] ? -1 : i)).filter(i => i >= 0);

check('D1-fixture-one-flip', 'D  损坏样例相对合法长串只改了一个编码符号（深部长正文区）',
  corruptPosition > LEADER.length + SHORT_BLOCK * 20 && corruptRun.max > 3,
  { position: corruptPosition, group: Math.floor((corruptPosition - LEADER.length) / SHORT_BLOCK), intendedRun: corruptRun });
check('D2-receiver-illegal-first', 'D  收端先判实际符号串非法：illegal-frame / run-limit，且不交付正文',
  recD.status === 'illegal-frame' && recD.format === 'short' && recD.diagnostics.reason === 'run-limit' &&
  recD.payload === null && recD.diagnostics.run?.max > 3,
  { status: recD.status, format: recD.format, reason: recD.diagnostics.reason, run: recD.diagnostics.run });
check('D3-no-old-fallback', 'D  失败的新格式没有回退解释成有效旧短信',
  !(recD.format === 'old' && recD.status === 'valid') && recD.status !== 'valid',
  { status: recD.status, format: recD.format });
check('D4-actual-wav-one-symbol-diff', 'D  对两份真实 WAV 的独立采样比对：录音中恰有一个符号频率不同，位置一致',
  diffPositions.length === 1 && diffPositions[0] === corruptPosition && actualBitsD[corruptPosition] === corruptedBits[corruptPosition],
  { differingPositions: diffPositions, corruptPosition, actualContext: actualBitsD.slice(corruptPosition - 4, corruptPosition + 3).join('') });
check('D5-actual-wav-run-violation', 'D  独立分析在损坏录音中实测到同一处 >3 连音（符号数仍为 1369）',
  windowsD.length === SHORT_SYMBOLS && runD.max === corruptRun.max && runD.start === corruptRun.start && runD.end === corruptRun.end,
  runD);
check('D6-receiver-symbol-agreement', 'D  收端实际判决符号与独立分析在整串上一致',
  recD.symbols.length === SHORT_SYMBOLS - LEADER.length &&
  recD.symbols.map(s => s.bit).every((bit, i) => bit === actualBitsD[LEADER.length + i]),
  { examined: recD.diagnostics.examined });

// 直接验证“校验碰巧正确也不能放行破坏限制的串”：把运行闸门置于 CRC 之前的纯逻辑顺序
const crafted = [...caseA.bits];
crafted[corruptPosition] = 1 - crafted[corruptPosition]; // 同一违规串（CRC 必然不再对应）
const inspectedCraft = inspectShortFrame(crafted);
check('D7-legality-before-crc', 'D  纯字符串闸门对违规串返回 run-limit，根本不进入 CRC 采纳',
  inspectedCraft.legal === false && inspectedCraft.stage === 'run-limit', inspectedCraft.stage);

// ---------------------------------------------------------------- E. 旧格式 WAV 验收
const caseE = transmitBytes(ZERO_BODY, { format: 'old', lead: LEAD, tail: TAIL });
const artifactE = await writeArtifact('old-long-zero-120.wav', caseE.wave);
const parsedE = parseWav(artifactE.arrayBuffer);
const recE = receive(artifactE.arrayBuffer);
const windowsE = extractSymbols(parsedE, LEAD, OLD_SYMBOLS);
const actualBitsE = bitSequence(windowsE);
const toneCountE = countToneWindows(parsedE, LEAD, OLD_SYMBOLS + 4);
const runE = runInfo(actualBitsE);
const tallyE = frequencyTally(actualBitsE);
const crcE = crc16Independent([MAX_PAYLOAD, ...ZERO_BODY]);
check('E1-old-wav-valid', 'E  旧格式全同最长正文 WAV 仍按旧规则读取 valid（不施加新连音限制）',
  recE.status === 'valid' && recE.format === 'old' && recE.payload?.hex?.split(' ').length === 120 &&
  recE.payload.hex.split(' ').every(h => h === '00'),
  { status: recE.status, format: recE.format, start: recE.diagnostics.start, crc: recE.diagnostics.crc });
check('E2-old-actual-symbol-count', 'E  旧 WAV 真实录音数出 1000 个符号，频率判决与旧帧一致',
  toneCountE === OLD_SYMBOLS && actualBitsE.every((bit, i) => bit === caseE.bits[i]), tallyE);
check('E3-old-long-run-tolerated', 'E  旧串实测存在 963 连音（旧检波器会当长鸣），旧收端照常交付',
  runE.max >= 900 && recE.status === 'valid', runE);
check('E4-old-crc', 'E  旧 WAV 校验值与独立 CRC-16 一致',
  recE.diagnostics.crc.expected === crcE && recE.diagnostics.crc.actual === crcE, crcE.toString(16));
check('E5-old-receiver-agreement', 'E  旧收端逐符号判决与独立分析在前导后 984 符号上一致',
  recE.symbols.length === 8 * (MAX_PAYLOAD + 3) &&
  recE.symbols.map(s => s.bit).every((bit, i) => bit === actualBitsE[LEADER.length + i]),
  { receiverRegionSymbols: recE.symbols.length });

// ---------------------------------------------------------------- 全 L 预算与可逆穷举
let boundFailures = 0;
let roundTripFailures = 0;
const roundTripL = [1, 2, 3, 5, 8, 16, 31, 64, 120];
for (let length = 1; length <= MAX_PAYLOAD; length++) {
  const body = Uint8Array.from({ length }, (_, i) => (i * 131 + length * 37) & 255);
  const oldBits = frameBits(body);
  const newBits = shortFrameBits(body);
  const limit = Math.floor(1.4 * oldBits.length);
  if (!(newBits.length <= limit) || shortSizeLimit(length) !== limit || shortFrameSymbolCount(length) !== newBits.length) boundFailures++;
  const inspected = inspectShortFrame(newBits);
  if (!inspected.legal || !inspected.crcOk || inspected.length !== length ||
      !Array.from(inspected.payload).every((byte, i) => byte === body[i])) roundTripFailures++;
  if (roundTripL.includes(length)) {
    const clip = transmitBytes(body, { format: 'short', lead: 120, tail: 80 });
    const decoded = receive(clip.wave);
    if (decoded.status !== 'valid' || decoded.format !== 'short' ||
        decoded.payload?.hex?.split(' ').map(h => parseInt(h, 16)).some((byte, i) => byte !== body[i])) roundTripFailures++;
  }
}
check('F1-bound-all-lengths', 'F  L=1..120 新整帧符号数均 ≤ floor(1.4×同正文旧帧)（含真实 frameBits 比对）',
  boundFailures === 0, { failures: boundFailures, exampleL120: { old: oldFrameSymbolCount(120), short: shortFrameSymbolCount(120), limit: shortSizeLimit(120) } });
check('F2-reversible-all-lengths', 'F  L=1..120 可逆编码/解码/原 CRC 全部一致（含抽样真实 WAV 往返）',
  roundTripFailures === 0, { failures: roundTripFailures, wavRoundTripLengths: roundTripL });

// 额外：任意字节（含 0x00/0xff 大量重复）在 L=120 下的真实 WAV 往返
for (const [name, fill] of [['zero', 0x00], ['ff', 0xff], ['alternating', null]]) {
  const body = fill === null ? Uint8Array.from({ length: 120 }, (_, i) => (i % 2 ? 0xaa : 0x55)) : new Uint8Array(120).fill(fill);
  const decoded = receive(transmitBytes(body, { format: 'short' }).wave);
  check(`F3-body-${name}`, `F  120 字节 ${name} 正文短格式真实 WAV 往返 valid`,
    decoded.status === 'valid' && decoded.payload.hex.split(' ').map(h => parseInt(h, 16)).every((b, i) => b === body[i]),
    { status: decoded.status, maxRun: maxConsecutiveRun(shortFrameBits(body)).max });
}

// ---------------------------------------------------------------- 内置场景回归
const regressionExpectations = {
  bits: v => v.symbols === 160,
  oscillator: v => v.length === 13133,
  wave: v => v.bytes === 26310 && v.decodedFrames === 13133,
  offset: v => v.status === 'valid',
  sync: v => v.status === 'valid',
  silence: v => v.status === 'no-leader',
  truncated: v => v.status === 'truncated',
  checksum: v => v.status === 'bad-crc',
  uncertain: v => v.status === 'uncertain',
  diagnostic: v => v.status === 'valid',
  short: v => v.receive.status === 'valid' && v.shortSymbols === SHORT_SYMBOLS && v.boundCheck === true &&
    v.maxRunInFrame === 3 && v.junctionBits13to17.join('') === '01110'
};
const regression = {};
for (const [name, expect] of Object.entries(regressionExpectations)) {
  try {
    const value = scenarios[name]();
    const summary = value.status ?? (name === 'short'
      ? { receive: value.receive, shortSymbols: value.shortSymbols, maxRunInFrame: value.maxRunInFrame }
      : { symbols: value.symbols, length: value.length, bytes: value.bytes });
    regression[name] = { ok: expect(value), summary };
    check(`R-${name}`, `回归场景 ${name} 行为不变`, expect(value), summary);
  } catch (error) {
    regression[name] = { ok: false, error: error.message };
    check(`R-${name}`, `回归场景 ${name} 行为不变`, false, error.message);
  }
}

// ---------------------------------------------------------------- 报告落盘
const report = {
  generatedAt: new Date().toISOString(),
  summary: { total: results.length, passed: results.length - failures, failed: failures },
  artifacts: [artifactA, artifactB, artifactD, artifactE].map(a => ({ path: a.path, bytes: a.bytes })),
  measured: {
    caseA: { frameSymbols: SHORT_SYMBOLS, actualToneWindows: toneCountA, frequencyTally: tallyA, maxRun: runA, junctionFrequencies: junctionFreqs },
    caseB: { padding: caseB.padding, dataSamples: parsedB.dataSamples },
    caseD: { corruptPosition, diffPositions, actualMaxRun: runD },
    caseE: { frameSymbols: OLD_SYMBOLS, actualToneWindows: toneCountE, frequencyTally: tallyE, maxRun: runE }
  },
  checks: results,
  regression
};
await writeFile(join(outDir, 'verify-report.json'), JSON.stringify(report, null, 2));

console.log('\n=== 实测频率统计（来自 WAV 采样）===');
console.log('A 短格式全零最长正文:', JSON.stringify(tallyA), '最长连音', runA.max, JSON.stringify(runA));
console.log('C 交界频率:', junctionFreqs.join(' / '));
console.log('B 缩尾:', JSON.stringify(caseB.padding), '文件样点', parsedB.dataSamples);
console.log('D 单符号损坏位置', corruptPosition, '独立实测最长连音', runD.max, JSON.stringify(runD), '与A不同符号位', diffPositions);
console.log('E 旧格式全零最长正文:', JSON.stringify(tallyE), '最长连音', runE.max);
console.log(`\n验收结果：${report.summary.passed}/${report.summary.total} 通过，${failures} 失败`);
console.log(`WAV 与 JSON 报告已写入：${outDir}`);
process.exit(failures === 0 ? 0 : 1);
