export const RATE = 8000;
export const SYMBOL = 80;
export const TONES = [1200, 2200];
export const MAX_PAYLOAD = 120;
export const LEADER = [1,0,1,0,1,0,1,0, 1,1,0,1,0,0,1,1];
export const MAX_RECORDING = RATE * 14;

// 双路模式：甲路沿用原 1200/2200 Hz，乙路使用 1600/2600 Hz，各自标称峰值 0.4
export const CHANNELS = [
  { id: 'A', label: '甲路', tones: [1200, 2200], gain: 0.4 },
  { id: 'B', label: '乙路', tones: [1600, 2600], gain: 0.4 }
];
export const DUAL_GAIN = 0.4;
