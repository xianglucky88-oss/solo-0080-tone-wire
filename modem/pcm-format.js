import { RATE } from './profile.js';

export function assertPcmFormat(view, fmt) {
  if (!fmt || fmt.length < 16) {
    throw Error('音频格式块或数据块不正确');
  }
  const offset = fmt.start;
  const fields = [
    [0, 1], [2, 1], [12, 2], [14, 16]
  ];
  if (fields.some(([field, value]) => view.getUint16(offset + field, true) !== value) ||
      view.getUint32(offset + 4, true) !== RATE || view.getUint32(offset + 8, true) !== RATE * 2) {
    throw Error('需要 8 kHz 单声道 PCM16 WAV');
  }
}

export function requirePcmFormat(view, fmt, data) {
  if (!fmt || fmt.length < 16 || !data || data.length % 2 !== 0) {
    throw Error('音频格式块或数据块不正确');
  }
  assertPcmFormat(view, fmt);
}
