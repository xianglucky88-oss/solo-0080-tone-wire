import { centerTracks } from './center.js';
import { observationCache } from './observations.js';
import { synchronize } from './sync.js';
import { receivePacket, packetSpan } from './packet-reader.js';
import { evidenceSpan } from './evidence.js';
import { displayPayload } from './payload.js';
import { summarize } from './statistics.js';
import { RATE } from './profile.js';
import { readWave } from './wave-read.js';

function decodeCandidate(caches, frames, candidate) {
  const packet = receivePacket(caches, candidate);
  const symbols = packet.symbols;
  const span = packetSpan(candidate, symbols.length);
  return {
    ...candidate,
    ...packet,
    diagnostics: {
      rate: RATE, channels: caches.length, start: candidate.start, offset: candidate.offset,
      span, evidence: symbols.map(symbol => ({
        bit: symbol.bit, support: symbol.support, reason: symbol.reason,
        windows: evidenceSpan(symbol),
        left: symbol.left, right: symbol.right,
        combined: symbol.combined ?? null
      })),
      ...summarize(symbols),
      crc: packet.crc ?? null
    }
  };
}

export function receive(buffer) {
  const { channels, tracks } = readWave(buffer);
  const centered = centerTracks(tracks);
  const caches = centered.map(observationCache);
  const frames = centered[0].length;
  const candidates = synchronize(caches, frames);
  if (!candidates.length) {
    return { status: 'no-leader', channels, samples: centered[0], tracks: centered,
      payload: null,
      diagnostics: { rate: RATE, channels, start: null, offset: null, examined: 0,
        reliable: 0, singleSupport: 0, jointSupport: 0, conflicts: 0, missing: 0,
        silence: 0, noCarrier: 0, weak: 0, dualWeak: 0, meanConfidence: null,
        span: null, evidence: [], crc: null, candidates: [] } };
  }
  const decoded = candidates.map(candidate => decodeCandidate(caches, frames, candidate));
  const valid = decoded.filter(candidate => candidate.status === 'valid');
  // 没有完整通过候选时，优先暴露最早失败的候选，避免错位网格把缺陷符号稀释掉。
  const rankFailure = candidate => {
    const order = { conflict: 0, 'no-carrier': 1, uncertain: 2, truncated: 3, 'invalid-length': 4, 'bad-crc': 5 };
    return (order[candidate.status] ?? 9) * 1e9 - candidate.diagnostics.examined * 1e4 + candidate.start;
  };
  decoded.sort((a, b) => (a.status === 'valid' ? 1 : 0) - (b.status === 'valid' ? 1 : 0) || rankFailure(a) - rankFailure(b));
  const groups = new Map();
  for (const candidate of valid) {
    const key = candidate.bytes.join(',');
    if (!groups.has(key)) groups.set(key, candidate);
  }
  const distinct = [...groups.values()];
  let primary;
  let status;
  if (distinct.length > 1) {
    primary = distinct[0];
    status = 'ambiguous';
  } else if (distinct.length === 1) {
    primary = distinct[0];
    status = 'valid';
  } else {
    primary = decoded[0];
    status = primary.status;
  }
  const payload = status === 'valid' ? displayPayload(primary.bytes)
    : status === 'ambiguous' ? distinct.map(candidate => displayPayload(candidate.bytes)) : null;
  return {
    status,
    channels,
    samples: centered[0],
    tracks: centered,
    symbols: primary.symbols,
    payload,
    interpretations: status === 'ambiguous'
      ? distinct.map(candidate => ({ payload: displayPayload(candidate.bytes),
        start: candidate.start, offset: candidate.offset, span: candidate.diagnostics.span }))
      : [],
    diagnostics: {
      ...primary.diagnostics,
      channels,
      candidateCount: candidates.length,
      validCount: valid.length,
      distinctCount: distinct.length,
      alternatives: decoded.map(candidate => ({
        start: candidate.start, offset: candidate.offset, status: candidate.status,
        examined: candidate.diagnostics.examined, crc: candidate.crc ?? null
      }))
    }
  };
}
