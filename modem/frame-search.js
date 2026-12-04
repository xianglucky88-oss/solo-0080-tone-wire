import { readByte } from './bits.js';
import { crc16 } from './crc.js';
import { MAX_PAYLOAD } from './profile.js';
import { nextLengths } from './speed.js';
import { symbolEvidence, evidenceQuality } from './evidence.js';

export const BEAM_WIDTH = 128;
// 尾段 = 长度字节 8 + 正文 8*L + CRC 16，L 最大 120。
export const MAX_TAIL_SYMBOLS = 8 + 8 * MAX_PAYLOAD + 16;

function makeRecord(globalIndex, evidence) {
  return {
    index: globalIndex,
    start: evidence.start,
    end: evidence.end,
    length: evidence.length,
    bit: evidence.bit,
    confidence: evidence.confidence,
    level: evidence.level,
    fit: evidence.fit,
    reliable: evidence.reliable
  };
}

function finalizeComplete(path) {
  const bits = path.bits;
  const length = readByte(bits.slice(0, 8));
  const byteCount = length + 2;
  const bytes = [];
  for (let index = 0; index < byteCount; index++) {
    bytes.push(readByte(bits.slice(8 + index * 8, 16 + index * 8)));
  }
  const payloadBytes = bytes.slice(0, length);
  const expected = crc16([length, ...payloadBytes]);
  const actual = bytes[length] * 256 + bytes[length + 1];
  return {
    kind: 'complete',
    length,
    bytes,
    payloadBytes,
    crc: { expected, actual },
    crcOk: expected === actual,
    score: path.score,
    recs: path.recs,
    bits
  };
}

// 从已定位的前导假设出发，对长度字节/正文/CRC 做带速度约束的束搜索，
// 保留所有 CRC 完整解释供歧义裁决，并保留最优前缀用于截断/不确定诊断。
export function searchFrame(samples, leader, options = {}) {
  const beamWidth = options.beamWidth ?? BEAM_WIDTH;
  let beam = [{
    position: leader.end,
    previous: leader.schedule[leader.schedule.length - 1],
    bits: [],
    recs: [],
    score: 0
  }];
  const completed = [];
  const eof = [];
  let badLength = null;

  for (let tailIndex = 0; tailIndex < MAX_TAIL_SYMBOLS && beam.length > 0; tailIndex++) {
    const globalIndex = 16 + tailIndex;
    const children = [];
    for (const path of beam) {
      for (const length of nextLengths(path.previous)) {
        const start = path.position;
        if (start >= samples.length) {
          eof.push({ kind: 'eof', path, tail: { index: globalIndex, start, available: 0, plannedLength: length, missing: true } });
          continue;
        }
        if (start + length > samples.length) {
          eof.push({
            kind: 'eof',
            path,
            tail: { index: globalIndex, start, available: samples.length - start, plannedLength: length, partial: true }
          });
          continue;
        }
        const evidence = symbolEvidence(samples, start, length);
        if (!evidence) {
          eof.push({ kind: 'eof', path, tail: { index: globalIndex, start, available: samples.length - start, plannedLength: length, partial: true } });
          continue;
        }
        const record = makeRecord(globalIndex, evidence);
        const child = {
          position: start + length,
          previous: length,
          bits: path.bits.concat(evidence.bit),
          recs: path.recs.concat(record),
          score: path.score + evidenceQuality(evidence),
          lengthValue: path.lengthValue,
          tailNeeded: path.tailNeeded
        };
        if (child.bits.length === 8) {
          const lengthValue = readByte(child.bits);
          child.lengthValue = lengthValue;
          child.tailNeeded = 8 + 8 * lengthValue + 16;
          if (lengthValue < 1 || lengthValue > MAX_PAYLOAD) {
            if (!badLength || child.score > badLength.score) {
              badLength = { kind: 'bad-length', lengthValue, recs: child.recs, score: child.score, bits: child.bits };
            }
            continue;
          }
        }
        if (child.tailNeeded != null && child.bits.length === child.tailNeeded) {
          completed.push(finalizeComplete(child));
          continue;
        }
        children.push(child);
      }
    }
    children.sort((a, b) => b.score - a.score);
    beam = children.slice(0, beamWidth);
  }

  const bestComplete = completed.reduce((best, candidate) => (!best || candidate.score > best.score ? candidate : best), null);
  const bestEof = eof.reduce((best, terminal) => {
    if (!best) return terminal;
    const a = terminal.path.recs.length;
    const b = best.path.recs.length;
    if (a !== b) return a > b ? terminal : best;
    return terminal.path.score > best.path.score ? terminal : best;
  }, null);

  return { completed, bestComplete, eof, bestEof, badLength, beam };
}
