import { MAX_PAYLOAD } from './profile.js';
export function textBytes(text) {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length === 0 || bytes.length > MAX_PAYLOAD) throw Error(`正文需要 1–${MAX_PAYLOAD} 个 UTF-8 字节`);
  return bytes;
}
export function displayPayload(bytes) {
  try { return { text: new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bytes)), hex: hex(bytes) }; }
  catch { return { text: null, hex: hex(bytes) }; }
}
function hex(bytes) { return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join(' '); }
