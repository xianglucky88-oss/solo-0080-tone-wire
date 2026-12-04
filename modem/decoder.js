import { RATE } from './profile.js';
import { centered } from './center.js';
import { locateLeaders } from './leader-search.js';
import { searchFrame } from './frame-search.js';
import { findQuietSegments, quietSlotIndexes, overlapLength } from './quiet.js';
import { displayPayload } from './payload.js';
import { scheduleStats } from './speed.js';
import { groupAdmissible } from './verdict.js';

function compactInterval(symbol, lowSet = null) {
  const ok = Boolean(symbol.reliable) && !(lowSet && lowSet.has(symbol.index));
  return { i: symbol.index, a: symbol.start, b: symbol.end, n: symbol.length, bit: symbol.bit, c: Number(symbol.confidence.toFixed(4)), ok };
}

function summarizeRecs(recs, lowSet = null) {
  const reliable = recs.filter(symbol => symbol.reliable && !(lowSet && lowSet.has(symbol.index))).length;
  const confidenceSum = recs.reduce((sum, symbol) => sum + (lowSet && lowSet.has(symbol.index) ? 0 : symbol.confidence), 0);
  return {
    examined: recs.length,
    reliable,
    meanConfidence: recs.length ? confidenceSum / recs.length : null
  };
}

// 低信号符号按字节粒度截断前缀：包含该符号所在的整个字节（与旧接收器一致）。
function bytePrefixEnd(firstBadIndex) {
  const tailOffset = firstBadIndex - 16;
  return 16 + Math.ceil((tailOffset + 1) / 8) * 8 - 1;
}

// 用实测低信号段给出不可判定窗的实际样点区间；没有静段时退回轨迹区间。
function lowSignalInterval(intervals, globalIndex, quietSegments) {
  const slot = intervals[globalIndex]; // 数组下标即全局符号序号（前导 16 + 尾段顺序排列）
  if (!slot) return null;
  let best = null;
  for (const segment of quietSegments) {
    const overlap = overlapLength(slot.start, slot.end, segment);
    if (overlap > 0 && (!best || overlap > best.overlap)) best = { segment, overlap };
  }
  if (!best) return { start: slot.start, end: slot.end, length: slot.end - slot.start };
  return { start: best.segment.start, end: best.segment.end, length: best.segment.end - best.segment.start, measured: true };
}

function bodyKey(bytes) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join(' ');
}

function candidateView(candidate, leader, quietSlots) {
  const intervals = leader.symbols.concat(candidate.recs);
  const stats = scheduleStats(intervals.map(symbol => symbol.length));
  const quietGlobal = [...quietSlots].filter(index => index >= 16).map(index => intervals[index].index);
  return {
    ...displayPayload(candidate.payloadBytes),
    score: Number(candidate.score.toFixed(3)),
    start: leader.start,
    crc: candidate.crc,
    speed: stats,
    quietSlots: quietGlobal,
    intervals: intervals.map(symbol => compactInterval(symbol))
  };
}

// 单个前导假设下的完整裁决。
function interpretLeader(samples, leader) {
  const quietSegments = findQuietSegments(samples);
  const search = searchFrame(samples, leader);

  const annotated = search.completed.map(candidate => {
    const intervals = leader.symbols.concat(candidate.recs);
    const quietSlots = quietSlotIndexes(intervals, quietSegments);
    const unreliableIndexes = candidate.recs.filter(record => !record.reliable).map(record => record.index);
    const quietPacketIndexes = [...quietSlots].filter(index => index >= 16).map(index => intervals[index].index);
    const lowSignalIndexes = [...new Set([...unreliableIndexes, ...quietPacketIndexes])].sort((a, b) => a - b);
    return {
      candidate, intervals, quietSlots, lowSignalIndexes,
      bodyKey: bodyKey(candidate.payloadBytes),
      admissible: candidate.crcOk && lowSignalIndexes.length === 0
    };
  });

  const groups = groupAdmissible(annotated);
  const distinctBodies = groups.size;

  const baseDiagnostics = {
    rate: RATE,
    start: leader.start,
    score: Number(leader.meanConfidence.toFixed(4)),
    leaderEvidence: Number(leader.score.toFixed(4)),
    leaderReliable: leader.reliableCount,
    quietSegments: quietSegments.map(segment => ({ start: segment.start, end: segment.end, length: segment.end - segment.start })),
    completedInterpretations: search.completed.length,
    crcValidInterpretations: annotated.filter(item => item.candidate.crcOk).length,
    distinctBodies
  };

  // 规则一：多个满足速度约束且通过校验的完整解释正文不同 -> 先报歧义。
  if (distinctBodies >= 2) {
    const candidates = [...groups.values()]
      .map(group => candidateView(group[0].candidate, leader, group[0].quietSlots))
      .sort((a, b) => b.score - a.score);
    return {
      status: 'ambiguous',
      payload: null,
      candidates,
      symbols: [],
      diagnostics: { ...baseDiagnostics, ambiguity: candidates.map(candidate => ({ text: candidate.text, hex: candidate.hex, score: candidate.score, start: candidate.start })) }
    };
  }

  // 规则二：多种解释得到同一正文 -> 采用信号证据最强的一条，并给出实际区间。
  if (distinctBodies === 1) {
    const group = [...groups.values()][0];
    const chosen = group[0];
    const candidate = chosen.candidate;
    const intervals = chosen.intervals;
    const stats = scheduleStats(intervals.map(symbol => symbol.length));
    return {
      status: 'valid',
      payload: displayPayload(candidate.payloadBytes),
      candidates: [],
      symbols: candidate.recs,
      diagnostics: {
        ...baseDiagnostics,
        ...summarizeRecs(candidate.recs),
        crc: candidate.crc,
        speed: stats,
        schedule: intervals.map(symbol => symbol.length),
        intervals: intervals.map(symbol => compactInterval(symbol)),
        sameBodyInterpretations: group.length
      }
    };
  }

  // 没有可交付的 CRC 干净解释：不确定优先于坏校验（静音/低信号不得猜成字节）。
  const best = search.bestComplete ? annotated.find(item => item.candidate === search.bestComplete) : null;
  if (best) {
    const candidate = best.candidate;
    if (best.lowSignalIndexes.length > 0) {
      const firstBad = best.lowSignalIndexes[0];
      const lowSet = new Set(best.lowSignalIndexes);
      const byteEndGlobal = bytePrefixEnd(firstBad);
      const prefixRecs = candidate.recs.filter(record => record.index <= byteEndGlobal);
      const intervals = leader.symbols.concat(prefixRecs);
      return {
        status: 'uncertain',
        payload: null,
        candidates: [],
        symbols: prefixRecs,
        diagnostics: {
          ...baseDiagnostics,
          ...summarizeRecs(prefixRecs, lowSet),
          crc: candidate.crc,
          lowSignalSlots: best.lowSignalIndexes,
          failure: {
            index: firstBad,
            reason: 'low-signal',
            interval: lowSignalInterval(best.intervals, firstBad, quietSegments)
          },
          speed: scheduleStats(intervals.map(symbol => symbol.length)),
          intervals: intervals.map(symbol => compactInterval(symbol, lowSet))
        }
      };
    }
    return {
      status: 'bad-crc',
      payload: null,
      candidates: [],
      symbols: candidate.recs,
      diagnostics: {
        ...baseDiagnostics,
        ...summarizeRecs(candidate.recs),
        crc: candidate.crc,
        speed: scheduleStats(leader.symbols.concat(candidate.recs).map(symbol => symbol.length)),
        intervals: leader.symbols.concat(candidate.recs).map(symbol => compactInterval(symbol))
      }
    };
  }

  if (search.badLength) {
    const bad = search.badLength;
    return {
      status: 'invalid-length',
      payload: null,
      candidates: [],
      symbols: bad.recs,
      diagnostics: {
        ...baseDiagnostics,
        ...summarizeRecs(bad.recs),
        lengthValue: bad.lengthValue,
        intervals: leader.symbols.concat(bad.recs).map(symbol => compactInterval(symbol))
      }
    };
  }

  // 录音在帧完成前结束：全部已检查符号可判定 -> 缺尾；
  // 若此前已出现不能判定的符号 -> 不确定（即便截断处看起来像完整中文）。
  if (search.bestEof) {
    const terminal = search.bestEof;
    const prefixRecs = terminal.path.recs;
    const fullIntervals = leader.symbols.concat(prefixRecs);
    const quietSlots = quietSlotIndexes(fullIntervals, quietSegments);
    const unreliableIndexes = prefixRecs.filter(record => !record.reliable).map(record => record.index);
    const quietPacketIndexes = [...quietSlots].filter(index => index >= 16).map(index => fullIntervals[index].index);
    const lowSignalIndexes = [...new Set([...unreliableIndexes, ...quietPacketIndexes])].sort((a, b) => a - b);
    if (lowSignalIndexes.length > 0) {
      const firstBad = lowSignalIndexes[0];
      const lowSet = new Set(lowSignalIndexes);
      const byteEndGlobal = bytePrefixEnd(firstBad);
      const clippedRecs = prefixRecs.filter(record => record.index <= byteEndGlobal);
      const intervals = leader.symbols.concat(clippedRecs);
      return {
        status: 'uncertain',
        payload: null,
        candidates: [],
        symbols: clippedRecs,
        diagnostics: {
          ...baseDiagnostics,
          ...summarizeRecs(clippedRecs, lowSet),
          lowSignalSlots: lowSignalIndexes,
          failure: {
            index: firstBad,
            reason: 'low-signal-before-tail',
            interval: lowSignalInterval(fullIntervals, firstBad, quietSegments)
          },
          tail: terminal.tail,
          speed: scheduleStats(intervals.map(symbol => symbol.length)),
          intervals: intervals.map(symbol => compactInterval(symbol, lowSet))
        }
      };
    }
    const intervals = fullIntervals;
    return {
      status: 'truncated',
      payload: null,
      candidates: [],
      symbols: prefixRecs,
      diagnostics: {
        ...baseDiagnostics,
        ...summarizeRecs(prefixRecs),
        tail: terminal.tail,
        speed: scheduleStats(intervals.map(symbol => symbol.length)),
        intervals: intervals.map(symbol => compactInterval(symbol))
      }
    };
  }

  return {
    status: 'no-leader',
    payload: null,
    candidates: [],
    symbols: [],
    diagnostics: { ...baseDiagnostics, examined: 0, reliable: 0, meanConfidence: null }
  };
}

const FALLBACK_RANK = { uncertain: 4, truncated: 3, 'invalid-length': 2, 'bad-crc': 1, 'no-leader': 0 };

export function decodeSamples(rawSamples, options = {}) {
  const samples = centered(rawSamples);
  const leaders = locateLeaders(samples, options);
  if (leaders.length === 0) {
    return {
      status: 'no-leader',
      samples: rawSamples,
      candidates: [],
      symbols: [],
      payload: null,
      diagnostics: { rate: RATE, start: null, examined: 0, reliable: 0, meanConfidence: null }
    };
  }
  let fallback = null;
  for (const leader of leaders) {
    const outcome = interpretLeader(samples, leader);
    if (outcome.status === 'valid' || outcome.status === 'ambiguous') {
      return { ...outcome, samples: rawSamples };
    }
    if (!fallback || FALLBACK_RANK[outcome.status] > FALLBACK_RANK[fallback.status]) {
      fallback = outcome;
    }
  }
  return { ...fallback, samples: rawSamples };
}
