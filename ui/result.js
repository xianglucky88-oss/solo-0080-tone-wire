import { statusLabel } from './status.js';

const SUPPORT_LABEL = { left: '左路支持', right: '右路支持', both: '两路共同支持' };
const REASON_LABEL = {
  'dual-reliable': '双路可靠', 'dual-weak': '双弱合并', 'single-reliable': '单路可靠',
  conflict: '判位冲突', missing: '样点缺失', silence: '音量不足',
  weak: '音量不足', 'no-carrier': '无有效载频'
};

function payloadText(payload) {
  if (!payload) return '没有可交付正文';
  return `${payload.text ?? '正文为二进制'}\n${payload.hex}`;
}

function spanText(span, channels) {
  if (!span) return '未使用样点区间';
  const left = `左路样点 ${span.left.start}–${span.left.end}`;
  if (channels < 2) return left;
  return `${left}\n右路样点 ${span.right.start}–${span.right.end}`;
}

export function showResult(root, result) {
  const diag = result.diagnostics;
  const { start, examined, reliable, singleSupport, jointSupport, conflicts,
    missing, silence, noCarrier, crc } = diag;
  root.querySelector('h2').textContent = statusLabel[result.status];
  const head = [
    start == null ? '录音前两秒内没有识别到完整前导。'
      : `${result.channels > 1 ? '双声道' : '单声道'} · 左路起点 ${start} 样点${diag.offset ? ` · 右路时差 ${diag.offset} 样点` : ''}`,
    `可靠符号 ${reliable}/${examined}（单路 ${singleSupport} · 共同 ${jointSupport}）`,
    `冲突 ${conflicts} · 缺样 ${missing} · 音量不足 ${silence} · 异频 ${noCarrier}`,
    crc ? `校验 ${crc.actual.toString(16)} / ${crc.expected.toString(16)}` : ''
  ].filter(Boolean);
  const body = [];
  if (result.status === 'ambiguous') {
    body.push(`发现 ${result.interpretations.length} 种不同正文，不予交付：`);
    result.interpretations.forEach((item, index) =>
      body.push(`#${index + 1} 起点 ${item.start} 时差 ${item.offset}：${payloadText(item.payload)}`));
  } else {
    body.push(payloadText(result.payload));
  }
  body.push(spanText(diag.span, result.channels));
  const firstUnreliable = diag.evidence?.find(item => !['dual-reliable', 'dual-weak', 'single-reliable'].includes(item.reason));
  if (firstUnreliable) {
    body.push(`首个失败符号：${REASON_LABEL[firstUnreliable.reason] ?? firstUnreliable.reason}（左窗 ${firstUnreliable.windows.find(w => w.track === 'left')?.start ?? '—'}）`);
  }
  root.querySelector('p').textContent = head.join(' · ');
  root.querySelector('pre').textContent = body.join('\n');
}
