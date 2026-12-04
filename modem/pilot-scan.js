import { TONES } from './profile.js';
import {
  PILOT_SEGMENT_SAMPLES, PILOT_GAP_SAMPLES, PILOT_PREFIX_SAMPLES,
  pilotLayout, resolvePilotOffset
} from './pilot.js';
import { measureToneOffset, toneAmplitude } from './frequency.js';
import { decisionCache } from './decisions.js';
import { leaderScore } from './leader-score.js';
import { receivePacket } from './packet-reader.js';
import { displayPayload } from './payload.js';

// 形状预筛阈值（对合成 PCM 与常规录音都留有余量）。
const TONE_AC_MS_MIN = 1e-5;          // 单音窗交流均方下限
const GAP_AC_MS_ABS_MAX = 4e-6;       // 静音窗交流均方绝对上限
const GAP_RATIO = 0.2;                // 静音能量不得超过导频音的 20%
const TONE_AMPLITUDE_MIN = 0.01;      // 相关反推振幅下限
const CLUSTER_MAX_GAP = 8;            // 同一导频结构通过位置的聚簇间距
const LEADER_REFINE_RADIUS = 8;       // 用原前导格局复核边界的样点半径

// 扫描整段录音，找出所有“双导频 + 相邻静音”的网格结构并逐一裁决。
// 返回 valid（导频/前导/CRC 全成立）、conflicts（结构确认但偏移超容差）、
// attempts（结构与偏移成立但前导或报文未通过）三类站点。
export function scanPilot(samples, centered) {
  const n = centered.length;
  const prefixSum = new Float64Array(n + 1);
  const squareSum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    prefixSum[i + 1] = prefixSum[i] + centered[i];
    squareSum[i + 1] = squareSum[i] + centered[i] * centered[i];
  }
  const acMeanSquare = (start, length) => {
    if (start < 0 || length <= 0 || start + length > n) return null;
    const mean = (prefixSum[start + length] - prefixSum[start]) / length;
    const meanSquare = (squareSum[start + length] - squareSum[start]) / length;
    return Math.max(0, meanSquare - mean * mean);
  };

  const hits = [];
  for (let p = 0; p + PILOT_PREFIX_SAMPLES <= n; p++) {
    const zeroEnergy = acMeanSquare(p, PILOT_SEGMENT_SAMPLES);
    const gapZeroEnergy = acMeanSquare(p + PILOT_SEGMENT_SAMPLES, PILOT_GAP_SAMPLES);
    const oneEnergy = acMeanSquare(p + PILOT_SEGMENT_SAMPLES + PILOT_GAP_SAMPLES, PILOT_SEGMENT_SAMPLES);
    const gapOneEnergy = acMeanSquare(p + 2 * PILOT_SEGMENT_SAMPLES + PILOT_GAP_SAMPLES, PILOT_GAP_SAMPLES);
    if (zeroEnergy === null || gapZeroEnergy === null || oneEnergy === null || gapOneEnergy === null) continue;
    if (zeroEnergy < TONE_AC_MS_MIN || oneEnergy < TONE_AC_MS_MIN) continue;
    const quietEnough = gap => gap <= Math.max(GAP_AC_MS_ABS_MAX, GAP_RATIO * Math.min(zeroEnergy, oneEnergy));
    if (!quietEnough(gapZeroEnergy) || !quietEnough(gapOneEnergy)) continue;
    hits.push(p);
  }

  const clusters = clusterHits(hits);
  const sites = clusters.map(cluster => evaluateCluster(centered, cluster, acMeanSquare));
  return {
    sites,
    valid: sites.filter(site => site.kind === 'valid'),
    conflicts: sites.filter(site => site.kind === 'conflict'),
    attempts: sites.filter(site => site.kind === 'attempt' || site.kind === 'range')
  };
}

function clusterHits(hits) {
  const clusters = [];
  for (const p of hits) {
    const current = clusters[clusters.length - 1];
    if (current && p - current[current.length - 1] <= CLUSTER_MAX_GAP) current.push(p);
    else clusters.push([p]);
  }
  return clusters;
}

function evaluateCluster(x, cluster, acMeanSquare) {
  // 簇内取两段静音交流能量之和最小的位置作为网格基准（干净录音中即精确相接点）。
  let p = cluster[0];
  let bestCost = Infinity;
  for (const candidate of cluster) {
    const g0 = acMeanSquare(candidate + PILOT_SEGMENT_SAMPLES, PILOT_GAP_SAMPLES) ?? Infinity;
    const g1 = acMeanSquare(candidate + 2 * PILOT_SEGMENT_SAMPLES + PILOT_GAP_SAMPLES, PILOT_GAP_SAMPLES) ?? Infinity;
    const cost = g0 + g1;
    if (cost < bestCost - 1e-12) {
      bestCost = cost;
      p = candidate;
    }
  }

  const site = {
    kind: 'attempt', p, q: null, score: null, offset: null,
    measured: null, resolution: null, packet: null, reasons: []
  };

  const initialLayout = pilotLayout(p);
  const zeroOffset = measureToneOffset(x, initialLayout.zeroStart, PILOT_SEGMENT_SAMPLES, TONES[0]);
  const oneOffset = measureToneOffset(x, initialLayout.oneStart, PILOT_SEGMENT_SAMPLES, TONES[1]);
  const zeroAmplitude = toneAmplitude(x, initialLayout.zeroStart, PILOT_SEGMENT_SAMPLES, TONES[0] + zeroOffset);
  const oneAmplitude = toneAmplitude(x, initialLayout.oneStart, PILOT_SEGMENT_SAMPLES, TONES[1] + oneOffset);
  site.measured = { zero: zeroOffset, one: oneOffset, zeroAmplitude, oneAmplitude };

  if (zeroAmplitude < TONE_AMPLITUDE_MIN || oneAmplitude < TONE_AMPLITUDE_MIN) {
    site.kind = 'none';
    site.reasons.push('两个导频窗内缺少足够强的稳定单音');
    return site;
  }

  const resolution = resolvePilotOffset(zeroOffset, oneOffset);
  site.resolution = resolution;
  if (!resolution.ok) {
    site.kind = 'conflict';
    site.reasons.push(...resolution.reasons);
    return site;
  }

  // 用原前导格局在预期相接点附近做样点级复核：前导必须全部符号可靠且格局正确（硬门）；
  // 边界以导频/间隔/前导相接的网格点为锚，只在评分与峰值几乎相同时取最贴近锚点的位置，
  // 避免置信度的微小偏置把起点推过样点边界（例如尾静音为零时末符号窗越界）。
  const atOffset = decisionCache(x, resolution.offset);
  const expectedLeader = initialLayout.leaderStart;
  const scored = [];
  for (let q = expectedLeader - LEADER_REFINE_RADIUS; q <= expectedLeader + LEADER_REFINE_RADIUS; q++) {
    const score = leaderScore(atOffset, q);
    if (score >= 0) scored.push({ q, score });
  }
  if (scored.length === 0) {
    site.reasons.push('导频边界之后的原前导格局不成立');
    return site;
  }
  const bestScore = Math.max(...scored.map(item => item.score));
  const anchor = scored
    .filter(item => item.score >= bestScore - 1e-6)
    .sort((a, b) => Math.abs(a.q - expectedLeader) - Math.abs(b.q - expectedLeader) || a.q - b.q)[0];
  const q = anchor.q;

  // 以前导复核出的相接点反推导频起点，在最终网格上重新实测并裁决一次。
  const finalP = q - PILOT_PREFIX_SAMPLES;
  const layout = pilotLayout(finalP);
  const finalZero = measureToneOffset(x, layout.zeroStart, PILOT_SEGMENT_SAMPLES, TONES[0]);
  const finalOne = measureToneOffset(x, layout.oneStart, PILOT_SEGMENT_SAMPLES, TONES[1]);
  const finalResolution = resolvePilotOffset(finalZero, finalOne);
  site.p = finalP;
  site.q = q;
  site.score = anchor.score;
  site.measured = { zero: finalZero, one: finalOne };
  site.resolution = finalResolution;
  if (!finalResolution.ok) {
    site.kind = 'conflict';
    site.reasons.push(...finalResolution.reasons);
    return site;
  }

  // 按共同偏移构建符号判决并读取长度、正文与 CRC。
  const atFinal = decisionCache(x, finalResolution.offset);
  const packet = receivePacket(atFinal, { start: q });
  site.packet = packet;
  site.offset = finalResolution.offset;
  site.kind = packet.status === 'valid' ? 'valid' : 'attempt';
  return site;
}

export function candidateConclusion(site) {
  const packet = site.packet;
  const payload = packet?.bytes ?? [];
  const length = packet ? packet.symbols.length / 8 - 3 : null;
  const end = site.q == null ? null : site.q + (16 + (length == null ? 0 : 8 * (length + 3))) * 80;
  const decoded = payload.length ? displayPayload(payload) : null;
  return {
    start: site.p,
    leaderStart: site.q,
    end,
    offset: site.offset,
    payloadHex: Array.from(payload, byte => byte.toString(16).padStart(2, '0')).join(' '),
    payloadText: decoded?.text ?? null
  };
}
