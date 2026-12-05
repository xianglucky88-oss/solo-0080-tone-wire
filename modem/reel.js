import { readReelWave } from './wave-reel.js';
import { centered } from './center.js';
import { scanLeaderClusters } from './reel-scan.js';
import { receivePacket } from './packet-reader.js';
import { displayPayload } from './payload.js';
import { summarize } from './statistics.js';
import { createSampleMap } from './reel-map.js';
import { analyzeSegmentations } from './reel-segment.js';
import { LEADER, MAX_PAYLOAD, MAX_RECORDING, RATE, SYMBOL, TONES } from './profile.js';

export const REEL_KIND = 'tone-wire-reel-transcript';
export const REEL_VERSION = 1;

export function assertMultiBlockReel(reel) {
  if (reel.blockCount < 2) {
    throw Error('整卷抄录入口只接收一个 WAV 内按录制顺序写有多个完整数据块的录音；单数据块文件请使用原接收页的导入');
  }
}

function compactHex(bytes) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

function frameEndFor(status, result, start, totalSamples) {
  if ((status === 'valid' || status === 'bad-crc') && Array.isArray(result.bytes)) {
    const frameSymbols = LEADER.length + 8 * (result.bytes.length + 3);
    return { end: start + frameSymbols * SYMBOL, frameSymbols, complete: true };
  }
  const examinedSymbols = LEADER.length + (result.symbols?.length ?? 0);
  const examinedEnd = Math.min(totalSamples, start + examinedSymbols * SYMBOL);
  return { end: null, examinedEnd, frameSymbols: examinedSymbols, complete: false };
}

// 核心入口：输入已读好的整卷（拼接样点 + 原数据块元数据），输出纯数据报告。
export function buildReelReport(reel) {
  const { samples, blocks, totalSamples } = reel;
  const centeredSamples = centered(samples);
  const scan = scanLeaderClusters(centeredSamples);
  const at = start => scan.table[start] ?? null;
  const sampleMap = createSampleMap(blocks);

  const candidates = scan.clusters.map((cluster, index) => {
    const id = `C${String(index + 1).padStart(2, '0')}`;
    const result = receivePacket(at, { start: cluster.start, score: cluster.score });
    const status = result.status;
    const extent = frameEndFor(status, result, cluster.start, totalSamples);
    const rangeEnd = extent.end ?? extent.examinedEnd;
    const payloadView = result.bytes && result.bytes.length ? displayPayload(result.bytes) : null;
    return {
      id,
      status,
      start: cluster.start,
      end: extent.end,
      examinedEnd: extent.complete ? extent.end : extent.examinedEnd,
      completeFrame: extent.complete,
      frameSymbols: extent.frameSymbols,
      leaderScore: cluster.score,
      leaderRange: [cluster.firstStart, cluster.lastStart],
      leaderHitCount: cluster.hitCount,
      body: payloadView,
      bodyHex: result.bytes && result.bytes.length ? compactHex(result.bytes) : null,
      text: payloadView?.text ?? null,
      crc: result.crc ?? null,
      diagnostics: summarize(result.symbols ?? []),
      leaderLocation: sampleMap.interval(cluster.start, cluster.start + LEADER.length * SYMBOL),
      location: sampleMap.interval(cluster.start, rangeEnd)
    };
  });

  const validMessages = candidates.filter(candidate => candidate.status === 'valid');
  const segmentation = analyzeSegmentations(validMessages);

  return {
    kind: REEL_KIND,
    version: REEL_VERSION,
    spec: {
      encoding: 'PCM16',
      rate: RATE,
      channels: 1,
      bitsPerSample: 16,
      symbolSamples: SYMBOL,
      tonesHz: [...TONES],
      leader: [...LEADER],
      maxPayloadBytes: MAX_PAYLOAD,
      maxRecordingSamples: MAX_RECORDING,
      maxRecordingSeconds: MAX_RECORDING / RATE
    },
    audio: {
      totalSamples,
      durationSeconds: totalSamples / RATE,
      blockCount: blocks.length,
      blocks: blocks.map(block => ({ index: block.index, offset: block.offset, sampleCount: block.count, byteLength: block.count * 2 })),
      seams: blocks.slice(1).map(block => ({ afterBlockIndex: block.index - 1, absoluteSample: block.offset }))
    },
    scan: {
      scannedPositions: scan.scannedPositions,
      rawLeaderHits: scan.rawHitCount,
      clusterCount: scan.clusters.length,
      clusters: scan.clusters.map(cluster => ({
        start: cluster.start,
        score: cluster.score,
        hitRange: [cluster.firstStart, cluster.lastStart],
        hitCount: cluster.hitCount
      }))
    },
    candidates,
    segmentation,
    received: segmentation.received,
    counts: {
      leaderClusters: scan.clusters.length,
      decoded: candidates.length,
      validMessages: validMessages.length,
      rejected: candidates.length - validMessages.length,
      maxSegmentationCount: segmentation.maxCount,
      segmentationCount: segmentation.segmentationCount
    }
  };
}

// 整卷抄录入口：只接受含多个完整数据块的 WAV；任何块读不出来都会在 readReelWave 中整体失败。
export function transcribeReel(buffer) {
  const reel = readReelWave(buffer);
  assertMultiBlockReel(reel);
  return buildReelReport(reel);
}

// 页面使用：同时保留拼接样点与原数据块，供下载连续 WAV 与原分块 WAV。
export function loadReelTranscript(buffer) {
  const reel = readReelWave(buffer);
  assertMultiBlockReel(reel);
  return { reel, report: buildReelReport(reel) };
}
