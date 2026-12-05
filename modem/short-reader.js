import { LEADER, MAX_PAYLOAD, SYMBOL } from './profile.js';
import { bitsToCode, decodeCodeword, inspectShortFrame, SHORT_BLOCK, SHORT_ID_BIT } from './short-code.js';

// 新格式接收路径。输入 at(startSample) 是对某个 80 样点符号窗的实际判决
// （modem/decision.js，来自真实录音采样），sync 为样点级前导起点。
//
// 裁决顺序严格遵守题目要求：
//   1. 逐符号读取“实际符号串”（含截断/低置信度诊断）；
//   2. 先检查实际符号串整体合法性（含前导尾部的连音长度、识别位、受限码字）；
//   3. 合法性通过后才处理长度、正文；
//   4. 最后按恢复的原始数据重算原 CRC-16。
// 任一环节失败都返回新格式自己的失败状态，绝不回退解释成旧格式短信。

function readGroup(at, regionBase, groupIndex, symbols) {
  const bits = [];
  for (let offset = 0; offset < SHORT_BLOCK; offset++) {
    const sampleStart = regionBase + (groupIndex * SHORT_BLOCK + offset) * SYMBOL;
    const decision = at(sampleStart);
    if (!decision) return { issue: 'truncated', bits: null };
    symbols.push(decision);
    if (!decision.reliable) return { issue: 'uncertain', bits: null };
    bits.push(decision.bit);
  }
  return { bits };
}

export function receiveShortPacket(at, sync) {
  const regionBase = sync.start + LEADER.length * SYMBOL;
  const symbols = [];

  // 第一个码字的首符号就是新格式识别位（分流时已读过一次，这里取缓存判决）。
  const firstGroup = readGroup(at, regionBase, 0, symbols);
  if (firstGroup.issue) return { status: firstGroup.issue, symbols };
  if (firstGroup.bits[0] !== SHORT_ID_BIT) {
    return { status: 'illegal-frame', reason: 'id', symbols };
  }

  // 先解出长度仅用于确定后续读取范围；长度要等整体合法性闸门通过后才被采纳。
  const firstLength = decodeCodeword(bitsToCode(firstGroup.bits));
  if (firstLength === null) return { status: 'illegal-frame', reason: 'codeword', symbols };
  if (firstLength < 1 || firstLength > MAX_PAYLOAD) {
    return { status: 'invalid-length', symbols, reason: 'length-field', length: firstLength };
  }

  const groupCount = firstLength + 3; // 长度字节 + 正文 + CRC 两字节
  const regionBits = [...firstGroup.bits];
  for (let group = 1; group < groupCount; group++) {
    const result = readGroup(at, regionBase, group, symbols);
    if (result.issue) return { status: result.issue, symbols };
    regionBits.push(...result.bits);
  }

  // 前导 16 符号也取自实际判决（同步已确认其与固定 LEADER 一致），
  // 连音检查必须把前导尾部计入。
  const leaderBits = LEADER.map((_, index) => {
    const decision = at(sync.start + index * SYMBOL);
    return decision ? decision.bit : LEADER[index];
  });
  const actualBits = [...leaderBits, ...regionBits];

  const inspected = inspectShortFrame(actualBits);
  if (!inspected.legal) {
    return {
      status: 'illegal-frame',
      reason: inspected.stage,
      run: inspected.run ?? null,
      symbols,
      format: 'short'
    };
  }

  const { payload, crc } = inspected;
  if (!inspected.crcOk) {
    return { status: 'bad-crc', bytes: Array.from(payload), symbols, crc, format: 'short' };
  }
  return {
    status: 'valid',
    bytes: Array.from(payload),
    symbols,
    crc,
    format: 'short'
  };
}
