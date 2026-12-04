import assert from 'node:assert/strict';
import { frameBits } from '../modem/frame.js';
import { textBytes } from '../modem/payload.js';
import { writeStereoWave } from '../modem/wave-write.js';
import { writeWave } from '../modem/wave-write.js';
import { receive } from '../modem/receiver.js';
import { transmit } from '../modem/source.js';
import { modulate } from '../modem/oscillator.js';
import { pad } from '../modem/padding.js';
import { LEADER, SYMBOL } from '../modem/profile.js';
import { buildTrack, placeTrack, silenceMask, flipBit } from './stereo-tape.js';

const MESSAGE = '双拾音器复核 04 · 水位正常';
const LEAD = 213;
const TAIL = 160;
const NORMAL = 0.65;
const WEAK = 0.017;
const OFFSET = 11;

function plan() {
  const bits = frameBits(textBytes(MESSAGE));
  const gains = new Float32Array(bits.length).fill(NORMAL);
  // 前导与正文各安排若干两路都偏轻的符号。
  const weakIndexes = [2, 7, 11, LEADER.length + 3, LEADER.length + 12, LEADER.length + 25];
  weakIndexes.forEach(index => { gains[index] = WEAK; });
  // 左或右声道单独静音的位置。
  const leftMute = [LEADER.length + 6, LEADER.length + 18];
  const rightMute = [4, LEADER.length + 9];
  return { bits, gains, weakIndexes, leftMute, rightMute, total: bits.length };
}

function buildStereo(overrides = {}) {
  const spec = plan();
  const offset = overrides.offset ?? OFFSET;
  const leftBits = overrides.leftBits ?? spec.bits;
  const rightBits = overrides.rightBits ?? spec.bits;
  const leftGains = silenceMask(spec.gains, spec.leftMute);
  const rightGains = silenceMask(spec.gains, spec.rightMute);
  const frames = LEAD + spec.total * SYMBOL + TAIL + Math.abs(offset);
  const leftTrack = buildTrack(leftBits, overrides.leftGains ?? leftGains,
    { wrongFrequency: overrides.wrongFrequency ?? null });
  const rightTrack = buildTrack(rightBits, overrides.rightGains ?? rightGains,
    { wrongFrequency: overrides.wrongFrequency ?? null });
  const tracks = [
    placeTrack(withLead(leftTrack, LEAD, frames), frames, 0),
    placeTrack(withLead(rightTrack, LEAD, frames), frames, offset, { invert: overrides.invert ?? true })
  ];
  if (overrides.cutFrames) return writeStereoWave(tracks.map(track => track.slice(0, overrides.cutFrames)));
  return writeStereoWave(tracks);
}

function withLead(track, lead, frames) {
  const output = new Float32Array(frames);
  output.set(track, lead);
  return output;
}

function run(name, fn) {
  try {
    fn();
    console.log(`PASS ${name}`);
    return true;
  } catch (error) {
    console.error(`FAIL ${name}: ${error.message}`);
    if (process.env.VERBOSE) console.error(error.stack);
    return false;
  }
}

const results = [];

results.push(run('正向：已知时差且全程反极性、双弱与单静音混合', () => {
  const result = receive(buildStereo());
  assert.equal(result.status, 'valid');
  assert.equal(result.channels, 2);
  assert.equal(result.diagnostics.offset, OFFSET);
  assert.equal(result.diagnostics.start, LEAD);
  assert.equal(result.payload.text, MESSAGE);
  const evidence = result.diagnostics.evidence;
  const weakHits = evidence.filter(item => item.reason === 'dual-weak').length;
  assert.ok(weakHits >= 6, `双弱符号应至少 6 个，实际 ${weakHits}`);
  const single = evidence.filter(item => item.support === 'left' || item.support === 'right');
  assert.ok(single.length >= 4, `单路支持符号应至少 4 个，实际 ${single.length}`);
  assert.equal(result.diagnostics.conflicts, 0);
  assert.ok(result.diagnostics.span.left.start === LEAD);
  assert.equal(result.diagnostics.span.right.start, LEAD + OFFSET);
}));

results.push(run('时差取负值同样可定位', () => {
  const result = receive(buildStereo({ offset: -9 }));
  assert.equal(result.status, 'valid');
  assert.equal(result.diagnostics.offset, -9);
}));

results.push(run('失败变体 A：一个完整符号两路都静音 -> 音量不足，不交付', () => {
  const index = LEADER.length + 20;
  const overrideGains = gains => { const table = silenceMask(gains, [index]); return table; };
  const base = plan();
  const result = receive(buildStereo({
    leftGains: overrideGains(silenceMask(base.gains, base.leftMute)),
    rightGains: overrideGains(silenceMask(base.gains, base.rightMute))
  }));
  assert.notEqual(result.status, 'valid');
  assert.equal(result.status, 'uncertain');
  assert.equal(result.diagnostics.silence, 1);
  assert.equal(result.payload, null);
  const failed = result.diagnostics.evidence.find(item => item.reason === 'silence');
  assert.ok(failed && failed.left.state === 'silent' && failed.right.state === 'silent');
}));

results.push(run('失败变体 B：完整符号两路同响但不同频 -> 无有效载频，不交付', () => {
  const index = LEADER.length + 14;
  const result = receive(buildStereo({ wrongFrequency: new Set([index]) }));
  assert.notEqual(result.status, 'valid');
  assert.equal(result.status, 'no-carrier');
  assert.equal(result.diagnostics.noCarrier, 1);
  assert.equal(result.payload, null);
}));

results.push(run('失败变体 C：截录到最后一个符号未收齐 -> 样点缺失/截断，不交付', () => {
  const spec = plan();
  const cutFrames = LEAD + spec.total * SYMBOL - 30;
  const result = receive(buildStereo({ cutFrames }));
  assert.notEqual(result.status, 'valid');
  assert.equal(result.status, 'truncated');
  assert.equal(result.diagnostics.missing, 1);
  assert.equal(result.payload, null);
}));

results.push(run('失败变体 D：CRC 区两路同改错位 -> 完整帧校验失败，不交付', () => {
  const spec = plan();
  const crcIndex = spec.total - 4;
  const wrong = flipBit(spec.bits, crcIndex);
  const result = receive(buildStereo({ leftBits: wrong, rightBits: wrong }));
  assert.equal(result.status, 'bad-crc');
  assert.equal(result.diagnostics.examined, spec.total);
  assert.notEqual(result.diagnostics.crc.actual, result.diagnostics.crc.expected);
  assert.equal(result.payload, null);
}));

results.push(run('歧义：两条不同正文各自完整成立时报告 ambiguous', () => {
  // 两条短消息在同一对音轨上先后出现、前导起点不同（均在头两秒内），
  // 各自都通过整帧 CRC；正文不同，必须报告歧义而不是任选一条交付。
  const textA = '甲';
  const textB = '乙';
  const bitsA = frameBits(textBytes(textA));
  const bitsB = frameBits(textBytes(textB));
  const shiftB = (bitsA.length + 4) * SYMBOL;
  const lead = 120;
  const frames = lead + shiftB + bitsB.length * SYMBOL + TAIL;
  const gainsA = new Float32Array(bitsA.length).fill(NORMAL);
  const gainsB = new Float32Array(bitsB.length).fill(NORMAL);
  const leftTrack = new Float32Array(frames);
  const rightTrack = new Float32Array(frames);
  leftTrack.set(buildTrack(bitsA, gainsA), lead);
  rightTrack.set(buildTrack(bitsA, gainsA).map(value => -value), lead + OFFSET);
  leftTrack.set(buildTrack(bitsB, gainsB), lead + shiftB);
  rightTrack.set(buildTrack(bitsB, gainsB).map(value => -value), lead + shiftB + OFFSET);
  const result = receive(writeStereoWave([leftTrack, rightTrack]));
  assert.equal(result.status, 'ambiguous');
  const texts = result.interpretations.map(item => item.payload.text);
  assert.ok(texts.includes(textA));
  assert.ok(texts.includes(textB));
  assert.equal(new Set(texts).size, texts.length);
}));

results.push(run('去重：两种解释正文相同只交付一次', () => {
  const spec = plan();
  const frames = LEAD + spec.total * SYMBOL + TAIL + Math.abs(OFFSET);
  const track = buildTrack(spec.bits, spec.gains);
  const tracks = [
    withLead(track, LEAD, frames),
    placeTrack(withLead(track, LEAD, frames), frames, OFFSET, { invert: true })
  ];
  const result = receive(writeStereoWave(tracks));
  assert.equal(result.status, 'valid');
  assert.equal(result.diagnostics.distinctCount, 1);
  assert.equal(result.payload.text, MESSAGE);
}));

results.push(run('兼容：原单声道录音与全部旧场景行为不变', () => {
  const clip = transmit(MESSAGE, { lead: 213 });
  const result = receive(clip.wave);
  assert.equal(result.status, 'valid');
  assert.equal(result.channels, 1);
  assert.equal(result.payload.text, MESSAGE);
  const silence = receive(writeWave(new Float32Array(4000)));
  assert.equal(silence.status, 'no-leader');
  const truncated = receive(writeWave(clip.samples.slice(0, -820)));
  assert.equal(truncated.status, 'truncated');
  const badBits = frameBits(textBytes(MESSAGE));
  badBits[30] = 1 - badBits[30];
  const badCrc = receive(writeWave(pad(modulate(badBits))));
  assert.equal(badCrc.status, 'bad-crc');
  // 全程偏轻：前导本身不可靠，明确报未找到前导，而不是被比值裁决成符号。
  const quiet = transmit(MESSAGE, { lead: 213 });
  const quietSamples = quiet.samples.map(value => value * 0.017);
  assert.equal(receive(writeWave(quietSamples)).status, 'no-leader');
  // 局部静音：前导可靠、正文符号窗失音，按旧规则报 uncertain。
  const gap = transmit(MESSAGE, { lead: 213 });
  gap.samples.fill(0, 213 + 25 * 80, 213 + 26 * 80);
  assert.equal(receive(writeWave(gap.samples)).status, 'uncertain');
}));

const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} 项通过`);
process.exit(passed === results.length ? 0 : 1);
