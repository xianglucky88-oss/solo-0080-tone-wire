export function peaks(samples, columns) {
  return Array.from({ length: columns }, (_, x) => {
    const first = Math.floor(x * samples.length / columns);
    const end = Math.max(first + 1, Math.floor((x + 1) * samples.length / columns));
    let peak = 0;
    for (let i = first; i < end && i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
    return peak;
  });
}
export function drawWave(canvas, samples, start) {
  const context = canvas.getContext('2d'), { width, height } = canvas;
  context.fillStyle = '#101d25'; context.fillRect(0, 0, width, height);
  context.fillStyle = '#80ddd5';
  peaks(samples, width).forEach((value, x) => context.fillRect(x, (1 - value) * height / 2, 1, Math.max(1, value * height)));
  if (start != null) {
    context.fillStyle = '#ffc47c';
    context.fillRect(start * width / samples.length, 0, 2, height);
  }
}

// 整卷图：波形 + 数据块接缝 + 候选报文占用区间泳道（交叠区间分到不同泳道）。
export function clearReelScope(canvas) {
  const context = canvas.getContext('2d');
  context.fillStyle = '#0c1a21';
  context.fillRect(0, 0, canvas.width, canvas.height);
}

export function drawReelScope(canvas, samples, report) {
  const context = canvas.getContext('2d');
  const width = canvas.width, height = canvas.height;
  const axis = samples.length || report.audio.totalSamples;
  context.fillStyle = '#0c1a21'; context.fillRect(0, 0, width, height);

  const waveBottom = height - 46;
  context.fillStyle = '#80ddd5';
  peaks(samples, width).forEach((value, x) => {
    const barHeight = Math.max(1, value * waveBottom);
    context.fillRect(x, waveBottom - barHeight, 1, barHeight);
  });

  const xOf = sample => sample * width / axis;

  // 数据块接缝
  context.font = '10px system-ui';
  for (const seam of report.audio.seams) {
    const x = xOf(seam.absoluteSample);
    context.strokeStyle = '#ffc47c';
    context.lineWidth = 1;
    context.setLineDash([5, 4]);
    context.beginPath(); context.moveTo(x, 0); context.lineTo(x, height); context.stroke();
    context.setLineDash([]);
    context.fillStyle = '#ffc47c';
    context.fillText(`块接缝 @${seam.absoluteSample}`, Math.min(x + 3, width - 96), 12);
  }

  // 区间泳道分配（按起点排序后贪心着色）
  const candidates = report.candidates.filter(candidate => candidate.end != null);
  const lanes = [];
  const laneOf = new Map();
  for (const candidate of [...candidates].sort((a, b) => a.start - b.start || a.end - b.end)) {
    let lane = 0;
    while (lanes[lane] && lanes[lane].some(other => candidate.start < other.end && other.start < candidate.end)) lane++;
    if (!lanes[lane]) lanes[lane] = [];
    lanes[lane].push(candidate);
    laneOf.set(candidate.id, lane);
  }
  const laneHeight = 6, laneGap = 3;
  const bandTop = height - 12 - lanes.length * (laneHeight + laneGap);
  const contestedIds = new Set(report.segmentation.disputeGroups.flatMap(group => group.options.map(option => option.id)));
  const receivedIds = new Set(report.received.map(message => message.id));

  for (const candidate of candidates) {
    const lane = laneOf.get(candidate.id) ?? 0;
    const y = bandTop + lane * (laneHeight + laneGap);
    const x = xOf(candidate.start);
    const w = Math.max(2, xOf(candidate.end) - x);
    let color = '#5d727c';
    if (candidate.status === 'valid') color = receivedIds.has(candidate.id) ? '#6fe3c8' : '#ff9d6c';
    context.fillStyle = color;
    context.globalAlpha = candidate.status === 'valid' ? 0.9 : 0.55;
    context.fillRect(x, y, w, laneHeight);
    context.globalAlpha = 1;
    context.fillStyle = color;
    context.fillRect(x, y - 1, 1.5, laneHeight + 2);
    if (contestedIds.has(candidate.id)) {
      context.strokeStyle = '#ffd166';
      context.lineWidth = 1;
      context.strokeRect(x - 0.5, y - 0.5, w + 1, laneHeight + 1);
    }
  }

  // 轴刻度
  context.fillStyle = '#7fa3a0';
  context.font = '10px system-ui';
  for (const second of [0, 2, 4, 6, 8, 10, 12, 14]) {
    const sample = second * 8000;
    if (sample > axis) continue;
    const x = xOf(sample);
    context.fillText(`${second}s`, Math.min(x + 2, width - 24), height - 2);
  }
}
