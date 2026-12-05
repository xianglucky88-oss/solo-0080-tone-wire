// 整卷抄录核对脚本：构造题目要求的核对录音，走生产模块 transcribeReel，
// 逐条断言分块读取、跨块映射、最大切分、争议分支与下载轴，并检查坏块整体失败。
// 运行：npm run reel-check
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildReelFixture } from './reel-tape.js';
import { transcribeReel, buildReelReport, loadReelTranscript } from '../modem/reel.js';
import { readReelWave } from '../modem/wave-reel.js';
import { readWave } from '../modem/wave-read.js';
import { writeWave } from '../modem/wave-write.js';
import { writeReelWave } from '../modem/wave-reel-write.js';
import { createSampleMap } from '../modem/reel-map.js';
import { analyzeSegmentations } from '../modem/reel-segment.js';

let passed = 0;
function check(name, fn) {
  try { fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (error) { console.error(`  ✗ ${name}\n    ${error?.stack ?? error}`); process.exitCode = 1; }
}
function hexOf(bytes) { return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join(''); }
function approxEqual(a, b, eps = 1.5e-4) { return Math.abs(a - b) <= eps; }

console.log('1) 构造题目指定的核对录音（接缝穿符号中部 + 坏校验长度合规前导 + 连续同文 + 长嵌短）');
const fixture = buildReelFixture();
try { writeFileSync(join(tmpdir(), 'reel-check-fixture.wav'), Buffer.from(fixture.wave)); } catch { /* 证据文件写出失败不影响断言 */ }
const t = fixture.truth;

check('WAV 含两个 data 块，接缝在绝对样点 8240', () => {
  const reel = readReelWave(fixture.wave);
  assert.equal(reel.blockCount, 2);
  assert.deepEqual(reel.blocks.map(b => [b.index, b.offset, b.count]), [[0, 0, 8240], [1, 8240, 72960]]);
  assert.equal(reel.totalSamples, t.expected.totalSamples);
  const map = createSampleMap(reel.blocks);
  const sym = map.interval(fixture.seamSymbolWindow[0], fixture.seamSymbolWindow[1]);
  assert.deepEqual(sym.spans, [
    { block: 0, inBlockStart: 8200, inBlockEnd: 8240, samples: 40 },
    { block: 1, inBlockStart: 0, inBlockEnd: 40, samples: 40 }
  ]);
  assert.equal(map.locate(fixture.seam).block, 1);
  assert.equal(map.locate(fixture.seam).inBlock, 0);
});

check('PCM16 往返后拼接样点与原始连续样点一致（量化误差内）', () => {
  const reel = readReelWave(fixture.wave);
  assert.equal(reel.samples.length, fixture.master.length);
  for (let i = 0; i < fixture.master.length; i++) assert.ok(approxEqual(reel.samples[i], fixture.master[i]), `样点 ${i} 偏差过大`);
  for (let b = 0; b < 2; b++) {
    const src = fixture.blockSamples[b];
    for (let i = 0; i < src.length; i++) assert.ok(approxEqual(reel.blocks[b].samples[i], src[i]));
  }
});

console.log('2) 整卷抄录主流程');
const { reel, report } = loadReelTranscript(fixture.wave);
const reportJson = JSON.parse(JSON.stringify(report));
check('报告为纯 JSON 数据且关键计数正确', () => {
  assert.equal(reportJson.kind, 'tone-wire-reel-transcript');
  assert.equal(report.audio.totalSamples, 81200);
  assert.equal(report.audio.blockCount, 2);
  assert.equal(report.audio.seams[0].absoluteSample, 8240);
  assert.equal(report.counts.leaderClusters, 6);
  assert.equal(report.counts.validMessages, 5);
  assert.equal(report.counts.rejected, 1);
  assert.equal(report.counts.maxSegmentationCount, 4);
  assert.equal(report.counts.segmentationCount, 2);
});

const byStart = new Map(report.candidates.map(c => [c.start, c]));
check('P0 跨块报文在绝对起点 200 校验通过且正文正确', () => {
  const c = byStart.get(200);
  assert.equal(c.status, 'valid');
  assert.equal(c.text, t.messages.P0.text);
  assert.equal(c.bodyHex, hexOf(t.messages.P0.bytes));
  assert.equal(c.start, 200); assert.equal(c.end, 13000);
  assert.deepEqual(c.location.spans.map(s => [s.block, s.inBlockStart, s.inBlockEnd]), [[0, 200, 8240], [1, 0, 4760]]);
  assert.equal(c.crc.expected, c.crc.actual);
});

check('X 是长度合规但 CRC 失败的前导，且没有跳过后续真前导', () => {
  const c = byStart.get(t.messages.X.start);
  assert.equal(c.status, 'bad-crc');
  assert.equal(c.completeFrame, true);
  assert.equal(c.diagnostics.examined, 144); // 长度15 -> 1+15+2 字节共 18 字节 144 符号
  assert.notEqual(c.crc.expected, c.crc.actual);
  assert.equal(c.text, t.messages.X.text);
  assert.equal(c.bodyHex, hexOf(t.messages.X.bytes));
  // 其后的 P1/P2/L/S 全部仍被独立发现
  for (const start of [t.messages.P1.start, t.messages.P2.start, t.messages.L.start, t.messages.S.start]) {
    assert.equal(byStart.get(start)?.status, 'valid', `起点 ${start} 的真前导被漏掉`);
  }
});

check('P1/P2 是首尾相接的同文两条，各自占用不同区间', () => {
  const a = byStart.get(t.messages.P1.start);
  const b = byStart.get(t.messages.P2.start);
  assert.equal(a.status, 'valid'); assert.equal(b.status, 'valid');
  assert.equal(a.bodyHex, b.bodyHex);
  assert.equal(a.text, t.messages.P1.text);
  assert.equal(a.end, b.start); // 首尾相接
  assert.notEqual(a.id, b.id);
  assert.deepEqual([a.start, a.end], [26300, 39100]);
  assert.deepEqual([b.start, b.end], [39100, 51900]);
});

check('长报文 L 校验通过且正文内含完整短报文比特流', () => {
  const l = byStart.get(t.messages.L.start);
  assert.equal(l.status, 'valid');
  assert.equal(l.end, t.messages.L.end);
  assert.equal(l.bodyHex, hexOf(t.messages.L.bytes));
  assert.deepEqual(l.location.spans.map(s => [s.block, s.inBlockStart, s.inBlockEnd]), [[1, 43960, 72760]]);
});

check('内嵌短报文 S 正文不同且 CRC 也通过，区间包含在 L 内', () => {
  const s = byStart.get(t.messages.S.start);
  assert.equal(s.status, 'valid');
  assert.equal(s.text, t.messages.S.text);
  assert.equal(s.bodyHex, hexOf(t.messages.S.bytes));
  assert.equal(s.end, t.messages.S.end);
  assert.ok(t.messages.L.start < s.start && s.end < t.messages.L.end);
  assert.deepEqual(s.location.spans.map(x => [x.block, x.inBlockStart, x.inBlockEnd]), [[1, 48440, 56120]]);
});

console.log('3) 最大切分与争议裁决');
const seg = report.segmentation;
const byId = new Map(report.candidates.map(c => [c.id, c]));
check('只保留 4 条的两套最大切分，分别含 L 或 S', () => {
  assert.equal(seg.mode, 'disputed');
  assert.equal(seg.maxCount, 4);
  assert.equal(seg.segmentationCount, 2);
  const idSets = seg.segmentations.map(s => s.ids.slice().sort().join(',')).sort();
  const p = report.candidates.find(c => c.start === 200).id;
  const p1 = report.candidates.find(c => c.start === 26300).id;
  const p2 = report.candidates.find(c => c.start === 39100).id;
  const l = report.candidates.find(c => c.start === 52200).id;
  const s = report.candidates.find(c => c.start === 56680).id;
  assert.deepEqual(idSets, [[p, p1, p2, l].sort().join(','), [p, p1, p2, s].sort().join(',')].sort());
  for (const set of seg.segmentations) {
    const starts = set.messages.map(m => m.start);
    assert.deepEqual(starts, starts.slice().sort((a, b) => a - b)); // 按实际起点排序
  }
});

check('只有每套切分中正文与区间都相同的 P0/P1/P2 算作收到（同文两笔）', () => {
  assert.deepEqual(seg.received.map(m => m.start), [200, 26300, 39100]);
  assert.deepEqual(seg.received.map(m => m.bodyHex), [
    hexOf(t.messages.P0.bytes), hexOf(t.messages.P1.bytes), hexOf(t.messages.P2.bytes)
  ]);
  assert.equal(report.received.length, 3);
});

check('明确标出争议样点区间与两种可能正文顺序（分支含共同前段）', () => {
  assert.equal(seg.disputeGroups.length, 1);
  const group = seg.disputeGroups[0];
  assert.deepEqual(group.range, { start: 52200, end: 81000 });
  assert.deepEqual(group.options.map(o => [o.id, o.start, o.end]), [
    [report.candidates.find(c => c.start === 52200).id, 52200, 81000],
    [report.candidates.find(c => c.start === 56680).id, 56680, 64360]
  ]);
  const branch = seg.branches[0];
  assert.deepEqual(branch.commonPrefixIds.map(id => byId.get(id).start), [200, 26300, 39100]);
  const orders = branch.alternatives.map(alt => alt.orderedBodyHex);
  assert.ok(orders.some(order => order[3] === hexOf(t.messages.L.bytes)));
  assert.ok(orders.some(order => order[3] === hexOf(t.messages.S.bytes)));
  assert.ok(orders.every(order => order.slice(0, 3).join(',') === [
    hexOf(t.messages.P0.bytes), hexOf(t.messages.P1.bytes), hexOf(t.messages.P2.bytes)
  ].join(',')));
});

console.log('4) 下载轴：连续绝对样点 WAV 与原数据块 WAV 都可再读回核对');
check('连续 WAV 以绝对样点为轴（单 data 块，长度 81200）', () => {
  const continuous = writeWave(reel.samples);
  const decoded = readWave(continuous);
  assert.equal(decoded.length, 81200);
  for (let i = 0; i < reel.samples.length; i++) assert.ok(approxEqual(decoded[i], reel.samples[i], 4e-5));
});
check('原分块 WAV 保留两个数据块及同一接缝', () => {
  const blockWave = writeReelWave(reel.blocks.map(b => b.samples));
  const again = readReelWave(blockWave);
  assert.equal(again.blockCount, 2);
  assert.deepEqual(again.blocks.map(b => [b.offset, b.count]), [[0, 8240], [8240, 72960]]);
  const report2 = transcribeReel(blockWave);
  assert.equal(report2.counts.maxSegmentationCount, 4);
  assert.equal(report2.segmentation.mode, 'disputed');
});
check('整卷报告 JSON 可下载往返且保留块坐标', () => {
  const text = JSON.stringify(report, null, 2);
  const parsed = JSON.parse(text);
  assert.equal(parsed.audio.blocks[1].offset, 8240);
  assert.ok(parsed.candidates[0].location.spans.length >= 1);
});

console.log('5) 入口策略与坏块整体失败（不得只交付剩余块）');
check('整卷入口拒绝单数据块 WAV（原接收页入口仍处理它）', () => {
  const single = writeWave(fixture.master);
  assert.throws(() => transcribeReel(single), /多个完整数据块/);
  const singleReel = readReelWave(single);
  const singleReport = buildReelReport(singleReel);
  assert.equal(singleReport.counts.leaderClusters, 6);
  assert.equal(singleReport.segmentation.maxCount, 4);
});
check('文件被截断时整卷报错而不是交付部分', () => {
  const truncated = fixture.wave.slice(0, fixture.wave.byteLength - 300);
  assert.throws(() => transcribeReel(truncated), /音频块记录不完整|音频块越界|RIFF/);
});
check('第二个数据块字节长度为奇数（非整样点）时整体拒绝', () => {
  const buffer = buildOddSecondBlockWave();
  assert.throws(() => readReelWave(buffer), /完整的 PCM16 样点/);
  assert.throws(() => transcribeReel(buffer), /完整的 PCM16 样点/);
});
check('数据块声明越界时整体拒绝', () => {
  const buffer = buildOutOfBoundsBlockWave();
  assert.throws(() => transcribeReel(buffer), /音频块越界|音频块记录不完整/);
});

console.log('6) 切分裁决规则的纯逻辑单测');
check('首尾相接的两条都保留', () => {
  const r = analyzeSegmentations([
    { id: 'a', start: 0, end: 100, bodyHex: '61', text: 'a' },
    { id: 'b', start: 100, end: 200, bodyHex: '62', text: 'b' }
  ]);
  assert.equal(r.maxCount, 2); assert.equal(r.segmentationCount, 1);
  assert.deepEqual(r.received.map(m => m.id), ['a', 'b']);
});
check('嵌套竞争 + 无关报文：条数优先，争议只认公共报文', () => {
  const r = analyzeSegmentations([
    { id: 'A', start: 0, end: 200, bodyHex: '41', text: 'A' },
    { id: 'B', start: 50, end: 150, bodyHex: '42', text: 'B' },
    { id: 'C', start: 300, end: 400, bodyHex: '43', text: 'C' }
  ]);
  assert.equal(r.mode, 'disputed');
  assert.equal(r.maxCount, 2);
  assert.deepEqual(r.received.map(m => m.id), ['C']);
  assert.deepEqual(r.disputeGroups[0].options.map(o => o.id), ['A', 'B']);
});
check('最大切分正文序列相同时选起点序列最早的一套', () => {
  const r = analyzeSegmentations([
    { id: 'A1', start: 0, end: 100, bodyHex: '74', text: 't' },
    { id: 'A2', start: 10, end: 110, bodyHex: '74', text: 't' },
    { id: 'B', start: 200, end: 300, bodyHex: '75', text: 'u' }
  ]);
  assert.equal(r.mode, 'earliest-start');
  assert.equal(r.segmentationCount, 2);
  assert.equal(r.chosenIndex, r.segmentations.findIndex(s => s.ids[0] === 'A1'));
  assert.deepEqual(r.received.map(m => m.id), ['A1', 'B']);
});
check('长区间与两条相接短报文竞争时取条数最多的切分', () => {
  const r = analyzeSegmentations([
    { id: 'X', start: 0, end: 1000, bodyHex: '58', text: 'X' },
    { id: 'Y', start: 100, end: 200, bodyHex: '59', text: 'Y' },
    { id: 'Z', start: 200, end: 300, bodyHex: '5a', text: 'Z' }
  ]);
  assert.equal(r.maxCount, 2);
  assert.deepEqual(r.received.map(m => m.id), ['Y', 'Z']);
});
check('两组独立长嵌短产生 4 套最大切分、2 个争议组，公共报文全部收到', () => {
  const r = analyzeSegmentations([
    { id: 'P0', start: 0, end: 100, bodyHex: '7030', text: 'p0' },
    { id: 'L1', start: 200, end: 1000, bodyHex: '6c31', text: 'l1' },
    { id: 'S1', start: 300, end: 500, bodyHex: '7331', text: 's1' },
    { id: 'P1', start: 1100, end: 1200, bodyHex: '7031', text: 'p1' },
    { id: 'L2', start: 1300, end: 2100, bodyHex: '6c32', text: 'l2' },
    { id: 'S2', start: 1400, end: 1600, bodyHex: '7332', text: 's2' }
  ]);
  assert.equal(r.mode, 'disputed');
  assert.equal(r.maxCount, 4);
  assert.equal(r.segmentationCount, 4);
  assert.deepEqual(r.received.map(m => m.id), ['P0', 'P1']);
  assert.deepEqual(r.disputeGroups.map(g => g.options.map(o => o.id)), [['L1', 'S1'], ['L2', 'S2']]);
});

function buildOddSecondBlockWave() {
  // 手工拼：RIFF/WAVE + 合规 fmt + 两个 data 块，第二块声明 1 字节（奇数）。
  const fmt = new Uint8Array(16);
  const fmtView = new DataView(fmt.buffer);
  fmtView.setUint16(0, 1, true); fmtView.setUint16(2, 1, true);
  fmtView.setUint32(4, 8000, true); fmtView.setUint32(8, 16000, true);
  fmtView.setUint16(12, 2, true); fmtView.setUint16(14, 16, true);
  const data0Bytes = 64; // 32 个整样点
  const total = 12 + 8 + 16 + (8 + data0Bytes) + (8 + 1 + 1);
  const buffer = new ArrayBuffer(total);
  const view = new DataView(buffer);
  const put = (off, s) => { for (let i = 0; i < 4; i++) view.setUint8(off + i, s.charCodeAt(i)); };
  put(0, 'RIFF'); view.setUint32(4, total - 8, true); put(8, 'WAVE');
  put(12, 'fmt '); view.setUint32(16, 16, true);
  new Uint8Array(buffer, 20, 16).set(fmt);
  let p = 36;
  put(p, 'data'); view.setUint32(p + 4, data0Bytes, true); p += 8 + data0Bytes;
  put(p, 'data'); view.setUint32(p + 4, 1, true); view.setUint8(p + 8, 0); // 奇数长度 + 1 pad
  return buffer;
}

function buildOutOfBoundsBlockWave() {
  // 第二个 data 块声明长度远超 RIFF 记录末端。
  const data0Bytes = 64;
  const buffer = new ArrayBuffer(12 + 24 + 8 + data0Bytes + 16);
  const view = new DataView(buffer);
  const put = (off, s) => { for (let i = 0; i < 4; i++) view.setUint8(off + i, s.charCodeAt(i)); };
  put(0, 'RIFF'); view.setUint32(4, buffer.byteLength - 8, true); put(8, 'WAVE');
  put(12, 'fmt '); view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true); view.setUint32(28, 16000, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  let p = 36;
  put(p, 'data'); view.setUint32(p + 4, data0Bytes, true); p += 8 + data0Bytes;
  put(p, 'data'); view.setUint32(p + 4, 999999, true);
  return buffer;
}

console.log(`\n整卷抄录核对完成：${passed} 项断言通过${process.exitCode ? '，但有失败项' : '，全部通过'}`);
if (process.exitCode) process.exit(process.exitCode);
