// 新导频格式的往返与拒收核验：
//   node tools/pilot-check.js
// 覆盖：正偏/负偏/零偏/开头静音往返、全整数偏移扫描、单段导频移频拒收、
//   去掉导频后普通码仍可解（证明拒收不是因为报文损坏）、旧格式与“老式码前混单音”兼容、
//   半赫兹取整规则、多解释歧义、不同导入静音位置的边界锚定。
import { transmit } from '../modem/source.js';
import { receive } from '../modem/receiver.js';
import { writeWave } from '../modem/wave-write.js';
import { readWave } from '../modem/wave-read.js';
import { frameBits } from '../modem/frame.js';
import { textBytes } from '../modem/payload.js';
import { modulate } from '../modem/oscillator.js';
import { pad } from '../modem/padding.js';
import {
  PILOT_SEGMENT_SAMPLES, PILOT_GAP_SAMPLES, PILOT_PREFIX_SAMPLES,
  pilotPrefixSamples, resolvePilotOffset, nearestIntegerHalfTowardZero
} from '../modem/pilot.js';

const TEXT = '站点 04 · 收到请复核';
let failures = 0;
let checks = 0;
function check(name, condition, detail = '') {
  checks++;
  if (condition) {
    console.log(`  PASS  ${name}`);
  } else {
    failures++;
    console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}
function section(title) { console.log(`\n== ${title} ==`); }

function toneSamples(frequency, samples, gain = 0.65) {
  const out = new Float32Array(samples);
  const step = 2 * Math.PI * frequency / 8000;
  let phase = 0;
  for (let i = 0; i < samples; i++) {
    out[i] = gain * Math.sin(phase);
    phase = (phase + step) % (2 * Math.PI);
  }
  return out;
}

function pilotRoundTrip(label, offset, lead = 180, tail = 120, text = TEXT) {
  const clip = transmit(text, { format: 'pilot', offset, lead, tail });
  check(`${label} WAV 是标准 PCM 帧长`, clip.wave.byteLength === 44 + clip.samples.length * 2,
    `bytes=${clip.wave.byteLength} samples=${clip.samples.length}`);
  const decoded = receive(clip.wave);
  const pilot = decoded.diagnostics?.pilot;
  check(`${label} 往返状态 valid`, decoded.status === 'valid', `status=${decoded.status}`);
  check(`${label} 识别为 pilot 格式`, decoded.format === 'pilot', `format=${decoded.format}`);
  check(`${label} 正文一致`, decoded.payload?.text === text, `got=${JSON.stringify(decoded.payload?.text)}`);
  check(`${label} 共同整数偏移=${offset}`, pilot?.offsetHz === offset, `offset=${pilot?.offsetHz}`);
  check(`${label} 实测两支偏移都贴近 ${offset} Hz`,
    pilot && Math.abs(pilot.zeroOffsetHz - offset) < 0.5 && Math.abs(pilot.oneOffsetHz - offset) < 0.5,
    `meas=[${pilot?.zeroOffsetHz}, ${pilot?.oneOffsetHz}]`);
  check(`${label} 导频边界锚定到导入静音之后`,
    pilot && Math.abs(pilot.pilotStart - lead) <= 8 && pilot.leaderStart === pilot.pilotStart + PILOT_PREFIX_SAMPLES,
    `pilotStart=${pilot?.pilotStart} lead=${lead} q=${pilot?.leaderStart}`);
  return { clip, decoded };
}

section('1. 规定的四种往返（正偏 / 负偏 / 零偏 / 开头有静音）');
pilotRoundTrip('正偏 +47', 47);
pilotRoundTrip('负偏 -63', -63);
pilotRoundTrip('零偏 0', 0);
pilotRoundTrip('开头长静音（lead=2600，非符号整倍）', 12, 2600 + 17, 321);
pilotRoundTrip('边界正偏 +80', 80, 0, 0);
pilotRoundTrip('边界负偏 -80', -80, 7, 9);

section('2. -80…+80 全部整数偏移扫描');
let sweepBad = [];
for (let offset = -80; offset <= 80; offset++) {
  const clip = transmit('校准', { format: 'pilot', offset, lead: 133 });
  const decoded = receive(clip.wave);
  if (decoded.status !== 'valid' || decoded.diagnostics.pilot.offsetHz !== offset ||
      decoded.payload?.text !== '校准') {
    sweepBad.push({ offset, status: decoded.status, got: decoded.diagnostics?.pilot?.offsetHz, text: decoded.payload?.text });
  }
}
check('161 个整数偏移全部正确往返且报告同一整数偏移', sweepBad.length === 0, JSON.stringify(sweepBad.slice(0, 5)));

section('3. 不同导入/导出静音长度下以内部相接点为准');
const paddingCases = [[0, 0], [1, 1], [79, 0], [80, 80], [81, 120], [180, 120], [1000, 500], [4096, 2048]];
let padBad = [];
for (const [lead, tail] of paddingCases) {
  const clip = transmit(TEXT, { format: 'pilot', offset: 12, lead, tail });
  const decoded = receive(clip.wave);
  const p = decoded.diagnostics?.pilot;
  if (decoded.status !== 'valid' || p?.offsetHz !== 12 || Math.abs(p.pilotStart - lead) > 8) {
    padBad.push({ lead, tail, status: decoded.status, p: p?.pilotStart, off: p?.offsetHz });
  }
}
check('8 种首尾静音组合均正确锚定并解码', padBad.length === 0, JSON.stringify(padBad));

section('4. 只有一段导频被移频的录音必须拒收（即使长度与 CRC 正确）');
{
  const lead = 240;
  const clip = transmit(TEXT, { format: 'pilot', offset: 0, lead, tail: 90 });
  // 仅把“一位导频”整段换成 +55 Hz 的音；零位导频、间隔、前导、正文、CRC 全部保持原样。
  const tampered = new Float32Array(clip.samples);
  const oneAt = lead + PILOT_SEGMENT_SAMPLES + PILOT_GAP_SAMPLES;
  tampered.set(toneSamples(2200 + 55, PILOT_SEGMENT_SAMPLES), oneAt);
  const tamperedWave = writeWave(tampered);
  const result = receive(tamperedWave);
  const p = result.diagnostics?.pilot;
  check('单段导频移频 → pilot-mismatch 拒收', result.status === 'pilot-mismatch', `status=${result.status}`);
  check('拒收结果不交付正文', result.payload === null, `payload=${JSON.stringify(result.payload?.text)}`);
  check('诊断记录两支实测偏移且列出超差原因',
    p && Math.abs(p.zeroOffsetHz) < 0.5 && Math.abs(p.oneOffsetHz - 55) < 0.5 &&
    (result.diagnostics.pilotConflicts?.length ?? 0) >= 1 && p.reasons.length > 0,
    JSON.stringify(p));

  // 同一录音去掉 800 样点导频前缀后，普通码路径应能取出相同报文——
  // 证明正文/长度/CRC 完好，拒收确实由导频容差触发，且接收器没有偷偷走剥导频回退。
  const stripped = new Float32Array(lead + (clip.samples.length - lead - PILOT_PREFIX_SAMPLES));
  stripped.set(clip.samples.slice(0, lead), 0);
  stripped.set(clip.samples.slice(lead + PILOT_PREFIX_SAMPLES), lead);
  const legacyOfSameBody = receive(writeWave(stripped));
  check('剥掉导频后同一正文可由原格式解出（对照）',
    legacyOfSameBody.status === 'valid' && legacyOfSameBody.format === 'legacy' &&
    legacyOfSameBody.payload?.text === TEXT,
    `status=${legacyOfSameBody.status} format=${legacyOfSameBody.format} text=${legacyOfSameBody.payload?.text}`);

  // 另一变体：移动零位导频 -70 Hz。
  const tamperedZero = new Float32Array(clip.samples);
  tamperedZero.set(toneSamples(1200 - 70, PILOT_SEGMENT_SAMPLES), lead);
  const resultZero = receive(writeWave(tamperedZero));
  check('零位导频单段移频同样拒收', resultZero.status === 'pilot-mismatch' && resultZero.payload === null,
    `status=${resultZero.status}`);

  // 第三变体：一位导频被换成零位名义音（两支音变成同频）。
  const swapped = new Float32Array(clip.samples);
  swapped.set(toneSamples(1200, PILOT_SEGMENT_SAMPLES), oneAt);
  const resultSwap = receive(writeWave(swapped));
  check('一位导频被换成另一支音时拒收', resultSwap.status === 'pilot-mismatch', `status=${resultSwap.status}`);
}

section('5. 没有新式导频的旧 WAV 仍按原格式收发');
{
  const legacy = transmit(TEXT, { lead: 213 });
  check('默认发送仍是 legacy 格式', legacy.format === 'legacy' && legacy.offset === 0);
  const decoded = receive(legacy.wave);
  check('旧 WAV 往返 valid / legacy', decoded.status === 'valid' && decoded.format === 'legacy' &&
    decoded.payload?.text === TEXT, `status=${decoded.status} format=${decoded.format}`);
  const reread = readWave(legacy.wave);
  check('旧 WAV 样点数与元数据相符', reread.length === legacy.samples.length);

  // 老式码前混进一段单音（4 符号 1200 Hz + 1 符号静音），不得触发新格式拒收，应按旧格式解出。
  const bits = frameBits(textBytes(TEXT));
  const body = modulate(bits, 0.65);
  const leadSilence = 180;
  const lone = new Float32Array(leadSilence + PILOT_SEGMENT_SAMPLES + PILOT_GAP_SAMPLES + body.length + 120);
  lone.set(toneSamples(1200, PILOT_SEGMENT_SAMPLES), leadSilence);
  lone.set(body, leadSilence + PILOT_SEGMENT_SAMPLES + PILOT_GAP_SAMPLES);
  const prefixed = receive(writeWave(lone));
  check('老式码前混一段单音 → 仍按原格式取出报文',
    prefixed.status === 'valid' && prefixed.format === 'legacy' && prefixed.payload?.text === TEXT,
    `status=${prefixed.status} format=${prefixed.format} text=${prefixed.payload?.text}`);

  // 单音后直接接前导（无间隔静音）的变体同样走旧格式。
  const loneNoGap = new Float32Array(leadSilence + PILOT_SEGMENT_SAMPLES + body.length + 120);
  loneNoGap.set(toneSamples(2200, PILOT_SEGMENT_SAMPLES), leadSilence);
  loneNoGap.set(body, leadSilence + PILOT_SEGMENT_SAMPLES);
  const prefixed2 = receive(writeWave(loneNoGap));
  check('单音紧贴老式前导 → 仍按原格式取出报文',
    prefixed2.status === 'valid' && prefixed2.format === 'legacy' && prefixed2.payload?.text === TEXT,
    `status=${prefixed2.status} format=${prefixed2.format}`);
}

section('6. 偏移容差与半赫兹取整规则');
{
  const ok = (z, o, expectedOffset, name) => {
    const r = resolvePilotOffset(z, o);
    check(name, r.ok && r.offset === expectedOffset, JSON.stringify(r));
  };
  const bad = (z, o, name) => check(name, !resolvePilotOffset(z, o).ok);
  ok(0, 0, 0, '两支零偏 → 共同偏移 0');
  ok(47, 47, 47, '两支同偏 +47');
  ok(-63, -63, -63, '两支同偏 -63');
  ok(0, 1, 0, '平均 +0.5 恰半赫兹 → 取绝对值较小的 0');
  ok(-1, 0, 0, '平均 -0.5 恰半赫兹 → 取绝对值较小的 0');
  ok(2, 3, 2, '平均 +2.5 → 取 2（绝对值较小）');
  ok(-3, -2, -2, '平均 -2.5 → 取 -2（绝对值较小）');
  ok(0, 4, 2, '临界：相差 4 且各距均值整数 2，成立');
  ok(-2, 2, 0, '临界：±2 距 0 均为 2，成立');
  check('nearestIntegerHalfTowardZero 直接规则',
    nearestIntegerHalfTowardZero(2.5) === 2 && nearestIntegerHalfTowardZero(-2.5) === -2 &&
    nearestIntegerHalfTowardZero(0.5) === 0 && nearestIntegerHalfTowardZero(-0.5) === 0 &&
    nearestIntegerHalfTowardZero(2.499) === 2 && nearestIntegerHalfTowardZero(2.501) === 3);
  bad(0, 5, '相差 5 Hz → 超共同容差');
  bad(0, 4.1, '相差 4.1 Hz → 超共同容差');
  bad(0, 6, '相差 6 Hz → 拒收');
}

section('7. 多个可成立的新格式解释结论不同 → 歧义');
{
  const first = transmit('站点甲 01', { format: 'pilot', offset: 12, lead: 200, tail: 100 });
  const second = transmit('站点乙 99', { format: 'pilot', offset: -34, lead: 300, tail: 100 });
  const combined = new Float32Array(first.samples.length + second.samples.length);
  combined.set(first.samples, 0);
  combined.set(second.samples, first.samples.length);
  const result = receive(writeWave(combined));
  const interpretations = result.diagnostics?.ambiguity?.interpretations ?? [];
  check('两段完整新报文同录 → status=ambiguous', result.status === 'ambiguous', `status=${result.status}`);
  check('歧义诊断给出两个不同起止/正文/偏移解释',
    result.diagnostics?.ambiguity?.distinctCount === 2 &&
    interpretations.some(i => i.offset === 12 && i.payloadHex.includes('e7 94 b2')) &&
    interpretations.some(i => i.offset === -34 && i.payloadHex.includes('e4 b9 99')),
    JSON.stringify(interpretations.map(i => ({ q: i.leaderStart, off: i.offset, hex: i.payloadHex }))));
  check('歧义时不交付单一正文', result.payload === null);
}

section('8. 损坏/截断的新格式报文不被误认有效');
{
  const clip = transmit(TEXT, { format: 'pilot', offset: 20 });
  const truncated = clip.samples.slice(0, clip.samples.length - 900);
  const result = receive(writeWave(truncated));
  check('新格式报文缺尾 → 非 valid 且无正文', result.status !== 'valid' && result.payload === null,
    `status=${result.status}`);

  // 在比特层翻转正文中的一位，重新合成带导频的新格式 WAV：导频与前导仍成立，但 CRC 必须失败。
  const corruptedBits = clip.bits.slice();
  corruptedBits[60] = 1 - corruptedBits[60];
  const rebuilt = new Float32Array(PILOT_PREFIX_SAMPLES + corruptedBits.length * 80);
  rebuilt.set(pilotPrefixSamples(20, 0.65), 0);
  rebuilt.set(modulate(corruptedBits, 0.65, 20), PILOT_PREFIX_SAMPLES);
  const badCrc = receive(writeWave(pad(rebuilt, 180, 120)));
  check('导频/前导成立但正文改位 → bad-crc 且无正文',
    badCrc.status === 'bad-crc' && badCrc.format === 'pilot' && badCrc.payload === null,
    `status=${badCrc.status} format=${badCrc.format}`);
}

console.log(`\n========================================`);
console.log(`核验项 ${checks} 个，失败 ${failures} 个`);
if (failures > 0) {
  console.log('PILOT CHECK FAILED');
  process.exitCode = 1;
} else {
  console.log('PILOT CHECK ALL PASSED');
}
