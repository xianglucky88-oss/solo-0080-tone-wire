import { energies, basis } from './quadrature.js';
import { LEADER, MAX_PAYLOAD, SYMBOL } from './profile.js';
import { crc16 } from './crc.js';
import { readByte } from './bits.js';
import { displayPayload } from './payload.js';

// 双路软符号：本路两个音的能量比较直接定比特（四音严格正交，他路混音不参与），
// 可靠度仅用于诊断；若本路两个音都低于能量地板（该符号窗被同格他路占满或整窗静音），
// 无载波可判时回退为比特 0，避免浮点噪声随机翻位。
const ENERGY_FLOOR = 1e-8;
function softSymbol(samples, start, lookupBasis) {
  if (start < 0 || start + SYMBOL > samples.length) return null;
  const [zero, one] = energies(samples, start, lookupBasis);
  const confidence = Math.abs(one - zero) / Math.max(zero + one, 1e-10);
  const level = Math.max(zero, one);
  const silent = level < ENERGY_FLOOR;
  return {
    bit: silent ? 0 : Number(one > zero),
    confidence, level,
    reliable: !silent && level >= 0.0004 && confidence >= 0.46
  };
}

function softByte(samples, start, lookupBasis) {
  const symbols = Array.from({ length: 8 }, (_, index) => softSymbol(samples, start + index * SYMBOL, lookupBasis));
  if (symbols.some(value => value == null)) return { issue: 'truncated', symbols };
  return { value: readByte(symbols.map(symbol => symbol.bit)), symbols };
}

export function readSoftFrame(samples, syncStart, tones) {
  const lookupBasis = basis(tones);
  const dataStart = syncStart + LEADER.length * SYMBOL;
  const symbols = [];
  const length = softByte(samples, dataStart, lookupBasis);
  symbols.push(...length.symbols);
  if (length.issue) return { status: length.issue, bytes: [], symbols, end: null };
  if (!length.value || length.value > MAX_PAYLOAD) {
    return { status: 'invalid-length', bytes: [], symbols, end: null };
  }
  const frameBytes = length.value + 2;
  const bytes = [];
  for (let index = 1; index <= frameBytes; index++) {
    const next = softByte(samples, dataStart + index * 8 * SYMBOL, lookupBasis);
    symbols.push(...next.symbols);
    if (next.issue) return { status: next.issue, bytes: bytes.slice(0, length.value), symbols, end: null };
    bytes.push(next.value);
  }
  const end = dataStart + (frameBytes + 1) * 8 * SYMBOL;
  const payload = bytes.slice(0, length.value);
  const expected = crc16([length.value, ...payload]);
  const actual = bytes.at(-2) * 256 + bytes.at(-1);
  const crc = { expected, actual };
  if (expected !== actual) return { status: 'bad-crc', bytes: payload, symbols, end, crc };
  const displayed = displayPayload(payload);
  if (!displayed.text) return { status: 'bad-utf8', bytes: payload, symbols, end, crc };
  return { status: 'valid', bytes: payload, symbols, end, crc, payload: displayed };
}
