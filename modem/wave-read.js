import { chunks } from './wave-chunks.js';
import { requirePcmFormat } from './pcm-format.js';
import { readFrames } from './pcm-samples.js';

export function readWave(buffer) {
  const view = new DataView(buffer);
  const sections = chunks(view);
  const data = sections.get('data');
  const channels = requirePcmFormat(view, sections.get('fmt '), data);
  return { channels, tracks: readFrames(view, data, channels) };
}
