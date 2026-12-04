import { readByte } from './bits.js';
import { readEvidence } from './evidence.js';

const ISSUE_BY_REASON = {
  missing: 'truncated',
  silent: 'uncertain',
  weak: 'uncertain',
  'no-carrier': 'no-carrier',
  conflict: 'conflict'
};

// byteIndex 为整帧（前导之后）的字节序号，0 即长度字节。
export function receiveByte(caches, dataStart, offset, byteIndex) {
  const firstSymbol = byteIndex * 8;
  const symbols = Array.from({ length: 8 }, (_, index) =>
    readEvidence(caches, dataStart, offset, firstSymbol + index));
  const bad = symbols.find(symbol => !symbol.reliable);
  if (bad) return { issue: ISSUE_BY_REASON[bad.reason] ?? 'uncertain', symbols };
  return { value: readByte(symbols.map(symbol => symbol.bit)), symbols };
}
