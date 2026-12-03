import { readByte } from './bits.js';
import { SYMBOL } from './profile.js';
export function receiveByte(at, start) {
  const symbols = Array.from({ length: 8 }, (_, index) => at(start + index * SYMBOL));
  if (symbols.some(value => !value)) return { issue: 'truncated', symbols };
  if (symbols.some(value => !value.reliable)) return { issue: 'uncertain', symbols };
  return { value: readByte(symbols.map(x => x.bit)), symbols };
}
