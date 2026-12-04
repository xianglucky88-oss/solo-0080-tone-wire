// 核对题目指定的三份录音：
//   1) 速度缓慢往返变化、中间有多枚同频符号的录音
//   2) 在校验末位截断的录音
//   3) 标准速度的旧录音
// 默认按题目模型生成三份 WAV 到 recordings/ 并用生产模块译码、断言结论；
// 也可以传入真实录音路径：
//   node tools/verify-recordings.js --roundtrip a.wav --tail-cut b.wav --legacy c.wav
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateTape, roundTripSchedule } from './tape-lab.js';
import { transmit } from '../modem/source.js';
import { receive } from '../modem/receiver.js';
import { frameBits } from '../modem/frame.js';
import { textBytes } from '../modem/payload.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const recordingsDir = join(root, 'recordings');

const ROUNDTRIP_TEXT = '速度往返同频复核';
const LEGACY_TEXT = '水位复核 04';

function parseArgs(argv) {
  const paths = {};
  for (let index = 2; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === '--roundtrip') paths.roundtrip = argv[++index];
    else if (arg === '--tail-cut') paths.tailCut = argv[++index];
    else if (arg === '--legacy') paths.legacy = argv[++index];
  }
  return paths;
}

function readWavBuffer(file) {
  return readFile(resolve(file)).then(buffer => buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength));
}

function runCheck(label, buffer, expect) {
  const result = receive(buffer);
  const d = result.diagnostics;
  const problems = [];
  if (result.status !== expect.status) problems.push(`状态期望 ${expect.status}，实际 ${result.status}`);
  if (expect.text != null && result.payload?.text !== expect.text) {
    problems.push(`正文期望 ${JSON.stringify(expect.text)}，实际 ${JSON.stringify(result.payload?.text)}`);
  }
  if (expect.crcValid && d.crc && d.crc.expected !== d.crc.actual) problems.push('CRC 未通过');
  const intervalCount = d.intervals?.length ?? 0;
  if (expect.minIntervals && intervalCount < expect.minIntervals) problems.push(`样点区间数 ${intervalCount} 少于 ${expect.minIntervals}`);
  if (d.start == null) problems.push('缺少前导起点');
  return { label, status: result.status, text: result.payload?.text ?? null, start: d.start,
    examined: d.examined, reliable: d.reliable, meanConfidence: d.meanConfidence,
    crc: d.crc ?? null, speed: d.speed ?? null, intervals: intervalCount,
    tail: d.tail ?? null, failure: d.failure ?? null, ambiguity: d.ambiguity ?? null,
    problems };
}

function printReport(reports) {
  for (const report of reports) {
    console.log(`\n=== ${report.label} ===`);
    console.log(`状态: ${report.status}${report.text != null ? ` · 正文: ${report.text}` : ''}`);
    console.log(`起点: ${report.start} 样点 · 检查符号: ${report.examined} · 可靠: ${report.reliable} · 平均置信度: ${report.meanConfidence?.toFixed?.(4) ?? report.meanConfidence}`);
    if (report.crc) console.log(`CRC: 流中 ${report.crc.actual.toString(16).padStart(4, '0')} / 重算 ${report.crc.expected.toString(16).padStart(4, '0')}`);
    if (report.speed) console.log(`实际长度区间: ${report.speed.min}–${report.speed.max} 样点 · 最大相邻差 ${report.speed.maxStep} · 符号总跨度 ${report.speed.total} 样点`);
    console.log(`诊断给出的样点区间数: ${report.intervals}`);
    if (report.tail) console.log(`截断点: 符号 #${report.tail.index} 起始 ${report.tail.start}，剩余 ${report.tail.available} 样点${report.tail.partial ? '（末符号不完整）' : '（末符号缺失）'}`);
    if (report.failure) console.log(`不可判定符号: #${report.failure.index} @ ${JSON.stringify(report.failure.interval)} (${report.failure.reason})`);
    if (report.ambiguity) console.log(`歧义候选: ${report.ambiguity.map(c => `${c.text}@${c.start}`).join(' | ')}`);
    if (report.problems.length) console.log(`断言问题:\n - ${report.problems.join('\n - ')}`);
    else console.log('断言: 通过');
  }
}

async function main() {
  const paths = parseArgs(process.argv);
  await mkdir(recordingsDir, { recursive: true });

  let roundtripBuffer, tailCutBuffer, legacyBuffer;
  const artifacts = {};

  if (paths.roundtrip) {
    roundtripBuffer = await readWavBuffer(paths.roundtrip);
    artifacts.roundtrip = paths.roundtrip;
  } else {
    const bits = frameBits(textBytes(ROUNDTRIP_TEXT));
    const schedule = roundTripSchedule(bits.length);
    const tape = generateTape({ text: ROUNDTRIP_TEXT, schedule });
    await writeFile(join(recordingsDir, 'roundtrip-same-tones.wav'), Buffer.from(tape.wave));
    roundtripBuffer = tape.wave;
    artifacts.roundtrip = 'recordings/roundtrip-same-tones.wav';
    artifacts.roundtripSchedule = schedule;
  }

  if (paths.tailCut) {
    tailCutBuffer = await readWavBuffer(paths.tailCut);
    artifacts.tailCut = paths.tailCut;
  } else {
    const bits = frameBits(textBytes(ROUNDTRIP_TEXT));
    const schedule = roundTripSchedule(bits.length);
    // 截到最后一个校验位符号（全局最后一枚符号）的起点：末位校验完全缺失。
    const tape = generateTape({ text: ROUNDTRIP_TEXT, schedule, truncateAtSymbolEnd: bits.length - 1 });
    await writeFile(join(recordingsDir, 'truncated-crc-last.wav'), Buffer.from(tape.wave));
    tailCutBuffer = tape.wave;
    artifacts.tailCut = 'recordings/truncated-crc-last.wav';
  }

  if (paths.legacy) {
    legacyBuffer = await readWavBuffer(paths.legacy);
    artifacts.legacy = paths.legacy;
  } else {
    // 旧接收器时代的标准速度录音：80 样点/符号、固定 1200/2200、旧调制与填充。
    const old = transmit(LEGACY_TEXT, { lead: 213 });
    await writeFile(join(recordingsDir, 'standard-old.wav'), Buffer.from(old.wave));
    legacyBuffer = old.wave;
    artifacts.legacy = 'recordings/standard-old.wav';
  }

  const reports = [
    runCheck('录音一 · 速度缓慢往返 + 中部同频符号', roundtripBuffer, { status: 'valid', text: ROUNDTRIP_TEXT, crcValid: true, minIntervals: 100 }),
    runCheck('录音二 · 校验末位截断', tailCutBuffer, { status: 'truncated' }),
    runCheck('录音三 · 标准速度旧录音', legacyBuffer, { status: 'valid', text: LEGACY_TEXT, crcValid: true, minIntervals: 100 })
  ];
  printReport(reports);
  await writeFile(join(recordingsDir, 'verify-report.json'), JSON.stringify({ artifacts, reports: reports.map(({ problems, ...rest }) => ({ ...rest, problems })) }, null, 2));
  const failed = reports.filter(report => report.problems.length);
  if (failed.length) {
    console.error(`\n${failed.length} 份录音核对未通过`);
    process.exitCode = 1;
  } else {
    console.log('\n三份录音全部核对通过。');
  }
}

main().catch(error => { console.error(error); process.exit(1); });
