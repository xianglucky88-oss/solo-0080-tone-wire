import { tag } from './wave-tags.js';

export function listChunks(view) {
  if (view.byteLength < 12 || tag(view, 0) !== 'RIFF' || tag(view, 8) !== 'WAVE') throw Error('需要 RIFF/WAVE 音频');
  const end = 8 + view.getUint32(4, true);
  if (end < 12 || end > view.byteLength) throw Error('音频块记录不完整');
  const records = [];
  let offset = 12;
  while (offset + 8 <= end) {
    const length = view.getUint32(offset + 4, true);
    const name = tag(view, offset);
    const start = offset + 8;
    if (start + length + (length % 2) > end) throw Error('音频块越界');
    records.push({ name, start, length });
    offset = start + length + (length % 2);
  }
  if (offset !== end) throw Error('音频块记录不完整');
  return records;
}

export function chunks(view) {
  const result = new Map();
  for (const section of listChunks(view)) {
    if (result.has(section.name) && (section.name === 'fmt ' || section.name === 'data')) throw Error('音频含重复的格式块或数据块');
    result.set(section.name, { start: section.start, length: section.length });
  }
  return result;
}
