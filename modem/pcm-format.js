import { RATE } from './profile.js';

export function requirePcmFormat(view, fmt, data) {
  if (!fmt || fmt.length < 16 || !data) {
    throw Error('音频格式块或数据块不正确');
  }
  const offset = fmt.start;
  const channels = view.getUint16(offset + 2, true);
  if (view.getUint16(offset, true) !== 1 || view.getUint16(offset + 14, true) !== 16 ||
      ![1, 2].includes(channels)) {
    throw Error('需要 8 kHz 单/双声道 PCM16 WAV');
  }
  if (view.getUint32(offset + 4, true) !== RATE ||
      view.getUint32(offset + 8, true) !== RATE * channels * 2 ||
      view.getUint16(offset + 12, true) !== channels * 2 ||
      view.getUint16(offset + 14, true) !== 16 ||
      data.length % (channels * 2) !== 0) {
    throw Error('需要 8 kHz 单/双声道 PCM16 WAV');
  }
  return channels;
}
