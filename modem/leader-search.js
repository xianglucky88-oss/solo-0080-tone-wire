import { LEADER, RATE } from './profile.js';
import { LENGTHS, LENGTH_MIN, nextLengths } from './speed.js';
import { symbolEvidence, evidenceQuality, signedMargin } from './evidence.js';

const TRIGGER_MIN_SCORE = 0.45;
const COARSE_STEP = 4;
const REFINE_RADIUS = 3;
const MAX_CLUSTERS = 8;
const MAX_HYPOTHESES = 6;

// 粗扫触发：对每个候选起点用贪心走一遍固定前导，快速判断此处是否像前导。
function greedyLeader(samples, start) {
  let position = start;
  let previous = null;
  let scoreSum = 0;
  let schedule = [];
  let matched = 0;
  for (let index = 0; index < LEADER.length; index++) {
    const expected = LEADER[index];
    let best = null;
    for (const length of nextLengths(previous)) {
      const evidence = symbolEvidence(samples, position, length);
      if (!evidence) continue;
      const margin = signedMargin(evidence, expected);
      const quality = margin * Math.max(0, Math.min(1, evidence.fit / 1.6));
      if (!best || quality > best.quality) best = { length, quality, evidence };
    }
    if (!best) return null;
    schedule.push(best.length);
    scoreSum += best.quality;
    if (best.evidence.bit === expected && best.evidence.reliable) matched++;
    position += best.length;
    previous = best.length;
  }
  return { start, schedule, score: scoreSum / LEADER.length, matched, end: position };
}

// 精确 DP：状态为（已累计偏移 c，上一符号长度 prev），
// 枚举当前符号长度并满足相邻步长约束，最大化前导固定位的证据和。
function leaderDP(samples, start) {
  let states = new Map();
  states.set('init', { c: 0, previous: null, score: 0, steps: [] });
  for (let index = 0; index < LEADER.length; index++) {
    const expected = LEADER[index];
    const next = new Map();
    for (const state of states.values()) {
      for (const length of nextLengths(state.previous)) {
        const windowStart = start + state.c;
        const evidence = symbolEvidence(samples, windowStart, length);
        if (!evidence) continue;
        const margin = signedMargin(evidence, expected);
        const quality = margin * Math.max(0, Math.min(1, evidence.fit / 1.6));
        const cumulative = state.c + length;
        const key = `${cumulative}:${length}`;
        const candidate = {
          c: cumulative,
          previous: length,
          score: state.score + quality,
          steps: state.steps.concat({ length, evidence, quality })
        };
        const existing = next.get(key);
        if (!existing || candidate.score > existing.score) next.set(key, candidate);
      }
    }
    states = next;
    if (states.size === 0) return null;
  }
  let best = null;
  for (const state of states.values()) {
    if (!best || state.score > best.score) best = state;
  }
  if (!best) return null;
  let cursor = start;
  const symbols = best.steps.map((step, index) => {
    const symbol = {
      index,
      start: cursor,
      end: cursor + step.length,
      length: step.length,
      bit: LEADER[index],
      confidence: step.evidence.confidence,
      level: step.evidence.level,
      fit: step.evidence.fit,
      reliable: step.evidence.reliable && step.evidence.bit === LEADER[index],
      expected: LEADER[index]
    };
    cursor += step.length;
    return symbol;
  });
  const reliableCount = symbols.filter(symbol => symbol.reliable).length;
  return {
    start,
    schedule: best.steps.map(step => step.length),
    symbols,
    end: cursor,
    score: best.score / LEADER.length,
    reliableCount,
    meanConfidence: symbols.reduce((sum, symbol) => sum + symbol.confidence, 0) / symbols.length
  };
}

// 在录音开头两秒（旧接收器接受的起点时间窗）内定位变速前导，
// 返回按证据排序的若干起点假设。
export function locateLeaders(samples, options = {}) {
  const maxStart = Math.min(options.maxStart ?? RATE * 2, samples.length - LEADER.length * LENGTH_MIN);
  if (maxStart < 0) return [];
  const triggers = [];
  for (let start = 0; start <= maxStart; start += COARSE_STEP) {
    const trigger = greedyLeader(samples, start);
    if (trigger && trigger.score >= TRIGGER_MIN_SCORE && trigger.matched >= LEADER.length - 2) {
      triggers.push(trigger);
    }
  }
  triggers.sort((a, b) => b.score - a.score);
  const clusters = [];
  for (const trigger of triggers) {
    if (clusters.every(cluster => Math.abs(cluster.start - trigger.start) > COARSE_STEP * 4)) {
      clusters.push(trigger);
      if (clusters.length >= MAX_CLUSTERS) break;
    }
  }
  const hypotheses = [];
  const seenStarts = new Set();
  for (const cluster of clusters) {
    for (let delta = -REFINE_RADIUS; delta <= REFINE_RADIUS; delta++) {
      const start = cluster.start + delta;
      if (start < 0 || start > maxStart || seenStarts.has(start)) continue;
      seenStarts.add(start);
      const hypothesis = leaderDP(samples, start);
      if (hypothesis && hypothesis.reliableCount >= LEADER.length - 2 && hypothesis.score > 0.2) {
        hypotheses.push(hypothesis);
      }
    }
  }
  hypotheses.sort((a, b) => b.score - a.score || b.reliableCount - a.reliableCount);
  // 同一前导位置的相邻精修结果只保留最强的一条，起点相距较远的假设都保留。
  const deduped = [];
  for (const hypothesis of hypotheses) {
    if (deduped.some(other => Math.abs(other.start - hypothesis.start) <= REFINE_RADIUS)) continue;
    deduped.push(hypothesis);
    if (deduped.length >= MAX_HYPOTHESES) break;
  }
  return deduped;
}

export { LENGTHS };
