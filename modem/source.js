import { textBytes } from './payload.js';
import { frameBits } from './frame.js';
import { modulate } from './oscillator.js';
import { pad } from './padding.js';
import { writeWave } from './wave-write.js';
import { pilotPrefixSamples, assertIntegerOffset } from './pilot.js';

// 格式选择：
//   legacy（默认）——原格式：直接发前导、长度、正文、CRC；
//   pilot         ——可校准导频新格式：在原前导前加 4+1+4+1 符号的双导频，
//                    整条报文两支音共用 offset 整数赫兹偏移（-80…80，含 0）。
function resolveFormat(options) {
  if (options.format === 'pilot' || options.format === 'new' || options.format === 'calibrated' ||
      options.pilot === true || options.newFormat === true) {
    return 'pilot';
  }
  return 'legacy';
}

function resolveOffset(options) {
  const offset = options.offset ?? options.pilotOffset ?? options.frequencyOffset ?? options.hz ?? 0;
  return assertIntegerOffset(offset);
}

export function transmit(text, options = {}) {
  const format = resolveFormat(options);
  const gain = options.gain ?? 0.65;
  const bits = frameBits(textBytes(text));
  let modulated;
  let pilot = null;
  let offset = 0;
  if (format === 'pilot') {
    offset = resolveOffset(options);
    pilot = pilotPrefixSamples(offset, gain);
    const body = modulate(bits, gain, offset);
    modulated = new Float32Array(pilot.length + body.length);
    modulated.set(pilot, 0);
    modulated.set(body, pilot.length);
  } else {
    modulated = modulate(bits, gain);
  }
  const samples = pad(modulated, options.lead, options.tail);
  return { format, offset, bits, pilot, samples, wave: writeWave(samples) };
}

// 显式的新格式入口：按指定整数赫兹偏移（-80…+80，含 0）发送可校准导频报文。
export function transmitPilot(text, offset = 0, options = {}) {
  return transmit(text, { ...options, format: 'pilot', offset });
}
