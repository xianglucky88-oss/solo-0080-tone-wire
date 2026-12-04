// 本地自检：速度约束、三份指定录音、截断/不确定优先级、歧义裁决策略。
// 运行：npm run selfcheck
import { generateTape, roundTripSchedule } from './tape-lab.js';
import { transmit } from '../modem/source.js';
import { receive } from '../modem/receiver.js';
import { frameBits } from '../modem/frame.js';
import { textBytes } from '../modem/payload.js';
import { checkSchedule, LENGTH_MIN, LENGTH_MAX } from '../modem/speed.js';
import { groupAdmissible } from '../modem/verdict.js';
import { writeWave } from '../modem/wave-write.js';

let failures = 0;
function assert(condition, message) {
  if (condition) console.log(`  ✓ ${message}`);
  else { failures++; console.error(`  ✗ ${message}`); }
}

function decodeTape(tape) { return receive(tape.wave); }

console.log('1) 速度约束');
assert(LENGTH_MIN === 76 && LENGTH_MAX === 84, '±5% 取整允许范围为 76–84 样点');
assert(checkSchedule(roundTripSchedule(232)).ok, '往返曲线满足范围与相邻步长约束');
assert(checkSchedule([80, 82]).ok === false && checkSchedule([80, 82]).reason === 'adjacent-step', '相邻差 2 被拒绝');
assert(checkSchedule([76, 77, 78, 79, 80, 81, 82, 83, 84]).ok, '连续步长 1 遍历全范围合法');

console.log('2) 录音一：缓慢往返 + 中部同频符号');
{
  const text = '速度往返同频复核';
  const bits = frameBits(textBytes(text));
  const schedule = roundTripSchedule(bits.length);
  const tape = generateTape({ text, schedule });
  const result = decodeTape(tape);
  assert(result.status === 'valid', `状态 valid（实际 ${result.status}）`);
  assert(result.payload?.text === text, '正文正确恢复');
  assert(result.diagnostics.start === 213, '前导起点为 213 样点');
  assert(result.diagnostics.crc.expected === result.diagnostics.crc.actual, 'CRC 通过');
  assert(result.diagnostics.intervals.length === bits.length, '诊断给出全部符号的实际区间');
  let exact = 0;
  for (let i = 0; i < bits.length; i++) if (result.diagnostics.intervals[i].n === schedule[i]) exact++;
  assert(exact === bits.length, `实际长度序列与生成序列完全一致（${exact}/${bits.length}）`);
  const runIndexes = [106, 107, 108, 109, 110, 111, 112];
  assert(runIndexes.every(i => result.diagnostics.intervals[i].bit === 1), '中部 7 枚同频（2200 Hz）符号边界逐一确定');
  assert(result.diagnostics.speed.maxStep === 1 && result.diagnostics.speed.min === 76 && result.diagnostics.speed.max === 84, '长度统计覆盖 76–84 且最大相邻差 1');
}

console.log('3) 录音二：校验末位截断');
{
  const text = '速度往返同频复核';
  const bits = frameBits(textBytes(text));
  const tape = generateTape({ text, schedule: roundTripSchedule(bits.length), truncateAtSymbolEnd: bits.length - 1 });
  const result = decodeTape(tape);
  assert(result.status === 'truncated', `状态 truncated（实际 ${result.status}）`);
  assert(result.payload === null, '截断时不交付正文');
  assert(result.diagnostics.tail?.index === bits.length - 1, '诊断指明缺失的末位校验符号');
  assert(result.diagnostics.reliable === result.diagnostics.examined, '已检查前缀全部可判定');
}

console.log('4) 录音三：标准速度旧录音');
{
  const old = transmit('水位复核 04', { lead: 213 });
  const result = receive(old.wave);
  assert(result.status === 'valid', `状态 valid（实际 ${result.status}）`);
  assert(result.payload?.text === '水位复核 04', '旧录音正文正确');
  assert(result.diagnostics.start === 213, '起点 213 样点');
  assert(result.diagnostics.intervals.every(i => i.n === 80), '全部区间为标准 80 样点');
  assert(result.diagnostics.crc.expected === result.diagnostics.crc.actual, 'CRC 通过');
}

console.log('5) 截断前已有不可判定符号 -> 不确定');
{
  const text = '速度往返同频复核';
  const tape = generateTape({ text, schedule: roundTripSchedule(frameBits(textBytes(text)).length) });
  const hole = tape.intervals[106];
  tape.samples.fill(0, hole.start, hole.end);
  const cutAt = tape.intervals[tape.bits.length - 1].start;
  const result = receive(writeWave(tape.samples.slice(0, cutAt)));
  assert(result.status === 'uncertain', `状态 uncertain（实际 ${result.status}）`);
  assert(result.diagnostics.failure?.index === 106, '定位到先前的低信号符号 #106');
  assert(result.payload === null, '不确定时不交付正文');
}

console.log('6) 歧义裁决策略');
{
  const item = (body, score, crcOk = true, admissible = true) => ({
    bodyKey: body, candidate: { payloadBytes: Array.from(Buffer.from(body, 'hex')), score, crcOk }, admissible
  });
  const groupsTwo = groupAdmissible([
    item('e6b0b4', 100), item('e6b0b5', 99), item('e6b0b4', 98),
    { bodyKey: 'dead', candidate: { score: 200 }, admissible: false }
  ]);
  assert(groupsTwo.size === 2, '两个不同正文的 CRC 干净解释分成两组');
  assert(groupsTwo.get('e6b0b4')[0].candidate.score === 100, '同正文多条解释按证据排序');
  const groupsOne = groupAdmissible([item('abcd', 1), item('abcd', 9), item('abcd', 5)]);
  assert(groupsOne.size === 1 && groupsOne.get('abcd')[0].candidate.score === 9, '同一正文采用证据最强的一条');
}

console.log('7) 静音不产生前导');
{
  const result = receive(writeWave(new Float32Array(4000)));
  assert(result.status === 'no-leader', '纯静音返回 no-leader');
}

if (failures) { console.error(`\n自检失败：${failures} 项`); process.exit(1); }
console.log('\n全部自检通过。');
