import { statusLabel } from './status.js';
export function showResult(root, result) {
  const { start, examined, reliable, crc } = result.diagnostics;
  root.querySelector('h2').textContent = statusLabel[result.status];
  root.querySelector('p').textContent = start == null ? '录音前两秒内没有识别到完整前导。' : `起点 ${start} 样点 · 可靠符号 ${reliable}/${examined}${crc ? ` · 校验 ${crc.actual.toString(16)} / ${crc.expected.toString(16)}` : ''}`;
  root.querySelector('pre').textContent = result.payload ? `${result.payload.text ?? '正文为二进制'}\n${result.payload.hex}` : '没有可交付正文';
}
