import { statusLabel } from './status.js';

export function showResult(root, result) {
  const { start, examined, reliable, crc, redundancy, complete } = result.diagnostics;
  root.querySelector('h2').textContent = statusLabel[result.status] ?? result.status;
  const facts = [];
  if (start != null) facts.push(`起点 ${start} 样点`);
  if (result.format) facts.push(result.format === 'guarded' ? '新格式' : '旧格式');
  if (examined) facts.push(`可靠符号 ${reliable}/${examined}`);
  if (start != null) facts.push(complete ? '录音覆盖完整帧' : '录音未覆盖完整帧');
  if (crc) facts.push(`校验 ${crc.actual.toString(16)} / ${crc.expected.toString(16)}`);
  if (redundancy) {
    const recovered = redundancy.recovered.length;
    const conflicts = redundancy.conflicts.length;
    const ambiguousLine = redundancy.ambiguous.length > 0
      && redundancy.ambiguous.every(entry => entry.indices.length > 1 || redundancy.parityErased.some(pair => pair.lane === entry.lane));
    facts.push(`冗余恢复 ${recovered} 位`);
    if (conflicts) facts.push(`冗余冲突 ${conflicts} 条`);
    if (redundancy.ambiguous.length) facts.push(`${ambiguousLine ? '冗余证据不足' : '冗余歧义'} ${redundancy.ambiguous.length} 条`);
  }
  root.querySelector('p').textContent = facts.length ? facts.join(' · ') : '录音前两秒内没有识别到完整前导。';
  const lines = [];
  if (result.payload) lines.push(result.payload.text ?? '正文为二进制', result.payload.hex);
  else lines.push('没有可交付正文');
  if (redundancy?.recovered.length) {
    lines.push('', '恢复符号窗：');
    for (const entry of redundancy.recovered) lines.push(`  符号 ${entry.symbol} ← 样点 ${entry.window}`);
  }
  if (redundancy?.conflicts.length) {
    lines.push('', '冲突校射线：');
    for (const entry of redundancy.conflicts) lines.push(`  第 ${entry.lane} 线${entry.windows.length ? ` · 样点 ${entry.windows.join(', ')}` : ''}`);
  }
  if (redundancy?.ambiguous.length) {
    lines.push('', '歧义校射线：');
    for (const entry of redundancy.ambiguous) lines.push(`  第 ${entry.lane} 线 · 样点 ${entry.windows.join(', ') || '无'}`);
  }
  root.querySelector('pre').textContent = lines.join('\n');
}
