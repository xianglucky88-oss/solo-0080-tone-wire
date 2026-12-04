import { centered } from './center.js';
import { decisionCache } from './decisions.js';
import { synchronize } from './sync.js';
import { receivePacket } from './packet-reader.js';
import { displayPayload } from './payload.js';
import { summarize } from './statistics.js';
import { RATE } from './profile.js';
import { readWave } from './wave-read.js';
import { scanPilot, candidateConclusion } from './pilot-scan.js';

export function receive(buffer) {
  const samples = readWave(buffer);
  const centeredSamples = centered(samples);
  const scan = scanPilot(samples, centeredSamples);

  // 确认存在双导频及相邻静音、但两支音超出共同容差：硬拒收，
  // 绝不退回去掉导频按普通码取出同一报文。
  if (scan.conflicts.length > 0) {
    const conflict = pickConflict(scan.conflicts);
    return {
      status: 'pilot-mismatch', format: 'pilot', samples, payload: null, symbols: null,
      diagnostics: { rate: RATE, start: conflict.q ?? null, examined: 0, reliable: 0, meanConfidence: null,
        pilot: pilotDiagnostics(conflict), pilotConflicts: scan.conflicts.map(pilotDiagnostics) }
    };
  }

  // 多个都能通过导频/前导/CRC 的新格式解释，且起止、正文或偏移结论不同：报告歧义。
  if (scan.valid.length >= 2) {
    const conclusions = scan.valid.map(candidateConclusion);
    const distinct = new Map();
    for (const conclusion of conclusions) {
      const key = [conclusion.leaderStart, conclusion.end, conclusion.offset, conclusion.payloadHex].join('|');
      if (!distinct.has(key)) distinct.set(key, conclusion);
    }
    if (distinct.size > 1) {
      const primary = scan.valid[0];
      const primarySymbols = primary.packet?.symbols ?? [];
      return {
        status: 'ambiguous', format: 'pilot', samples, payload: null, symbols: null,
        diagnostics: { rate: RATE, start: primary.q, score: primary.score, ...summarize(primarySymbols),
          pilot: pilotDiagnostics(primary),
          ambiguity: { interpretations: conclusions, distinctCount: distinct.size } }
      };
    }
  }

  if (scan.valid.length >= 1) {
    const site = scan.valid[0];
    const { status, symbols, bytes, crc } = site.packet;
    return {
      status, format: 'pilot', samples, symbols,
      payload: status === 'valid' ? displayPayload(bytes) : null,
      diagnostics: { rate: RATE, start: site.q, score: site.score, ...summarize(symbols), crc,
        pilot: pilotDiagnostics(site) }
    };
  }

  // 导频结构与偏移成立，但前导/长度/正文/CRC 未全部通过：按新格式的实际译码问题报告。
  if (scan.attempts.length > 0) {
    const site = pickAttempt(scan.attempts);
    const packet = site.packet;
    const status = packet?.status ?? 'no-leader';
    const symbols = packet?.symbols ?? [];
    const bytes = packet?.bytes ?? [];
    const crc = packet?.crc;
    return {
      status, format: 'pilot', samples, symbols,
      payload: status === 'valid' ? displayPayload(bytes) : null,
      diagnostics: { rate: RATE, start: site.q ?? null, score: site.score ?? null,
        ...summarize(symbols), crc, pilot: pilotDiagnostics(site) }
    };
  }

  // 没有成立的新式导频：按原格式收发（旧 WAV，或老式码前混进单音等情况）。
  const at = decisionCache(centeredSamples);
  const sync = synchronize(samples, at);
  if (!sync) return { status: 'no-leader', format: 'legacy', samples, diagnostics: { rate: RATE, start: null, examined: 0 } };
  const { status, symbols, bytes, crc } = receivePacket(at, sync);
  return { status, format: 'legacy', samples, symbols, payload: status === 'valid' ? displayPayload(bytes) : null,
    diagnostics: { rate: RATE, ...sync, ...summarize(symbols), crc } };
}

function pickConflict(conflicts) {
  return conflicts.slice().sort((a, b) => {
    const ca = a.resolution?.pairDifference ?? 0;
    const cb = b.resolution?.pairDifference ?? 0;
    return cb - ca;
  })[0];
}

function pickAttempt(attempts) {
  return attempts.slice().sort((a, b) => {
    const examinedA = a.packet?.symbols?.length ?? 0;
    const examinedB = b.packet?.symbols?.length ?? 0;
    if (examinedB !== examinedA) return examinedB - examinedA;
    return (b.score ?? -1) - (a.score ?? -1);
  })[0];
}

function pilotDiagnostics(site) {
  const measured = site.measured ?? {};
  const resolution = site.resolution ?? null;
  return {
    kind: site.kind,
    pilotStart: site.p,
    leaderStart: site.q,
    zeroOffsetHz: measured.zero ?? null,
    oneOffsetHz: measured.one ?? null,
    zeroToneHz: measured.zero == null ? null : 1200 + measured.zero,
    oneToneHz: measured.one == null ? null : 2200 + measured.one,
    pairDifferenceHz: resolution?.pairDifference ?? null,
    meanOffsetHz: resolution?.mean ?? null,
    offsetHz: site.offset ?? resolution?.offset ?? null,
    tolerance: { pairLimitHz: 4, meanLimitHz: 2, tieRule: 'half-hz chooses integer with smaller absolute value' },
    reasons: site.reasons ?? resolution?.reasons ?? []
  };
}
