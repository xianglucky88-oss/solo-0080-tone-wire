import { CHANNELS } from '../modem/profile.js';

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

const markerColor = { A: '#ffc47c', B: '#9db8ff' };
export function drawDualMarkers(canvas, result) {
  const context = canvas.getContext('2d'), { width, height } = canvas;
  const total = result.samples.length;
  for (const profile of CHANNELS) {
    const color = markerColor[profile.id];
    for (const frame of result.diagnostics.channels[profile.id].frames) {
      context.fillStyle = color;
      context.fillRect(frame.start * width / total, 0, 2, height);
      if (frame.end != null) {
        context.fillStyle = frame.status === 'valid' ? color : '#7a4a4a';
        context.fillRect(frame.end * width / total - 1, 0, 1, height);
      }
    }
  }
}
