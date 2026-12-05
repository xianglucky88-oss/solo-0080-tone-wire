import { decision } from './decision.js';
import { LEADER, SYMBOL } from './profile.js';

// 为每个可容纳一个符号窗的样点位置建立与原接收器完全相同的判位结果。
// 之后前导可以在任意样点开始：前导 16 个符号窗的起点都落在这张表上。
export function buildDecisionTable(samples) {
  const table = new Array(samples.length);
  for (let start = 0; start + SYMBOL <= samples.length; start++) {
    table[start] = decision(samples, start);
  }
  return table;
}

function leaderScoreAt(table, start) {
  let total = 0;
  for (let index = 0; index < LEADER.length; index++) {
    const sample = table[start + index * SYMBOL];
    if (!sample || !sample.reliable || sample.bit !== LEADER[index]) return -1;
    total += sample.confidence;
  }
  return total / LEADER.length;
}

// 稠密扫描：每个样点偏移都按原前导判据检查一次，返回全部原始命中。
export function findLeaderHits(table, length) {
  const hits = [];
  const lastStart = length - LEADER.length * SYMBOL;
  for (let start = 0; start <= lastStart; start++) {
    const score = leaderScoreAt(table, start);
    if (score >= 0) hits.push({ start, score });
  }
  return hits;
}

// 同一条前导在真实起点附近的若干偏移上都会满足判据，把这些命中归为一簇，
// 簇内取置信度最高的偏移作为该前导的规范起点；平分时取最早样点。
export function clusterLeaderHits(hits, gapTolerance = 8) {
  const clusters = [];
  for (const hit of hits) {
    const last = clusters[clusters.length - 1];
    if (last && hit.start - last.lastStart <= gapTolerance) {
      last.positions.push(hit.start);
      last.lastStart = hit.start;
      if (hit.score > last.peak.score + 1e-12) last.peak = hit;
    } else {
      clusters.push({
        firstStart: hit.start,
        lastStart: hit.start,
        positions: [hit.start],
        peak: { start: hit.start, score: hit.score }
      });
    }
  }
  return clusters.map(cluster => ({
    start: cluster.peak.start,
    score: cluster.peak.score,
    firstStart: cluster.firstStart,
    lastStart: cluster.lastStart,
    hitCount: cluster.positions.length
  }));
}

export function scanLeaderClusters(centeredSamples) {
  const table = buildDecisionTable(centeredSamples);
  const hits = findLeaderHits(table, centeredSamples.length);
  const clusters = clusterLeaderHits(hits);
  return {
    table,
    clusters,
    rawHitCount: hits.length,
    scannedPositions: Math.max(0, centeredSamples.length - LEADER.length * SYMBOL + 1)
  };
}
