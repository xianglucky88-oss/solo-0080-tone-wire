import { centered } from './center.js';
import { decisionCache } from './decisions.js';
import { basis } from './quadrature.js';
import { findLeaders } from './sync-dual.js';
import { readSoftFrame } from './frame-reader-soft.js';
import { summarize } from './statistics.js';
import { RATE, SYMBOL, CHANNELS } from './profile.js';
import { readWave } from './wave-read.js';

function analyzeChannel(samples, profile) {
  const lookupBasis = basis(profile.tones);
  const at = decisionCache(samples, lookupBasis);
  const leaders = findLeaders(samples, at, profile.tones);
  const frames = leaders.map(leader => {
    const result = readSoftFrame(samples, leader.start, profile.tones);
    return {
      channel: profile.id,
      start: leader.start,
      end: result.end,
      grid: leader.start % SYMBOL,
      status: result.status,
      payload: result.payload ?? null,
      crc: result.crc ?? null,
      statistics: summarize(result.symbols)
    };
  });
  return { id: profile.id, label: profile.label, frames };
}

// 只有前导、长度、UTF-8 与校验全部有效的帧才参与交付归属
function deliverableFrames(frames) {
  return frames.filter(frame => frame.status === 'valid' && frame.payload?.text != null);
}

function assignDelivery(channel) {
  const valid = deliverableFrames(channel.frames);
  const grids = new Set(valid.map(frame => frame.grid));
  let withhold = null;
  let delivered = valid;
  if (grids.size > 1) {
    // 有效帧跨了不同的 80 样点格，显示格有歧义，本路暂扣交付
    withhold = 'grid-ambiguous';
    delivered = [];
  } else if (valid.length > 1) {
    // 同一格里一路有两条有效帧，只暂扣这一路
    withhold = 'duplicate-frame';
    delivered = [];
  }
  return { ...channel, valid, delivered, withhold };
}

export function receiveDual(buffer) {
  const samples = centered(readWave(buffer));
  const channels = CHANNELS.map(profile => assignDelivery(analyzeChannel(samples, profile)));
  return {
    mode: 'dual',
    samples,
    channels: Object.fromEntries(channels.map(channel => [channel.id, {
      label: channel.label,
      withhold: channel.withhold,
      delivered: channel.delivered.map(frame => ({
        start: frame.start,
        end: frame.end,
        grid: frame.grid,
        payload: frame.payload
      }))
    }])),
    diagnostics: {
      rate: RATE,
      channels: Object.fromEntries(channels.map(channel => [channel.id, {
        withhold: channel.withhold,
        frames: channel.frames.map(frame => ({
          start: frame.start,
          end: frame.end,
          grid: frame.grid,
          status: frame.status,
          payload: frame.payload,
          crc: frame.crc,
          examined: frame.statistics.examined,
          reliable: frame.statistics.reliable,
          meanConfidence: frame.statistics.meanConfidence
        }))
      }]))
    }
  };
}
