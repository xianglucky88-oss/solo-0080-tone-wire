import { readByte } from './bits.js';
import { SYMBOL } from './profile.js';
export function receiveByte(at, start, { requireReliable = true } = {}) {
  const symbols = Array.from({ length: 8 }, (_, index) => at(start + index * SYMBOL));
  const windows = Array.from({ length: 8 }, (_, index) => start + index * SYMBOL);
  if (requireReliable) {
    if (symbols.some(value => !value)) return { issue: 'truncated', symbols, windows };
    if (symbols.some(value => !value.reliable)) return { issue: 'uncertain', symbols, windows };
  }
  return { value: readByte(symbols.map(x => x?.bit ?? 0)), symbols, windows };
}
export function rawByte(at, start) {
  const windows = Array.from({ length: 8 }, (_, index) => start + index * SYMBOL);
  return { symbols: windows.map(window => at(window)), windows, start };
}
