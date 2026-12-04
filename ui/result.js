import { statusLabel } from './status.js';

function formatHz(value) {
  return Number(value).toFixed(2);
}

function pilotLine(pilot) {
  if (!pilot) return '';
  const parts = [];
  if (pilot.zeroOffsetHz != null && pilot.oneOffsetHz != null) {
    parts.push(`导频实测偏移：零位 ${formatHz(pilot.zeroOffsetHz)} Hz、一位 ${formatHz(pilot.oneOffsetHz)} Hz`);
  }
  if (pilot.kind !== 'conflict' && pilot.offsetHz != null) {
    parts.push(`共同整数偏移 ${pilot.offsetHz >= 0 ? '+' : ''}${pilot.offsetHz} Hz`);
  }
  if (pilot.pilotStart != null && pilot.leaderStart != null) {
    parts.push(`导频起点 ${pilot.pilotStart} · 前导起点 ${pilot.leaderStart} 样点`);
  }
  return parts.join(' · ');
}

function ambiguityText(ambiguity) {
  if (!ambiguity) return '';
  const lines = [`发现 ${ambiguity.interpretations.length} 个都能通过导频、前导与 CRC 的新格式解释，其中 ${ambiguity.distinctCount} 种结论互不相同：`];
  ambiguity.interpretations.forEach((item, index) => {
    lines.push(`\n解释 ${index + 1}：导频起点 ${item.start} · 前导起点 ${item.leaderStart} · 报文结束 ${item.end} · 偏移 ${item.offset ?? '?'} Hz`);
    lines.push(`正文：${item.payloadText ?? '（非 UTF-8 文本）'}`);
    lines.push(`HEX：${item.payloadHex}`);
  });
  return lines.join('\n');
}

export function showResult(root, result) {
  const { start, examined, reliable, crc, pilot, ambiguity } = result.diagnostics;
  const title = statusLabel[result.status] ?? result.status;
  root.querySelector('h2').textContent =
    result.format === 'pilot' && result.status === 'valid' ? `${title} · 可校准导频新格式` : title;

  const lines = [];
  if (start != null) {
    lines.push(`前导起点 ${start} 样点 · 可靠符号 ${reliable}/${examined}${crc ? ` · 校验 ${crc.actual.toString(16)} / ${crc.expected.toString(16)}` : ''}`);
  } else if (result.status === 'no-leader') {
    lines.push('录音前两秒内没有识别到完整前导。');
  }
  const pilotText = pilotLine(pilot);
  if (pilotText) lines.push(pilotText);
  root.querySelector('p').textContent = lines.join('\n');

  const pre = root.querySelector('pre');
  if (result.payload) {
    pre.textContent = `${result.payload.text ?? '正文为二进制'}\n${result.payload.hex}`;
  } else if (result.status === 'pilot-mismatch') {
    pre.textContent = '该录音确认包含两支导频及相邻静音，但两支音的实测偏移超出共同容差，按规则拒收，且不剥除导频按普通码取文：\n' +
      ((pilot?.reasons ?? []).map(reason => `· ${reason}`).join('\n') || '导频一致性裁决未通过');
  } else if (result.status === 'ambiguous') {
    pre.textContent = ambiguityText(ambiguity);
  } else {
    pre.textContent = '没有可交付正文';
  }
}
