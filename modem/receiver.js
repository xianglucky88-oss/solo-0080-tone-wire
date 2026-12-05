import { readWave } from './wave-read.js';
import { centered } from './center.js';
import { decisionCache } from './decisions.js';
import { synchronize } from './sync.js';
import { receivePacket } from './packet-reader.js';
import { displayPayload } from './payload.js';
import { summarize } from './statistics.js';
import { RATE } from './profile.js';
export function receive(buffer) {
  const samples = readWave(buffer);
  const at = decisionCache(centered(samples));
  const sync = synchronize(samples, at);
  if (!sync) return { status: 'no-leader', samples, format: 'unknown', diagnostics: { rate: RATE, start: null, examined: 0 } };
  const { status, symbols, bytes, crc, format = 'old', reason = null, run = null } = receivePacket(at, sync);
  return {
    status,
    samples,
    symbols,
    format,
    payload: status === 'valid' ? displayPayload(bytes) : null,
    diagnostics: {
      rate: RATE,
      ...sync,
      ...summarize(symbols),
      crc,
      format,
      reason,
      run
    }
  };
}
