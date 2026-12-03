import { MAX_RECORDING } from './profile.js';

export function readSamples(view, data) {
  const count = data.length / 2;
  if (count < 1 || count > MAX_RECORDING) throw Error('录音长度需要大于零且不超过 14 秒');
  return Float32Array.from({ length: count }, (_, index) => view.getInt16(data.start + 2 * index, true) / 32768);
}
