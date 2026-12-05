import { LEADER, MAX_PAYLOAD } from './profile.js';
import { crc16 } from './crc.js';

// 可选“短短信”格式（抗老式检波器长同音报警）。
//
// 音频参数与旧格式完全一致：8 kHz 单声道 PCM16、每符号 80 样点、
// bit0 = 1200 Hz、bit1 = 2200 Hz。
//
// 帧布局（符号序列）：
//   LEADER（原 16 符号固定前导）
//   || 受限编码区 REGION，从“新格式识别位”开始，到最后一个校验符号结束：
//       把联合数据 D = [长度字节 L, 正文 L 字节, CRC-16 高字节, CRC-16 低字节]
//       按每个原始字节映射为 11 个符号的可逆受限码字（8 -> 11）。
//       第一个码字的首符号固定为识别位 ID=1。
//
// 为何能在“前导之后第一符号”就与旧格式区分：
//   旧格式前导后的第一符号是长度字节最高位；允许长度 1–120（<128），该位恒为 0。
//   新格式识别位固定为 1，因此接收端读到前导后第一个实际符号即可分流。
//
// 连音限制（任一频率连续不超过 3 个符号，前导尾部计入）：
//   * 前导末两位固定为 1,1（LEADER[14..15]），识别位 ID=1 与其连成恰好三个 1；
//   * 长度字节 L∈1..120 的码字被分配为前缀 “10” 的码字，即第二符号立即换频为 0，
//     所以前导交界的同频连音恰好为 3，是允许的最大值；
//   * 码本只收录“块内游程 ≤3、首游程 ≤2、尾游程 ≤1”的码字：
//     任意两个码字相邻时，边界合并游程 ≤ 1 + 2 = 3（已对全部 460² 种有序拼接
//     做过穷举核验，0 个违规），因此任意正文/校验字节序列都不会产生 >3 的连音。
//   接收端仍对从录音实际判决出的完整符号串（含前导）再做一次游程闸门，
//   任何破坏限制的录音在处理长度/正文/校验之前就被拒绝。
//
// 长度预算：新格式整帧 N(L)=16+11(L+3)，旧格式整帧 O(L)=16+8(L+3)。
// 对全部 L=1..120 均有 N(L) ≤ floor(1.4·O(L))；即使把 1.4 倍只作用于
// 前导后的编码区（11(L+3) ≤ floor(1.4·8(L+3))）也同样成立。

export const SHORT_FORMAT = 'short';
export const OLD_FORMAT = 'old';
export const SHORT_ID_BIT = 1;
export const SHORT_BLOCK = 11;
export const SHORT_MAX_RUN = 3;

// 计算位串中最长的连续相同位游程；同时返回该游程区间（供诊断/验收）。
export function maxConsecutiveRun(bits) {
  if (!Array.isArray(bits) || bits.length === 0) return { max: 0, start: -1, end: -1 };
  let max = 1;
  let runStart = 0;
  let bestStart = 0;
  for (let i = 1; i <= bits.length; i++) {
    if (i < bits.length && bits[i] === bits[i - 1]) continue;
    const length = i - runStart;
    if (length > max) { max = length; bestStart = runStart; }
    runStart = i;
  }
  return { max, start: bestStart, end: bestStart + max - 1 };
}

function runHeads(bits) {
  let head = 1;
  while (head < bits.length && bits[head] === bits[0]) head++;
  let tail = 1;
  while (tail < bits.length && bits[bits.length - 1 - tail] === bits[bits.length - 1]) tail++;
  return { head, tail };
}

function bitsOf(value, width) {
  return Array.from({ length: width }, (_, index) => (value >> (width - 1 - index)) & 1);
}

export function bitsToCode(bits) {
  return bits.reduce((code, bit) => (code << 1) | bit, 0);
}

// 构造 8 -> 11 可逆受限码本（256 个字节各对应一个唯一码字）。
function buildCodebook() {
  const words = [];
  for (let code = 0; code < 1 << SHORT_BLOCK; code++) {
    const bits = bitsOf(code, SHORT_BLOCK);
    const run = maxConsecutiveRun(bits);
    const edges = runHeads(bits);
    if (run.max <= SHORT_MAX_RUN && edges.head <= 2 && edges.tail <= 1) {
      words.push({ code, bits });
    }
  }
  words.sort((a, b) => a.code - b.code);

  // 长度字节 L=1..120 是编码区第一个字节：其码字必须以识别位 1 开头、
  // 第二位为 0（前缀 “10”），使前导尾部 11 + 识别位 1 的三连后立即断音。
  const idPool = words.filter(word => word.bits[0] === SHORT_ID_BIT && word.bits[1] === 1 - SHORT_ID_BIT);
  if (idPool.length < MAX_PAYLOAD || words.length < 256) throw Error('短格式受限码本容量不足');

  const encode = new Array(256);
  const used = new Set();
  for (let length = 1; length <= MAX_PAYLOAD; length++) {
    const word = idPool[length - 1];
    encode[length] = word.code;
    used.add(word.code);
  }
  const rest = words.filter(word => !used.has(word.code));
  const remainingValues = [0, ...Array.from({ length: 255 - MAX_PAYLOAD }, (_, index) => MAX_PAYLOAD + 1 + index)];
  // remainingValues = [0, 121..255]，共 136 个字节值
  if (rest.length < remainingValues.length) throw Error('短格式码本分配失败');
  remainingValues.forEach((value, index) => { encode[value] = rest[index].code; });

  const decode = new Uint16Array(1 << SHORT_BLOCK).fill(0xffff);
  encode.forEach((code, value) => {
    if (decode[code] !== 0xffff) throw Error('短格式码本出现重复码字');
    decode[code] = value;
  });
  return { encode, decode };
}

const CODEBOOK = buildCodebook();

export function encodeByteCodeword(byte) {
  if (!Number.isInteger(byte) || byte < 0 || byte > 255) throw Error('编码字节超出 0–255');
  return CODEBOOK.encode[byte];
}

export function decodeCodeword(code) {
  if (!Number.isInteger(code) || code < 0 || code >= 1 << SHORT_BLOCK) return null;
  const value = CODEBOOK.decode[code];
  return value === 0xffff ? null : value;
}

export function codewordBits(code) {
  return bitsOf(code, SHORT_BLOCK);
}

// 原校验仍按恢复的原始数据计算：CRC-16/CCITT-FALSE over [长度字节, ...正文]。
export function shortChecksumData(payload) {
  return [payload.length, ...payload];
}

// 把“长度 + 正文 + 校验”联合编码为受限编码区符号串：
// 首符号即新格式识别位（含在长度码字的首位），末符号属于最后一个校验字节码字。
export function encodeShortRegion(payload) {
  if (!Array.isArray(payload) && !(payload instanceof Uint8Array)) throw Error('正文必须是字节序列');
  if (payload.length < 1 || payload.length > MAX_PAYLOAD) throw Error(`正文需要 1–${MAX_PAYLOAD} 个字节`);
  const crc = crc16(shortChecksumData(payload));
  const data = [payload.length, ...payload, crc >>> 8, crc & 255];
  const region = [];
  for (const byte of data) region.push(...codewordBits(encodeByteCodeword(byte)));
  if (region[0] !== SHORT_ID_BIT) throw Error('短格式识别位编码错误');
  return region;
}

// 新格式整帧符号（含原前导），用于成帧与 1.4 倍预算裁决。
export function shortFrameBits(payload) {
  const bits = [...LEADER, ...encodeShortRegion(payload)];
  assertShortSizeBound(payload.length, bits.length);
  return bits;
}

// 旧格式整帧符号数（与 modem/frame.js 的 frameBits 布局一致）。
export function oldFrameSymbolCount(length) {
  return LEADER.length + 8 * (length + 3);
}

// 新格式整帧符号数：16 前导 + 11*(长度字节+正文+2 校验字节)，识别位含在首码字内。
export function shortFrameSymbolCount(length) {
  return LEADER.length + SHORT_BLOCK * (length + 3);
}

// 题目规定的 1.4 倍上限（向下取整），按相同正文长度的旧帧符号数计算。
export function shortSizeLimit(length) {
  return Math.floor(1.4 * oldFrameSymbolCount(length));
}

export function assertShortSizeBound(length, actualSymbols = shortFrameSymbolCount(length)) {
  const limit = shortSizeLimit(length);
  if (actualSymbols > limit) {
    throw Error(`短格式整帧 ${actualSymbols} 符号超过同正文旧帧 ${oldFrameSymbolCount(length)} 符号的 1.4 倍上限（向下取整 ${limit}）`);
  }
  return { symbols: actualSymbols, oldSymbols: oldFrameSymbolCount(length), limit };
}

function chunkBits(bits, width) {
  const chunks = [];
  for (let offset = 0; offset < bits.length; offset += width) {
    chunks.push(bits.slice(offset, offset + width));
  }
  return chunks;
}

// 纯符号串级合法性检查与解码（不接触音频）。
// 顺序：整体连音（含前导）-> 识别位 -> 块对齐 -> 码字合法性 -> 长度/分组结构。
// CRC 不在此裁决：调用方必须在合法性通过后，按恢复出的原始数据重算原校验。
export function inspectShortFrame(fullBits) {
  if (!Array.isArray(fullBits) || fullBits.length < LEADER.length + SHORT_BLOCK) {
    return { legal: false, stage: 'too-short' };
  }
  const run = maxConsecutiveRun(fullBits);
  if (run.max > SHORT_MAX_RUN) return { legal: false, stage: 'run-limit', run };

  const region = fullBits.slice(LEADER.length);
  if (region[0] !== SHORT_ID_BIT) return { legal: false, stage: 'id' };
  if (region.length % SHORT_BLOCK !== 0) return { legal: false, stage: 'block-alignment' };

  const groups = chunkBits(region, SHORT_BLOCK);
  const bytes = [];
  for (let index = 0; index < groups.length; index++) {
    const byte = decodeCodeword(bitsToCode(groups[index]));
    if (byte === null) return { legal: false, stage: 'codeword', group: index };
    bytes.push(byte);
  }

  const length = bytes[0];
  if (length < 1 || length > MAX_PAYLOAD) return { legal: false, stage: 'length-field', length };
  if (groups.length !== length + 3) {
    return { legal: false, stage: 'group-count', expected: length + 3, actual: groups.length };
  }

  const payload = Uint8Array.from(bytes.slice(1, 1 + length));
  const crcActual = (bytes[length + 1] << 8) | bytes[length + 2];
  const crcExpected = crc16([length, ...payload]);
  return {
    legal: true,
    length,
    payload,
    crc: { expected: crcExpected, actual: crcActual },
    crcOk: crcExpected === crcActual,
    run
  };
}
