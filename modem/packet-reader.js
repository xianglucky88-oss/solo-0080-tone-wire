import { receiveByte } from './byte-reader.js';
import { LEADER, MAX_PAYLOAD, SYMBOL } from './profile.js';
import { crc16 } from './crc.js';
import { SHORT_ID_BIT } from './short-code.js';
import { receiveShortPacket } from './short-reader.js';

// 前导之后的第一个符号就是最早的格式区分位：
// 旧格式该位是长度字节最高位，而允许长度 1–120（<128），故恒为 0；
// 新格式识别位固定为 1。
// 一旦按 1 进入新格式路径，任何失败都由新格式规则裁决，不回退旧格式。
export function receivePacket(at, sync) {
  const start = sync.start + LEADER.length * SYMBOL;
  const first = at(start);
  if (!first) return { status: 'truncated', bytes: [], symbols: [] };
  if (!first.reliable) return { status: 'uncertain', bytes: [], symbols: [first] };
  if (first.bit === SHORT_ID_BIT) {
    const result = receiveShortPacket(at, sync);
    return { ...result, format: 'short' };
  }
  return receiveOldPacket(at, start);
}

// 旧格式：长度字节 + 正文 + CRC-16，按高位优先逐字节读取；
// 不施加新格式的连音限制，旧的长同音（长鸣报警式）录音仍按旧规则读取。
function receiveOldPacket(at, start) {
  const bytes = [], symbols = [];
  const length = receiveByte(at, start);
  symbols.push(...length.symbols);
  if (length.issue) return { status: length.issue, bytes, symbols, format: 'old' };
  if (!length.value || length.value > MAX_PAYLOAD) {
    return { status: 'invalid-length', bytes, symbols, format: 'old' };
  }
  for (let index = 1; index <= length.value + 2; index++) {
    const next = receiveByte(at, start + index * 8 * SYMBOL);
    symbols.push(...next.symbols);
    if (next.issue) {
      return { status: next.issue, bytes: bytes.slice(0, length.value), symbols, format: 'old' };
    }
    bytes.push(next.value);
  }
  const payload = bytes.slice(0, length.value);
  const expected = crc16([length.value, ...payload]);
  const actual = bytes.at(-2) * 256 + bytes.at(-1);
  return {
    status: expected === actual ? 'valid' : 'bad-crc',
    bytes: payload,
    symbols,
    crc: { expected, actual },
    format: 'old'
  };
}
