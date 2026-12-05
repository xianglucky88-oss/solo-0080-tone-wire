import { putTag } from './wave-tags.js';
import { RATE } from './profile.js';

// 把若干样点块按录制顺序写进同一个 WAV，每块一个完整 data 块。
// 块内样点之间不做任何对齐或补样；调用方给出的每个块都必须是整样点序列。
export function writeReelWave(blocks, options = {}) {
  const rate = options.rate ?? RATE;
  const blockSamples = blocks.map(block => block?.samples ?? block);
  const dataSizes = blockSamples.map(samples => samples.length * 2);
  const dataBytes = dataSizes.reduce((sum, size) => sum + 8 + size + (size % 2), 0);
  const fmtSize = 16;
  const fileSize = 12 + 8 + fmtSize + dataBytes;
  const view = new DataView(new ArrayBuffer(fileSize));
  for (const [offset, value] of [[0, 'RIFF'], [8, 'WAVE'], [12, 'fmt ']]) putTag(view, offset, value);
  view.setUint32(4, fileSize - 8, true);
  view.setUint32(16, fmtSize, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  let cursor = 12 + 8 + fmtSize;
  blockSamples.forEach((samples, blockIndex) => {
    const size = dataSizes[blockIndex];
    putTag(view, cursor, 'data');
    view.setUint32(cursor + 4, size, true);
    let sampleOffset = cursor + 8;
    for (let index = 0; index < samples.length; index++) {
      const sample = Number(samples[index]);
      view.setInt16(sampleOffset, Math.max(-32768, Math.min(32767, Math.round(sample * 32768))), true);
      sampleOffset += 2;
    }
    cursor = sampleOffset + (size % 2);
  });
  return view.buffer;
}
