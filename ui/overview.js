function peaks(samples, columns) {
  return Array.from({ length: columns }, (_, x) => {
    const first = Math.floor(x * samples.length / columns);
    const end = Math.max(first + 1, Math.floor((x + 1) * samples.length / columns));
    let peak = 0;
    for (let i = first; i < end && i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
    return peak;
  });
}

function drawTrack(context, track, width, height, top, color, start, offset) {
  context.fillStyle = '#101d25';
  context.fillRect(0, top, width, height);
  context.fillStyle = color;
  const mid = top + height / 2;
  peaks(track, width).forEach((value, x) => context.fillRect(x, mid - value * height / 2, 1, Math.max(1, value * height)));
  if (start != null) {
    context.fillStyle = '#ffc47c';
    context.fillRect((start + (offset ?? 0)) * width / track.length, top, 2, height);
  }
}

export function drawWave(canvas, tracks, diagnostics) {
  const context = canvas.getContext('2d');
  const { width, height } = canvas;
  const start = diagnostics?.start ?? null;
  const offset = diagnostics?.offset ?? 0;
  const list = tracks.length > 1 ? tracks : [tracks[0]];
  const rowHeight = height / list.length;
  list.forEach((track, index) => drawTrack(
    context, track, width, rowHeight - 2, index * rowHeight,
    index === 0 ? '#80ddd5' : '#9db4ff', start, index === 1 ? offset : 0));
}
