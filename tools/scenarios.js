import { transmit } from '../modem/source.js';
import { receive } from '../modem/receiver.js';
import { frameBits } from '../modem/frame.js';
import { textBytes } from '../modem/payload.js';
import { modulate } from '../modem/oscillator.js';
import { pad } from '../modem/padding.js';
import { writeWave } from '../modem/wave-write.js';
import { readWave } from '../modem/wave-read.js';
import { transcribeReel } from '../modem/reel.js';
import { buildReelFixture } from './reel-tape.js';
const input = '水位复核 04';
const generated = () => transmit(input, { lead: 213 });
function decode(wave) { const { status, payload, diagnostics } = receive(wave); return { status, payload, diagnostics }; }
export const scenarios = {
  bits() { const bits = frameBits(textBytes(input)); return { leader: bits.slice(0, 16), symbols: bits.length }; },
  oscillator() { const { samples } = generated(); return { length: samples.length, peak: samples.reduce((m, x) => Math.max(m, Math.abs(x)), 0) }; },
  wave() { const clip = generated(); return { bytes: clip.wave.byteLength, decodedFrames: readWave(clip.wave).length }; },
  offset() { return decode(writeWave(generated().samples.map(x => x * .7 + .22))); },
  sync() { return decode(generated().wave); },
  silence() { return decode(writeWave(new Float32Array(4000))); },
  truncated() { return decode(writeWave(generated().samples.slice(0, -820))); },
  checksum() { const { bits } = generated(); bits[30] = 1 - bits[30]; return decode(writeWave(pad(modulate(bits)))); },
  uncertain() { const clip = generated(); clip.samples.fill(0, 213 + 25 * 80, 213 + 26 * 80); return decode(writeWave(clip.samples)); },
  diagnostic() { return decode(generated().wave); },
  reel() {
    const fixture = buildReelFixture();
    const report = transcribeReel(fixture.wave);
    return {
      tape: {
        totalSamples: report.audio.totalSamples,
        durationSeconds: report.audio.durationSeconds,
        blocks: report.audio.blocks,
        seams: report.audio.seams
      },
      scan: { clusters: report.scan.clusterCount, rawLeaderHits: report.scan.rawLeaderHits },
      candidates: report.candidates.map(c => ({
        start: c.start, end: c.end, status: c.status, text: c.text,
        crc: c.crc, location: c.location.spans
      })),
      segmentation: {
        mode: report.segmentation.mode,
        maxCount: report.segmentation.maxCount,
        segmentationCount: report.segmentation.segmentationCount,
        received: report.received.map(m => ({ start: m.start, end: m.end, text: m.text, bodyHex: m.bodyHex })),
        disputeGroups: report.segmentation.disputeGroups,
        alternatives: report.segmentation.branches?.[0]?.alternatives.map(alt => ({
          order: alt.orderedBodyHex,
          starts: alt.middle.map(m => m.start)
        })) ?? null
      }
    };
  }
};
