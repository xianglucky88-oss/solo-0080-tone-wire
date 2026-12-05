// 连续绝对样点轴与原数据块/块内样点之间的换算。
// 绝对样点从整卷拼接后的第 0 个样点开始（与下载的连续 WAV 轴一致）。
export function createSampleMap(blocks) {
  const locate = absolute => {
    if (!Number.isInteger(absolute) || absolute < 0) throw Error('样点坐标必须是非负整数');
    let block = 0;
    while (block + 1 < blocks.length && absolute >= blocks[block + 1].offset) block++;
    const current = blocks[block];
    if (absolute > current.offset + current.count) throw Error('样点坐标超出整卷范围');
    return { block: current.index, inBlock: absolute - current.offset };
  };

  const interval = (start, end) => {
    if (!Number.isInteger(start) || !Number.isInteger(end) || end < start) throw Error('样点区间不合法');
    const spans = [];
    for (const block of blocks) {
      const blockStart = block.offset;
      const blockEnd = block.offset + block.count;
      const lo = Math.max(start, blockStart);
      const hi = Math.min(end, blockEnd);
      if (hi > lo) {
        spans.push({ block: block.index, inBlockStart: lo - blockStart, inBlockEnd: hi - blockStart, samples: hi - lo });
      }
    }
    return { start: locate(start), end: locate(end), spans };
  };

  return { total: blocks.reduce((sum, block) => sum + block.count, 0), locate, interval };
}

export function coordinateLabel(point) {
  return `块${point.block + 1} 内样点 ${point.inBlock}`;
}
