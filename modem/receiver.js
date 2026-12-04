import { readWave } from './wave-read.js';
import { decodeSamples } from './decoder.js';

// 入口保持不变：接收 WAV 数据（浏览器的 ArrayBuffer，或 Node 的 Buffer/Uint8Array），
// 返回状态、正文与带实际样点区间的诊断。
export function receive(input, options) {
  const buffer = toArrayBuffer(input);
  const samples = readWave(buffer);
  return decodeSamples(samples, options);
}

export function toArrayBuffer(input) {
  if (input instanceof ArrayBuffer) return input;
  if (ArrayBuffer.isView(input)) {
    return input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength);
  }
  if (input instanceof SharedArrayBuffer) return input;
  throw new TypeError('需要 WAV 的 ArrayBuffer 或 Buffer');
}

export { decodeSamples } from './decoder.js';
