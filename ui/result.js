import { statusLabel } from './status.js';
import { CHANNELS } from '../modem/profile.js';

const withholdLabel = {
  'grid-ambiguous': '有效帧跨了不同的 80 样点格，显示格有歧义，暂扣本路交付',
  'duplicate-frame': '同一格内本路有两条有效帧，暂扣本路交付'
};

export function showResult(root, result) {
  const { start, examined, reliable, crc } = result.diagnostics;
  root.querySelector('h2').textContent = statusLabel[result.status];
  root.querySelector('p').textContent = start == null ? '录音前两秒内没有识别到完整前导。' : `起点 ${start} 样点 · 可靠符号 ${reliable}/${examined}${crc ? ` · 校验 ${crc.actual.toString(16)} / ${crc.expected.toString(16)}` : ''}`;
  root.querySelector('pre').textContent = result.payload ? `${result.payload.text ?? '正文为二进制'}\n${result.payload.hex}` : '没有可交付正文';
}

function frameLine(frame) {
  const tail = frame.end == null ? ' · 截尾（无完整末端）' : ` · 末端 ${frame.end}`;
  const crc = frame.crc ? ` · 校验 ${frame.crc.actual.toString(16)}/${frame.crc.expected.toString(16)}` : '';
  const body = frame.payload?.text ? `\n  正文 ${frame.payload.text}  [${frame.payload.hex}]` : '';
  return `  [${statusLabel[frame.status]}] 起点 ${frame.start} · 格 ${frame.grid}${tail}${crc}${body}`;
}

export function showDualResult(root, result) {
  const head = [];
  const blocks = [];
  for (const profile of CHANNELS) {
    const channel = result.channels[profile.id];
    const diag = result.diagnostics.channels[profile.id];
    head.push(`${profile.label}：交付 ${channel.delivered.length} 条${channel.withhold ? `（${withholdLabel[channel.withhold]}）` : ''}`);
    const lines = diag.frames.length
      ? diag.frames.map(frameLine)
      : ['  未辨认到前导（空路或纯静音）'];
    for (const item of channel.delivered) {
      lines.push(`  → 交付：起点 ${item.start} · 末端 ${item.end} · 格 ${item.grid} · ${item.payload.text}`);
    }
    blocks.push(`${profile.label}\n${lines.join('\n')}`);
  }
  root.querySelector('h2').textContent = '双路接收结果';
  root.querySelector('p').textContent = head.join('　');
  root.querySelector('pre').textContent = blocks.join('\n\n');
}
