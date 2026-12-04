export const RATE = 8000;
export const SYMBOL = 80;
export const TONES = [1200, 2200];
export const MAX_PAYLOAD = 120;
export const LEADER = [1,0,1,0,1,0,1,0, 1,1,0,1,0,0,1,1];
// 旧短信的长度字节只可能是 1–120，因此首位必为 0；本标识首位为 1，
// 旧格式该位置的符号不可能与它相同，二者不会混淆。
export const GUARD = [1,1,1,0, 0,1,0,1, 0,1,1,0, 1,0,1,1];
export const PARITY_BITS = 16;
export const MAX_RECORDING = RATE * 14;
