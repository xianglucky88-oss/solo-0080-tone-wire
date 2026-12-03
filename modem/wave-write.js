import { putTag } from './wave-tags.js';
import { RATE } from './profile.js';
export function writeWave(samples) {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
  for (const [offset, value] of [[0, 'RIFF'], [8, 'WAVE'], [12, 'fmt '], [36, 'data']]) putTag(view, offset, value);
  for (const [offset, value] of [[4, 36 + samples.length * 2], [16, 16], [24, RATE], [28, RATE * 2], [40, samples.length * 2]]) view.setUint32(offset, value, true);
  for (const [offset, value] of [[20, 1], [22, 1], [32, 2], [34, 16]]) view.setUint16(offset, value, true);
  samples.forEach((sample, index) => view.setInt16(44 + 2 * index, Math.max(-32768, Math.min(32767, Math.round(sample * 32768))), true));
  return view.buffer;
}
