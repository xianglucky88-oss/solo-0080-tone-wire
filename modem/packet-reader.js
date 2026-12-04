import { receiveByte } from './byte-reader.js';
import { LEADER, GUARD, MAX_PAYLOAD, SYMBOL } from './profile.js';
import { crc16 } from './crc.js';
import { recoverBody } from './redundancy.js';

// 旧格式：前导之后直接是长度、正文与 CRC，没有起始标识、反码长度或保护符号。
function receiveLegacyPacket(at, sync) {
  const start = sync.start + LEADER.length * SYMBOL;
  const bytes = [], symbols = [], windows = [];
  const length = receiveByte(at, start);
  symbols.push(...length.symbols); windows.push(...length.windows);
  if (length.issue) return { status: length.issue, bytes, symbols, windows, format: 'legacy' };
  if (!length.value || length.value > MAX_PAYLOAD) return { status: 'invalid-length', bytes, symbols, windows, format: 'legacy' };
  for (let index = 1; index <= length.value + 2; index++) {
    const next = receiveByte(at, start + index * 8 * SYMBOL);
    symbols.push(...next.symbols); windows.push(...next.windows);
    if (next.issue) return { status: next.issue, bytes: bytes.slice(0, length.value), symbols, windows, format: 'legacy' };
    bytes.push(next.value);
  }
  const payload = bytes.slice(0, length.value);
  const expected = crc16([length.value, ...payload]);
  const actual = bytes.at(-2) * 256 + bytes.at(-1);
  const crc = { expected, actual };
  return { status: expected === actual ? 'valid' : 'bad-crc', bytes: payload, symbols, windows, crc, format: 'legacy' };
}

// 新格式头部：16 位起始标识 + 长度字节 + 长度逐位反码。
// 起始标识首位为 1；旧格式该位置是长度字节最高位，而长度 1–120 的最高位必为 0，
// 因此旧短信在任何损坏之外都不可能产生该标识。标识一旦成立就不再退回旧格式。
function receiveHeader(at, sync) {
  const start = sync.start + LEADER.length * SYMBOL;
  const guard = Array.from({ length: GUARD.length }, (_, index) => at(start + index * SYMBOL));
  const windows = Array.from({ length: GUARD.length }, (_, index) => start + index * SYMBOL);
  const symbols = [...guard];
  if (guard.some(value => !value)) return { status: 'truncated', stage: 'header', format: null, symbols, windows };
  // 旧格式该位置是长度字节最高位，长度 1–120 的最高位必为 0。
  if (guard[0].reliable && guard[0].bit === 0) return { status: 'legacy', format: null, symbols, windows };
  // 首位无法辨认时，标识无法确证（旧短信在此处必为 0），按旧格式路径核对。
  if (!guard[0].reliable) return { status: 'legacy', format: null, symbols, windows };
  // 首位可靠为 1 已排除旧格式；其余标识位若可靠却不相符，说明头部已被破坏。
  const mismatched = guard.some((value, index) => value.reliable && value.bit !== GUARD[index]);
  if (mismatched) {
    return { status: 'bad-header', stage: 'header', reason: 'start-marker', format: 'guarded', symbols, windows };
  }
  const length = receiveByte(at, start + GUARD.length * SYMBOL);
  symbols.push(...length.symbols); windows.push(...length.windows);
  const inverse = receiveByte(at, start + (GUARD.length + 8) * SYMBOL);
  symbols.push(...inverse.symbols); windows.push(...inverse.windows);
  if (length.issue === 'truncated' || inverse.issue === 'truncated') {
    return { status: 'truncated', stage: 'header', format: 'guarded', symbols, windows };
  }
  const complement = inverse.issue ? null : inverse.value ^ 0xff;
  const valid = !length.issue && length.value >= 1 && length.value <= MAX_PAYLOAD && complement === length.value;
  if (!valid) {
    // 标识成立后长度区不自洽：头部不成立，绝不退回旧格式。
    return { status: 'bad-header', stage: 'header', reason: 'length-complement', format: 'guarded',
      length: null, complement: { read: inverse.value ?? null, expected: length.value == null ? null : length.value ^ 0xff },
      symbols, windows };
  }
  return { status: 'new', length: length.value, start, format: 'guarded', symbols, windows };
}

export function receivePacket(at, sync) {
  const header = receiveHeader(at, sync);
  if (header.status === 'legacy') return receiveLegacyPacket(at, sync);
  if (header.status !== 'new') return header;
  const { start, length } = header;
  const bodyStart = start + (GUARD.length + 16) * SYMBOL;
  const bodyCount = (length + 3) * 8;

  const body = Array.from({ length: bodyCount }, (_, index) => {
    const window = bodyStart + index * SYMBOL;
    return { window, sample: at(window) };
  });
  const parity = Array.from({ length: 16 }, (_, index) => {
    const window = bodyStart + (bodyCount + index) * SYMBOL;
    return { window, sample: at(window) };
  });
  const symbols = [...header.symbols, ...body.map(entry => entry.sample), ...parity.map(entry => entry.sample)];
  const windows = [...header.windows, ...body.map(entry => entry.window), ...parity.map(entry => entry.window)];
  const base = { format: 'guarded', headerStart: start, length, symbols, windows };

  if (body.some(entry => !entry.sample) || parity.some(entry => !entry.sample)) {
    return { ...base, status: 'truncated', stage: 'body' };
  }

  const recovery = recoverBody(body.map(entry => entry.sample), parity.map(entry => entry.sample));
  const details = {
    recovered: recovery.recovered.map(index => ({ symbol: index, window: body[index].window })),
    conflicts: recovery.conflicts.map(entry => ({ lane: entry.lane, indices: entry.indices, windows: entry.indices.map(index => body[index].window) })),
    ambiguous: recovery.ambiguous.map(entry => ({ lane: entry.lane, indices: entry.indices, windows: entry.indices.map(index => body[index].window) })),
    erased: body.flatMap((entry, index) => (entry.sample.reliable ? [] : [{ symbol: index, window: body[index].window }])),
    parityErased: parity.flatMap((entry, index) => (entry.sample.reliable ? [] : [{ lane: index, window: entry.window }] ))
  };
  if (recovery.status === 'conflict') return { ...base, status: 'redundancy-conflict', redundancy: details };
  if (recovery.status === 'ambiguous') return { ...base, status: 'redundancy-ambiguous', redundancy: details };

  // 到这里正文与校验的每一位都由可靠位或冗余唯一解释。原校验与 UTF-8 只作最终核对，
  // 不在多个候选之间挑选正文。
  const bytes = [];
  for (let index = 0; index < bodyCount / 8; index++) {
    bytes.push(recovery.bits.slice(index * 8, index * 8 + 8).reduce((value, bit) => value * 2 + bit, 0));
  }
  const payload = bytes.slice(1, 1 + length);
  const expected = crc16([length, ...payload]);
  const actual = bytes.at(-2) * 256 + bytes.at(-1);
  const crc = { expected, actual };
  if (expected !== actual) return { ...base, status: 'bad-crc', bytes: payload, crc, redundancy: details };
  const text = utf8Text(payload);
  if (text === null) return { ...base, status: 'bad-utf8', bytes: payload, crc, redundancy: details };
  return { ...base, status: 'valid', bytes: payload, text, crc, redundancy: details };
}

function utf8Text(bytes) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bytes)); }
  catch { return null; }
}
