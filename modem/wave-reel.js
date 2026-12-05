import { listChunks } from './wave-chunks.js';
import { assertPcmFormat } from './pcm-format.js';
import { MAX_RECORDING, RATE } from './profile.js';

// 读取一个 WAV 内按录制顺序排列的若干完整 data 块。
// 任何一块缺失、越界或不是整样点（字节长度为奇数）都整体报错，
// 绝不返回只含前几块的“剩余部分”。
export function readReelWave(buffer) {
  const view = new DataView(buffer);
  const records = listChunks(view);
  const formats = records.filter(section => section.name === 'fmt ');
  const dataChunks = records.filter(section => section.name === 'data');
  if (formats.length !== 1) throw Error('音频必须包含唯一一个 fmt 格式块');
  assertPcmFormat(view, formats[0]);
  if (dataChunks.length === 0) throw Error('音频缺少 data 数据块');

  const blocks = dataChunks.map((chunk, index) => {
    if (chunk.length < 2 || chunk.length % 2 !== 0) {
      throw Error(`第 ${index + 1} 个数据块不是完整的 PCM16 样点（块字节长度必须为偶数）`);
    }
    const count = chunk.length / 2;
    const samples = new Float32Array(count);
    for (let indexInBlock = 0; indexInBlock < count; indexInBlock++) {
      samples[indexInBlock] = view.getInt16(chunk.start + 2 * indexInBlock, true) / 32768;
    }
    return { index, offset: 0, count, samples };
  });

  const total = blocks.reduce((sum, block) => sum + block.count, 0);
  if (total < 1) throw Error('录音长度需要大于零且不超过 14 秒');
  if (total > MAX_RECORDING) throw Error(`整卷合计 ${total} 样点，超过 ${MAX_RECORDING} 样点（14 秒）上限`);

  const samples = new Float32Array(total);
  let offset = 0;
  for (const block of blocks) {
    block.offset = offset;
    samples.set(block.samples, offset);
    offset += block.count;
  }
  return { rate: RATE, samples, blocks, blockCount: blocks.length, totalSamples: total };
}
