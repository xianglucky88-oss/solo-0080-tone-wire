export function peaks(samples, columns) {
  return Array.from({ length: columns }, (_, x) => {
    const first = Math.floor(x * samples.length / columns);
    const end = Math.max(first + 1, Math.floor((x + 1) * samples.length / columns));
    let peak = 0;
    for (let i = first; i < end && i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
    return peak;
  });
}
export function drawWave(canvas, samples, start, pilotStart = null) {
  const context = canvas.getContext('2d'), { width, height } = canvas;
  context.fillStyle = '#101d25'; context.fillRect(0, 0, width, height);
  context.fillStyle = '#80ddd5';
  peaks(samples, width).forEach((value, x) => context.fillRect(x, (1 - value) * height / 2, 1, Math.max(1, value * height)));
  if (pilotStart != null && pilotStart >= 0) {
    context.fillStyle = '#7cf0a8';
    context.fillRect(pilotStart * width / samples.length, 0, 2, height);
  }
  if (start != null) {
    context.fillStyle = '#ffc47c';
    context.fillRect(start * width / samples.length, 0, 2, height);
  }
}
