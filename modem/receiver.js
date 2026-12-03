import { centered } from './center.js';
import { decisionCache } from './decisions.js';
import { synchronize } from './sync.js';
import { receivePacket } from './packet-reader.js';
import { displayPayload } from './payload.js';
import { summarize } from './statistics.js';
import { RATE } from './profile.js';
import { readWave } from './wave-read.js';
export function receive(buffer) {
  const samples = readWave(buffer);
  const at = decisionCache(centered(samples));
  const sync = synchronize(samples, at);
  if (!sync) return { status: 'no-leader', samples, diagnostics: { rate: RATE, start: null, examined: 0 } };
  const { status, symbols, bytes, crc } = receivePacket(at, sync);
  return { status, samples, symbols, payload: status === 'valid' ? displayPayload(bytes) : null,
    diagnostics: { rate: RATE, ...sync, ...summarize(symbols), crc } };
}
