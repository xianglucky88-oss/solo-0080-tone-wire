import { putTag } from './wave-tags.js';
import { RATE } from './profile.js';

function header(view, channels, frames) {
  const bytes = frames * channels * 2;
  for (const [offset, value] of [[0, 'RIFF'], [8, 'WAVE'], [12, 'fmt '], [36, 'data']]) putTag(view, offset, value);
  for (const [offset, value] of [[4, 36 + bytes], [16, 16], [24, RATE],
    [28, RATE * channels * 2], [40, bytes]]) view.setUint32(offset, value, true);
  for (const [offset, value] of [[20, 1], [22, channels], [32, channels * 2], [34, 16]]) view.setUint16(offset, value, true);
}

const clamp = value => Math.max(-32768, Math.min(32767, Math.round(value * 32768)));

export function writeWave(samples) {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
  header(view, 1, samples.length);
  samples.forEach((sample, index) => view.setInt16(44 + 2 * index, clamp(sample), true));
  return view.buffer;
}

// 双声道交错写入，两轨长度必须一致；用于双拾音器测试带合成。
export function writeStereoWave(tracks) {
  const channels = tracks.length;
  if (channels !== 2) throw Error('双声道写入需要两条音轨');
  const frames = tracks[0].length;
  if (tracks[1].length !== frames) throw Error('两条音轨长度不一致');
  const view = new DataView(new ArrayBuffer(44 + frames * channels * 2));
  header(view, channels, frames);
  for (let frame = 0; frame < frames; frame++) {
    for (let channel = 0; channel < channels; channel++) {
      view.setInt16(44 + (frame * channels + channel) * 2, clamp(tracks[channel][frame]), true);
    }
  }
  return view.buffer;
}
