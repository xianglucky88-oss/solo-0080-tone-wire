import { crc16 } from './crc.js';
import { byteBits } from './bits.js';
import { LEADER, MAX_PAYLOAD } from './profile.js';
export function frameBits(payload) {
  if (payload.length < 1 || payload.length > MAX_PAYLOAD) throw Error('载荷长度超出范围');
  const packet = [payload.length, ...payload];
  const crc = crc16(packet);
  return [...LEADER, ...[...packet, crc >>> 8, crc & 255].flatMap(byteBits)];
}
