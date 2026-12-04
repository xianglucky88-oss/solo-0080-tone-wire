import { receiveByte } from './byte-reader.js';
import { LEADER, MAX_PAYLOAD, SYMBOL } from './profile.js';
import { crc16 } from './crc.js';
import { readEvidence } from './evidence.js';

// 从一个前导候选出发读整帧：前导、长度、正文、CRC 每个符号都必须带录音证据。
// 任何静音、缺样、冲突或异频都直接失败，绝不以校验反推缺符号的值。
export function receivePacket(caches, candidate) {
  const { start, offset } = candidate;
  const dataStart = start + LEADER.length * SYMBOL;
  const bytes = [];
  const symbols = LEADER.map((_, index) => readEvidence(caches, start, offset, index));
  const readAt = byteIndex => receiveByte(caches, dataStart, offset, byteIndex);
  const length = readAt(0);
  symbols.push(...length.symbols);
  if (length.issue) return { status: length.issue, bytes, symbols };
  if (!length.value || length.value > MAX_PAYLOAD) return { status: 'invalid-length', bytes, symbols };
  for (let index = 1; index <= length.value + 2; index++) {
    const next = readAt(index);
    symbols.push(...next.symbols);
    if (next.issue) return { status: next.issue, bytes: bytes.slice(0, length.value), symbols };
    bytes.push(next.value);
  }
  const payload = bytes.slice(0, length.value);
  const expected = crc16([length.value, ...payload]);
  const actual = bytes.at(-2) * 256 + bytes.at(-1);
  return { status: expected === actual ? 'valid' : 'bad-crc', bytes: payload, symbols,
    crc: { expected, actual } };
}

export function packetSpan(candidate, symbolCount) {
  const start = candidate.start;
  return {
    left: { start, end: start + symbolCount * SYMBOL },
    right: { start: start + candidate.offset, end: start + candidate.offset + symbolCount * SYMBOL }
  };
}
