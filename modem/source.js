import { textBytes } from './payload.js';
import { frameBits } from './frame.js';
import { shortFrameBits, SHORT_FORMAT, OLD_FORMAT } from './short-code.js';
import { modulate } from './oscillator.js';
import { pad, fitPadding } from './padding.js';
import { writeWave } from './wave-write.js';
import { SYMBOL } from './profile.js';

// 以原始字节正文生成 WAV。format:
//   'old'   —— 原有格式：前导 + 长度字节 + 正文 + CRC-16（默认，行为不变）；
//   'short' —— 可选抗长音短格式：前导 + 识别位 + 8->10 受限联合编码。
// lead/tail 为请求的静音样点数；lead 原样保留，超过 14 秒上限时只缩 tail。
export function transmitBytes(bytes, options = {}) {
  const format = options.format === SHORT_FORMAT ? SHORT_FORMAT : OLD_FORMAT;
  const bits = format === SHORT_FORMAT ? shortFrameBits(bytes) : frameBits(bytes);
  const frameSamples = bits.length * SYMBOL;

  const lead = options.lead ?? 180;
  const requestedTail = options.tail ?? 120;
  const padding = fitPadding({ lead, requestedTail, frameSamples });

  const samples = pad(modulate(bits, options.gain), padding.lead, padding.tail);
  const wave = writeWave(samples);
  return {
    bits,
    samples,
    wave,
    format,
    frameSymbols: bits.length,
    frameSamples,
    padding
  };
}

export function transmit(text, options = {}) {
  return transmitBytes(textBytes(text), options);
}
