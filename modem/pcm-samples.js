import { MAX_RECORDING } from './profile.js';

export function readFrames(view, data, channels) {
  const frames = data.length / (2 * channels);
  if (frames < 1 || frames > MAX_RECORDING) throw Error('录音长度需要大于零且不超过 14 秒');
  const tracks = Array.from({ length: channels }, () => new Float32Array(frames));
  for (let frame = 0; frame < frames; frame++) {
    for (let channel = 0; channel < channels; channel++) {
      tracks[channel][frame] = view.getInt16(data.start + (frame * channels + channel) * 2, true) / 32768;
    }
  }
  return tracks;
}
