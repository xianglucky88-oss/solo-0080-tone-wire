// 命令行译码任意 WAV 录音：node tools/decode-file.js <file.wav> [more.wav ...]
// 输出包含状态、正文与实际使用样点区间的完整诊断 JSON。
import { readFile } from 'node:fs/promises';
import { receive } from '../modem/receiver.js';

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error('用法: node tools/decode-file.js <录音.wav> [更多.wav ...]');
  process.exit(2);
}
const output = [];
for (const file of files) {
  try {
    const buffer = await readFile(file);
    const result = receive(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength));
    const { samples, ...serializable } = result;
    output.push({ file, ...serializable });
  } catch (error) {
    output.push({ file, error: error.message });
  }
}
console.log(JSON.stringify(files.length === 1 ? output[0] : output, null, 2));
