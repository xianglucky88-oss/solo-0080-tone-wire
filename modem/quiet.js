// 低信号（含纯静音）区间检测。在去直流后的样点上按小块 RMS 判定，
// 用于把“有前后证据的低信号窗”映射回符号槽位；静音绝不猜成字节。
export const QUIET_RMS = 0.02;
export const QUIET_MIN_LENGTH = 48;

export function findQuietSegments(samples, options = {}) {
  const blockSize = options.blockSize ?? 8;
  const rmsThreshold = options.rmsThreshold ?? QUIET_RMS;
  const minLength = options.minLength ?? QUIET_MIN_LENGTH;
  const blocks = [];
  for (let start = 0; start < samples.length; start += blockSize) {
    const end = Math.min(samples.length, start + blockSize);
    let sumSquares = 0;
    for (let index = start; index < end; index++) sumSquares += samples[index] * samples[index];
    blocks.push({ start, end, rms: Math.sqrt(sumSquares / (end - start)), quiet: false });
    blocks[blocks.length - 1].quiet = blocks[blocks.length - 1].rms < rmsThreshold;
  }
  const raw = [];
  let current = null;
  for (const block of blocks) {
    if (block.quiet) {
      if (!current) current = { start: block.start, end: block.end };
      else current.end = block.end;
    } else if (current) {
      raw.push(current);
      current = null;
    }
  }
  if (current) raw.push(current);
  // 合并被极短有声块隔开的相邻静段（块边界抖动）。
  const merged = [];
  for (const segment of raw) {
    const previous = merged.at(-1);
    if (previous && segment.start - previous.end <= blockSize) previous.end = segment.end;
    else merged.push({ ...segment });
  }
  return merged
    .filter(segment => segment.end - segment.start >= minLength)
    .map(segment => refineEdges(samples, segment, blockSize, rmsThreshold));
}

function rms(samples, start, end) {
  let sumSquares = 0;
  for (let index = start; index < end; index++) sumSquares += samples[index] * samples[index];
  return Math.sqrt(sumSquares / Math.max(1, end - start));
}

// 块级检测只量化到块边界；用边界附近的短窗把静音段端点细化到样点。
function refineEdges(samples, segment, windowSize, threshold) {
  let { start, end } = segment;
  while (start > 0 && start - 1 >= segment.start - windowSize - 1) {
    const candidate = start - 1;
    if (rms(samples, candidate, Math.min(samples.length, candidate + windowSize)) < threshold) start = candidate;
    else break;
  }
  while (end < samples.length && end <= segment.end + windowSize) {
    const candidate = end + 1;
    if (rms(samples, Math.max(0, candidate - windowSize), candidate) < threshold) end = candidate;
    else break;
  }
  return { start, end };
}

export function overlapLength(intervalStart, intervalEnd, segment) {
  return Math.max(0, Math.min(intervalEnd, segment.end) - Math.max(intervalStart, segment.start));
}

// 返回与一组符号区间重叠到“主体静音”程度的符号下标集合。
export function quietSlotIndexes(intervals, segments, fraction = 0.5) {
  const slots = new Set();
  intervals.forEach((interval, index) => {
    const length = interval.end - interval.start;
    for (const segment of segments) {
      const overlap = overlapLength(interval.start, interval.end, segment);
      if (overlap / length >= fraction) {
        slots.add(index);
        break;
      }
    }
  });
  return slots;
}
