import { statusLabel } from './status.js';

function crcText(crc) {
  if (!crc) return '';
  return ` · 校验 ${crc.actual.toString(16).padStart(4, '0')} / ${crc.expected.toString(16).padStart(4, '0')}`;
}

function speedText(speed, intervalCount) {
  if (!speed) return intervalCount ? ` · 样点区间 ${intervalCount}` : '';
  return ` · 实际长度 ${speed.min}–${speed.max} 样点（最大相邻差 ${speed.maxStep}）· 区间 ${intervalCount}`;
}

export function showResult(root, result) {
  const d = result.diagnostics ?? {};
  root.querySelector('h2').textContent = statusLabel[result.status] ?? result.status;
  const line = d.start == null
    ? '录音开头两秒内没有识别到满足速度约束的完整前导。'
    : `起点 ${d.start} 样点 · 可靠符号 ${d.reliable ?? 0}/${d.examined ?? 0}${crcText(d.crc)}${speedText(d.speed, d.intervals?.length ?? 0)}`;
  root.querySelector('p').textContent = line;

  const pre = root.querySelector('pre');
  if (result.status === 'ambiguous' && Array.isArray(result.candidates) && result.candidates.length) {
    const lines = ['发现多个满足速度约束且通过校验的完整解释，正文不同，按歧义处理：', ''];
    result.candidates.forEach((candidate, index) => {
      lines.push(`候选 ${index + 1}（证据分 ${candidate.score}，起点 ${candidate.start}，CRC ${candidate.crc?.actual?.toString(16) ?? '?'}）`);
      lines.push(`  正文：${candidate.text ?? '（非 UTF-8）'}`);
      lines.push(`  十六进制：${candidate.hex}`);
      lines.push('');
    });
    lines.push('诊断导出包含每条候选实际使用的样点区间。');
    pre.textContent = lines.join('\n');
    return;
  }

  if (result.payload) {
    pre.textContent = `${result.payload.text ?? '正文为二进制'}\n${result.payload.hex}`;
    return;
  }

  const notes = [];
  if (result.status === 'truncated' && d.tail) {
    notes.push(`帧尾缺失：最后检查到符号 #${d.tail.index}（起始样点 ${d.tail.start}，剩余 ${d.tail.available} 样点${d.tail.partial ? '，末符号不完整' : '，符号缺失'}）。`);
  }
  if (result.status === 'uncertain' && d.failure?.interval) {
    const interval = d.failure.interval;
    notes.push(`不可判定符号 #${d.failure.index}：实际低信号窗 ${interval.start}–${interval.end}（${interval.length} 样点），不猜测其字节。`);
  }
  if (result.status === 'bad-crc' && d.crc) {
    notes.push('正文与校验基于同一次译码；校验失败，无正文进入导出。');
  }
  if (result.status === 'invalid-length') {
    notes.push(`长度字段值 ${d.lengthValue} 超出 1–120 字节范围。`);
  }
  pre.textContent = notes.length ? notes.join('\n') : '没有可交付正文';
}
