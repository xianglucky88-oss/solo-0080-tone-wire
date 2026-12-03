export const byteBits = byte => Array.from({ length: 8 }, (_, index) => (byte >> (7 - index)) & 1);
export function readByte(bits) {
  if (bits.length !== 8) throw Error('字节位数不足');
  return bits.reduce((value, bit) => value * 2 + bit, 0);
}
