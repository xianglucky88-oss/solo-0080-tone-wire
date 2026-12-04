// 生成任务要求的导频格式核验录音到 examples/pilot/：
//   正偏 / 负偏 / 零偏 / 开头有静音 的新格式 WAV，以及
//   相同正文、仅一段导频被移频的拒收对照录音。
// 运行：node tools/pilot-samples.js
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { transmit } from '../modem/source.js';
import { receive } from '../modem/receiver.js';
import { writeWave } from '../modem/wave-write.js';
import { PILOT_SEGMENT_SAMPLES, PILOT_GAP_SAMPLES } from '../modem/pilot.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = resolve(root, 'examples', 'pilot');
await mkdir(outDir, { recursive: true });

const TEXT = '站点 04 · 收到请复核';

function tone(frequency, samples, gain = 0.65) {
  const out = new Float32Array(samples);
  const step = 2 * Math.PI * frequency / 8000;
  let phase = 0;
  for (let i = 0; i < samples; i++) {
    out[i] = gain * Math.sin(phase);
    phase = (phase + step) % (2 * Math.PI);
  }
  return out;
}

async function emit(name, wave, label) {
  await writeFile(resolve(outDir, name), Buffer.from(wave));
  const result = receive(wave);
  const p = result.diagnostics?.pilot;
  console.log(`${name.padEnd(34)} ${label.padEnd(28)} => ${result.status}${p?.offsetHz != null ? ` δ=${p.offsetHz}` : ''}`);
  return result;
}

await emit('pilot-positive-plus47.wav', transmit(TEXT, { format: 'pilot', offset: 47 }).wave, '正偏 +47 Hz');
await emit('pilot-negative-minus63.wav', transmit(TEXT, { format: 'pilot', offset: -63 }).wave, '负偏 -63 Hz');
await emit('pilot-zero.wav', transmit(TEXT, { format: 'pilot', offset: 0 }).wave, '零偏 0 Hz');
await emit('pilot-leading-silence.wav',
  transmit(TEXT, { format: 'pilot', offset: 12, lead: 2600 + 17, tail: 321 }).wave,
  '开头导入静音 2617 样点');

// 对照：与零偏样例相同正文，仅把第二段（一位音）导频整体移到 2255 Hz（+55），
// 其余导频、间隔、前导、长度、正文、CRC 全部不变。
const base = transmit(TEXT, { format: 'pilot', offset: 0, lead: 180, tail: 120 });
const tampered = new Float32Array(base.samples);
const oneAt = 180 + PILOT_SEGMENT_SAMPLES + PILOT_GAP_SAMPLES;
tampered.set(tone(2200 + 55, PILOT_SEGMENT_SAMPLES), oneAt);
const tamperedWave = writeWave(tampered);
const tamperedResult = await emit('pilot-tampered-one-shifted.wav', tamperedWave, '仅一位导频 +55 Hz');
if (tamperedResult.status !== 'pilot-mismatch') {
  console.error('对照录音未按预期拒收');
  process.exitCode = 1;
}
console.log(`\n样例已写入 ${outDir}`);
