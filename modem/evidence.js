import { SYMBOL } from './profile.js';
import { fuse } from './fusion.js';

// 在左声道网格起点 start 与全局固定时差 offset 下读取第 index 个融合符号。
export function readEvidence(caches, start, offset, index) {
  const leftAt = caches[0](start + index * SYMBOL);
  const rightAt = caches.length > 1 ? caches[1](start + offset + index * SYMBOL) : null;
  return fuse(leftAt, rightAt);
}

export function evidenceSpan(symbol) {
  const spans = [];
  if (symbol.left.end != null) spans.push({ track: 'left', start: symbol.left.start, end: symbol.left.end });
  if (symbol.right?.end != null) spans.push({ track: 'right', start: symbol.right.start, end: symbol.right.end });
  return spans;
}
