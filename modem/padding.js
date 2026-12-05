import { RATE, MAX_RECORDING } from './profile.js';
export function pad(samples, lead = 180, tail = 120) {
  if (![lead, tail].every(value => Number.isInteger(value) && value >= 0 && value <= 2 * RATE)) throw Error('静音样本数超出范围');
  const result = new Float32Array(lead + samples.length + tail);
  result.set(samples, lead);
  return result;
}

// 生成侧的 14 秒预算（收端 pcm-samples.js 同样以 RATE*14 为硬上限）。
// 前置静音按请求样点数原样保留；总时长超限时只压缩尾部静音到“还能留下的最大值”；
// 若连完整帧加前置静音都放不下，则返回不可行，由调用方清楚说明并拒绝生成。
export function fitPadding({ lead, requestedTail, frameSamples, limit = MAX_RECORDING }) {
  if (!Number.isInteger(lead) || lead < 0 || lead > 2 * RATE) {
    throw Error(`前置静音样本数超出范围（0–${2 * RATE}）`);
  }
  if (!Number.isInteger(requestedTail) || requestedTail < 0 || requestedTail > 2 * RATE) {
    throw Error(`尾部静音样本数超出范围（0–${2 * RATE}）`);
  }
  if (!Number.isInteger(frameSamples) || frameSamples < 0) throw Error('帧样点数不正确');

  const frameWithLead = lead + frameSamples;
  if (frameWithLead > limit) {
    const seconds = value => (value / RATE).toFixed(2);
    throw Error(
      `完整帧加前置静音共 ${frameWithLead} 样点（${seconds(frameWithLead)} 秒），` +
      `已超过收端 14 秒上限 ${limit} 样点（14.00 秒）；前置静音 ${lead} 样点须原样保留，` +
      `没有可压缩的尾部静音空间，拒绝生成。请缩短正文、改用短格式或减小前置静音。`
    );
  }

  const maxTail = limit - frameWithLead;
  const tail = Math.min(requestedTail, maxTail);
  return {
    lead,
    tail,
    requestedTail,
    maxTail,
    shrunk: tail < requestedTail,
    overflow: lead + frameSamples + requestedTail > limit,
    limit
  };
}
