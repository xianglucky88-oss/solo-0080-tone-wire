import { centered } from './center.js';
import { decisionCache } from './decisions.js';
import { synchronize } from './sync.js';
import { receivePacket } from './packet-reader.js';
import { displayPayload } from './payload.js';
import { summarize } from './statistics.js';
import { RATE, SYMBOL } from './profile.js';
import { readWave } from './wave-read.js';

export function receive(buffer) {
  const samples = readWave(buffer);
  const at = decisionCache(centered(samples));
  const sync = synchronize(samples, at);
  if (!sync) return { status: 'no-leader', format: null, samples, windows: [], recoveredWindows: [],
    diagnostics: { rate: RATE, start: null, examined: 0, redundancy: null } };
  const packet = receivePacket(at, sync);
  // 整条录音必须完整覆盖到最后一个保护符号的窗；否则即便判位凑巧成功也按截断处理。
  const complete = packetCompletes(samples.length, packet);
  const status = packet.status === 'valid' && !complete ? 'truncated' : packet.status;
  const payload = status === 'valid' ? displayPayload(packet.bytes) : null;
  const { symbols = [], windows = [], crc = null, redundancy = null, format = null, length = null,
    stage = null, reason = null, complement = null } = packet;
  const recoveredWindows = redundancy ? redundancy.recovered.map(entry => entry.window) : [];
  return { status, format, length, samples, symbols, windows, recoveredWindows, payload,
    diagnostics: { rate: RATE, ...sync, ...summarize(symbols), crc, redundancy, complete, stage, reason, complement, windows } };
}
function packetCompletes(length, packet) {
  const windows = packet.windows ?? [];
  if (!windows.length) return false;
  return windows.every(window => window >= 0 && window + SYMBOL <= length);
}
