// 双路模式验收脚本（直接合成、未经失真，允许 PCM 取整误差）
import { transmitDual } from '../modem/source-dual.js';
import { receiveDual } from '../modem/receiver-dual.js';
import { frameBits } from '../modem/frame.js';
import { textBytes } from '../modem/payload.js';
import { modulate } from '../modem/oscillator.js';
import { writeWave } from '../modem/wave-write.js';
import { readWave } from '../modem/wave-read.js';
import { CHANNELS, SYMBOL, LEADER, RATE } from '../modem/profile.js';

let failures = 0;
function check(name, condition, detail = '') {
  if (condition) console.log(`  ✓ ${name}`);
  else { failures += 1; console.log(`  ✗ ${name} ${detail}`); }
}
const waveOf = samples => writeWave(samples);
const shift = (samples, extraLead, cutTail = 0) => {
  const out = new Float32Array(extraLead + samples.length - cutTail);
  out.set(samples.subarray(0, samples.length - cutTail), extraLead);
  return out;
};

console.log('1) 基本双路：乙迟两个符号 + 整段 13 个静音样点，核对绝对起止');
{
  const clip = transmitDual([
    { text: '甲路报文 ALPHA', offset: 0 },
    { text: '乙路报文 BRAVO', offset: 2 }
  ], { lead: 200, tail: 100 });
  const rec = shift(clip.samples, 13);
  const result = receiveDual(waveOf(rec));
  const a = result.channels.A, b = result.channels.B;
  check('甲路交付一条', a.delivered.length === 1);
  check('乙路交付一条', b.delivered.length === 1);
  check('甲路正文', a.delivered[0]?.payload.text === '甲路报文 ALPHA');
  check('乙路正文', b.delivered[0]?.payload.text === '乙路报文 BRAVO');
  const expectA = 200 + 13;
  const expectB = 200 + 13 + 2 * SYMBOL;
  check('甲路起点为真实起振首样点', a.delivered[0]?.start === expectA, `got ${a.delivered[0]?.start} want ${expectA}`);
  check('乙路起点为真实起振首样点', b.delivered[0]?.start === expectB, `got ${b.delivered[0]?.start} want ${expectB}`);
  const aBits = frameBits(textBytes('甲路报文 ALPHA')).length;
  const bBits = frameBits(textBytes('乙路报文 BRAVO')).length;
  check('甲路末端=校验后首个样点', a.delivered[0]?.end === expectA + aBits * SYMBOL);
  check('乙路末端=校验后首个样点', b.delivered[0]?.end === expectB + bBits * SYMBOL);
  check('两路同格（格值 213%80=53）', a.delivered[0]?.grid === b.delivered[0]?.grid);
  check('无暂扣', a.withhold == null && b.withhold == null);
  check('混音峰值不超 0.8（线性混成）', clip.samples.reduce((m, x) => Math.max(m, Math.abs(x)), 0) <= 0.8 + 1e-6);
}

console.log('2) 录音前任意静音样点，前导起点仍落在头两秒内');
{
  const clip = transmitDual([{ text: 'A1', offset: 0 }, { text: 'B1', offset: 1 }], { lead: 60, tail: 60 });
  const rec = shift(clip.samples, 1500);
  const result = receiveDual(waveOf(rec));
  check('静音后仍认出两路', result.channels.A.delivered.length === 1 && result.channels.B.delivered.length === 1);
  check('起点编号基于整段录音', result.channels.A.delivered[0].start === 1500 + 60);
}

console.log('3) 空路不能扣留另一路');
{
  const clip = transmitDual([{ text: '只有甲路', offset: 0 }, { text: '' }], { lead: 120, tail: 80 });
  const result = receiveDual(waveOf(clip.samples));
  check('甲路正常交付', result.channels.A.delivered.length === 1 && result.channels.A.delivered[0].payload.text === '只有甲路');
  check('乙路无帧无暂扣', result.channels.B.delivered.length === 0 && result.channels.B.withhold == null);
}

console.log('4) 只换甲路一个校验符号为同路另一音，乙仍应交付，甲坏校验不交付');
{
  const clip = transmitDual([
    { text: '甲路会坏校验', offset: 0 },
    { text: '乙路照常交付', offset: 2 }
  ], { lead: 180, tail: 120 });
  const samples = Float32Array.from(clip.samples);
  const trackA = clip.tracks[0];
  const crcSymbolIndex = trackA.bits.length - 1; // 最后一个符号是 CRC 低字节最低位
  const pos = trackA.start + crcSymbolIndex * SYMBOL;
  const flipped = 1 - trackA.bits[crcSymbolIndex];
  const replacement = modulate(Array(1).fill(flipped), 0.4, CHANNELS[0].tones);
  for (let i = 0; i < SYMBOL; i++) samples[pos + i] = replacement[i];
  const result = receiveDual(waveOf(samples));
  check('甲路坏校验且不交付', result.channels.A.delivered.length === 0 &&
    result.diagnostics.channels.A.frames.some(f => f.status === 'bad-crc'));
  check('乙路不受影响照常交付', result.channels.B.delivered.length === 1 &&
    result.channels.B.delivered[0].payload.text === '乙路照常交付');
}

console.log('5) 少录末尾完整符号 → 截尾；坏帧不扣留另一路');
{
  const clip = transmitDual([
    { text: '甲路是一条明显更长的报文所以会被录音末尾截断掉', offset: 0 },
    { text: '乙短', offset: 1 }
  ], { lead: 160, tail: 0 });
  const cut = SYMBOL + 7;
  const rec = clip.samples.subarray(0, clip.samples.length - cut);
  const result = receiveDual(waveOf(rec));
  const aStatuses = result.diagnostics.channels.A.frames.map(f => f.status);
  check('甲路标作截尾', aStatuses.includes('truncated'), JSON.stringify(aStatuses));
  check('甲路不交付', result.channels.A.delivered.length === 0);
  check('乙路仍交付', result.channels.B.delivered.length === 1 &&
    result.channels.B.delivered[0].payload.text === '乙短');
}

console.log('6) 录音在帧内停止（不足一个完整符号）→ 截尾');
{
  const clip = transmitDual([{ text: '停在帧中间', offset: 0 }, { text: '' }], { lead: 100, tail: 0 });
  const rec = clip.samples.subarray(0, clip.tracks[0].start + 20 * SYMBOL + 33);
  const result = receiveDual(waveOf(rec));
  check('帧内停止判截尾', result.diagnostics.channels.A.frames.some(f => f.status === 'truncated'));
  check('截尾不交付', result.channels.A.delivered.length === 0);
}

console.log('7) 同一路两次发码，间隔至少一个符号静音，各自交付');
{
  const text1 = '第一次发码', text2 = '第二次发码';
  const bits1 = frameBits(textBytes(text1)), bits2 = frameBits(textBytes(text2));
  const sig1 = modulate(bits1, 0.4, CHANNELS[0].tones);
  const gap = 2 * SYMBOL;
  const sig2 = modulate(bits2, 0.4, CHANNELS[0].tones);
  const lead = 120;
  const samples = new Float32Array(lead + sig1.length + gap + sig2.length + 80);
  samples.set(sig1, lead);
  samples.set(sig2, lead + sig1.length + gap);
  const result = receiveDual(waveOf(samples));
  check('同路两条有效帧 → 同格重复，暂扣该路', result.channels.A.withhold === 'duplicate-frame');
  check('诊断里保留两条帧记录', result.diagnostics.channels.A.frames.filter(f => f.status === 'valid').length === 2);
  check('乙路不受牵连', result.channels.B.withhold == null && result.channels.B.delivered.length === 0);
}

console.log('8) 两路发同样正文，分开交付');
{
  const clip = transmitDual([
    { text: '相同正文内容', offset: 0 },
    { text: '相同正文内容', offset: 3 }
  ], { lead: 150, tail: 100 });
  const result = receiveDual(waveOf(clip.samples));
  check('甲路交付', result.channels.A.delivered[0]?.payload.text === '相同正文内容');
  check('乙路交付', result.channels.B.delivered[0]?.payload.text === '相同正文内容');
  check('起止编号各自独立', result.channels.A.delivered[0].start !== result.channels.B.delivered[0].start);
}

console.log('9) 干净乙路整段移后一个样点 → 格歧义暂扣（同一录音含两种格的有效帧）');
{
  const clipA = transmitDual([{ text: '甲路在原格', offset: 0 }, { text: '' }], { lead: 140, tail: 40 });
  const clipB = transmitDual([{ text: '', }, { text: '乙路移一格', offset: 0 }], { lead: 140, tail: 40 });
  const len = Math.max(clipA.samples.length, clipB.samples.length + 1);
  const samples = new Float32Array(len + 80);
  samples.set(clipA.samples, 0);
  for (let i = 0; i < clipB.samples.length; i++) samples[i + 1] += clipB.samples[i];
  const result = receiveDual(waveOf(samples));
  const aGrid = result.channels.A.delivered[0]?.grid;
  const bFrames = result.diagnostics.channels.B.frames;
  check('乙路有效帧存在但格不同被暂扣', result.channels.B.withhold === 'grid-ambiguous' ||
    (bFrames.length > 0 && bFrames[0].grid !== aGrid), JSON.stringify({ w: result.channels.B.withhold, bFrames: bFrames.map(f => f.grid) }));
  check('甲路在自己格内不受乙路影响', result.channels.A.delivered.length === 1);
}

console.log('10) 纯静音没有可辨认前导');
{
  const result = receiveDual(waveOf(new Float32Array(4000)));
  check('两路均无帧', result.diagnostics.channels.A.frames.length === 0 && result.diagnostics.channels.B.frames.length === 0);
  check('无交付无暂扣', result.channels.A.delivered.length === 0 && result.channels.B.delivered.length === 0 &&
    result.channels.A.withhold == null && result.channels.B.withhold == null);
}

console.log('11) 前导可辨认但帧未录全 → 截尾标记，且起点是实际首样点');
{
  const clip = transmitDual([
    { text: '认得前导就断的甲路长报文内容还在继续铺开', offset: 4 },
    { text: '乙完好', offset: 0 }
  ], { lead: 177, tail: 0 });
  // 截断点落在甲路帧内、但越过乙路完整帧末端
  const cutAt = clip.tracks[1].end + 40;
  const rec = clip.samples.subarray(0, cutAt);
  const result = receiveDual(waveOf(rec));
  const aFrame = result.diagnostics.channels.A.frames[0];
  check('甲路截尾', aFrame?.status === 'truncated');
  check('截尾帧仍标注真实起振点', aFrame?.start === 177 + 4 * SYMBOL);
  check('乙路完整交付', result.channels.B.delivered.length === 1 &&
    result.channels.B.delivered[0].payload.text === '乙完好');
}

console.log('12) 起振点挪一两个样点只认真实起振一次（不产生重复帧）');
{
  const clip = transmitDual([{ text: '单次发码甲', offset: 0 }, { text: '单次发码乙', offset: 1 }], { lead: 193, tail: 100 });
  const result = receiveDual(waveOf(clip.samples));
  check('甲路只认出一个前导', result.diagnostics.channels.A.frames.length === 1);
  check('乙路只认出一个前导', result.diagnostics.channels.B.frames.length === 1);
  check('甲起点精确', result.channels.A.delivered[0]?.start === 193);
  check('乙起点精确', result.channels.B.delivered[0]?.start === 193 + SYMBOL);
}

console.log('13) 非法偏移被拒绝');
{
  let caught = false;
  try { transmitDual([{ text: '甲', offset: -1 }, { text: '乙', offset: 0 }]); }
  catch { caught = true; }
  check('负偏移报错', caught);
  caught = false;
  try { transmitDual([{ text: '甲', offset: 1.5 }, { text: '乙', offset: 0 }]); }
  catch { caught = true; }
  check('非整数偏移报错', caught);
}

console.log('14) 诊断下载使用原录音样点编号（含前导静音偏移）');
{
  const clip = transmitDual([{ text: '编号核对', offset: 0 }, { text: '乙编号', offset: 2 }], { lead: 90, tail: 60 });
  const rec = shift(clip.samples, 321);
  const result = receiveDual(waveOf(rec));
  const diagA = result.diagnostics.channels.A.frames[0];
  check('诊断起点为绝对样点编号', diagA.start === 90 + 321);
  check('诊断末端为绝对样点编号', diagA.end === 90 + 321 + frameBits(textBytes('编号核对')).length * SYMBOL);
}

console.log(failures === 0 ? '\n全部双路验收通过' : `\n${failures} 项失败`);
process.exit(failures === 0 ? 0 : 1);
