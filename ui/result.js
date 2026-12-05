import { statusLabel, formatLabel, illegalReasonLabel } from './status.js';
export function showResult(root, result) {
  const { start, examined, reliable, crc, format, reason, run } = result.diagnostics;
  root.querySelector('h2').textContent = statusLabel[result.status] ?? result.status;
  if (start == null) {
    root.querySelector('p').textContent = '录音前两秒内没有识别到完整前导。';
  } else {
    const parts = [
      `起点 ${start} 样点`,
      `格式 ${formatLabel[format] ?? format ?? '原格式'}`,
      `可靠符号 ${reliable}/${examined}`
    ];
    if (crc) parts.push(`校验 ${crc.actual.toString(16)} / ${crc.expected.toString(16)}`);
    if (reason && illegalReasonLabel[reason]) parts.push(`拒绝原因：${illegalReasonLabel[reason]}`);
    if (run && run.max > 3) parts.push(`实测最长同频连音 ${run.max} 符号`);
    root.querySelector('p').textContent = parts.join(' · ');
  }
  root.querySelector('pre').textContent = result.payload ? `${result.payload.text ?? '正文为二进制'}\n${result.payload.hex}` : '没有可交付正文';
}
