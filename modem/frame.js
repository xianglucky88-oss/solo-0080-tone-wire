import { crc16 } from './crc.js';
import { byteBits } from './bits.js';
import { LEADER, GUARD, PARITY_BITS, MAX_PAYLOAD } from './profile.js';
import { bodyParity } from './redundancy.js';

export function packetBytes(payload) {
  if (payload.length < 1 || payload.length > MAX_PAYLOAD) throw Error('载荷长度超出范围');
  const crc = crc16([payload.length, ...payload]);
  return { packet: [payload.length, ...payload], crc, body: [...[payload.length, ...payload], crc >>> 8, crc & 255].flatMap(byteBits) };
}

export function frameLegacyBits(payload) {
  const { packet, crc } = packetBytes(payload);
  return [...LEADER, ...[...packet, crc >>> 8, crc & 255].flatMap(byteBits)];
}

// 新格式：前导 + 起始标识 + 长度 + 逐位反码 + 正文/校验编码区 + 十六位保护。
export function frameBits(payload, { guarded = true } = {}) {
  if (!guarded) return frameLegacyBits(payload);
  const { body } = packetBytes(payload);
  const parity = bodyParity(body);
  if (parity.length !== PARITY_BITS) throw Error('冗余位数不符');
  return [...LEADER, ...GUARD, ...byteBits(payload.length), ...byteBits(payload.length ^ 0xff), ...body, ...parity];
}
