import { receiveByte } from './byte-reader.js';
import { LEADER, MAX_PAYLOAD, SYMBOL } from './profile.js';
import { crc16 } from './crc.js';
export function receivePacket(at, sync) {
  const start = sync.start + LEADER.length * SYMBOL;
  const bytes = [], symbols = [];
  const length = receiveByte(at, start);
  symbols.push(...length.symbols);
  if (length.issue) return { status: length.issue, bytes, symbols };
  if (!length.value || length.value > MAX_PAYLOAD) return { status: 'invalid-length', bytes, symbols };
  for (let index = 1; index <= length.value + 2; index++) {
    const next = receiveByte(at, start + index * 8 * SYMBOL);
    symbols.push(...next.symbols);
    if (next.issue) return { status: next.issue, bytes: bytes.slice(0, length.value), symbols };
    bytes.push(next.value);
  }
  const payload = bytes.slice(0, length.value);
  const expected = crc16([length.value, ...payload]);
  const actual = bytes.at(-2) * 256 + bytes.at(-1);
  return { status: expected === actual ? 'valid' : 'bad-crc', bytes: payload, symbols, crc: { expected, actual } };
}
