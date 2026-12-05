// 整卷抄录的核对录音构造器（仅用于演示与 tools/reel-check.js 核对）。
//
// 一卷 8 kHz/16bit 单声道 PCM，拆成两个完整 data 块写入同一个 WAV，
// 接缝故意落在 P0 报文某个符号的正中间。卷内按录制顺序布置：
//   P0  跨块报文（接缝穿过其第 100 个符号）
//   X   前导与长度均合规、整帧可读但 CRC 失败的假报文
//   P1/P2 正文完全相同、首尾相接的两条报文（同文记两笔）
//   L   CRC 通过的长报文，其正文比特流中内嵌一条正文不同且 CRC 也通过的短报文 S
// L 与 S 的占用区间交叠（S 包含在 L 内），构成最大切分的两种竞争解释。
import { frameBits } from '../modem/frame.js';
import { modulate } from '../modem/oscillator.js';
import { crc16 } from '../modem/crc.js';
import { writeReelWave } from '../modem/wave-reel-write.js';
import { SYMBOL } from '../modem/profile.js';

const textBytes = text => Array.from(new TextEncoder().encode(text));

export const REEL_FIXTURE = Object.freeze({
  leadSilence: 200,
  p0Text: '跨块复核 01',
  p0Start: 200,
  p0PayloadBytes: 15,
  p0Symbols: 160,
  seamSymbol: 100,
  xStart: 13300,
  xText: '坏校验前导',
  xPayloadBytes: 15,
  p1Start: 26300,
  sameText: '连续同文 OK',
  samePayloadBytes: 15,
  p2Start: 39100,
  lStart: 52200,
  lPayloadBytes: 40,
  embedAt: 4,
  sText: 'SHORT-7',
  sPayloadBytes: 7,
  totalSamples: 81200
});

function frameSamples(payload, options = {}) {
  const bits = frameBits(payload);
  if (options.corruptLastBit) bits[bits.length - 1] = 1 - bits[bits.length - 1];
  return modulate(bits, 0.65);
}

export function buildReelFixture() {
  const f = REEL_FIXTURE;
  const c0 = textBytes(f.p0Text);
  const xPayload = textBytes(f.xText);
  const same = textBytes(f.sameText);
  const sBody = textBytes(f.sText);
  const sCrc = crc16([sBody.length, ...sBody]);
  // 短报文完整比特流对应的字节：前导恰为 0xAA 0xD3，随后长度/正文/CRC。
  const sFrameBytes = [0xaa, 0xd3, sBody.length, ...sBody, (sCrc >>> 8) & 255, sCrc & 255];

  const lPayload = new Array(f.lPayloadBytes).fill(0x4c);
  sFrameBytes.forEach((byte, index) => { lPayload[f.embedAt + index] = byte; });

  const p0 = frameSamples(c0);
  const x = frameSamples(xPayload, { corruptLastBit: true });
  const p1 = frameSamples(same);
  const p2 = frameSamples(same);
  const l = frameSamples(lPayload);

  const p0End = f.p0Start + p0.length;
  const seam = f.p0Start + f.seamSymbol * SYMBOL + SYMBOL / 2;
  const xEnd = f.xStart + x.length;
  const p1End = f.p1Start + p1.length;
  const p2End = f.p2Start + p2.length;
  const lEnd = f.lStart + l.length;
  // L 帧符号布局：16 个前导符号 + 8 个长度字节符号，之后载荷每字节 8 符号。
  // 内嵌 S 的前导是 L 载荷第 embedAt 字节的最高位，故起点符号偏移 = 24 + 8*embedAt。
  const sStart = f.lStart + (16 + 8 + f.embedAt * 8) * SYMBOL;
  const sSymbols = 16 + 8 * (sBody.length + 3);
  const sEnd = sStart + sSymbols * SYMBOL;

  const master = new Float32Array(f.totalSamples);
  const place = (samples, start) => {
    if (start < 0 || start + samples.length > master.length) throw Error('核对录音布局越界');
    master.set(samples, start);
  };
  place(p0, f.p0Start);
  place(x, f.xStart);
  place(p1, f.p1Start);
  place(p2, f.p2Start);
  place(l, f.lStart);

  // 接缝落在 P0 第 100 个符号窗的正中央 [start+8000, start+8080) 的中点 +40。
  const seamSymbolWindow = [f.p0Start + f.seamSymbol * SYMBOL, f.p0Start + (f.seamSymbol + 1) * SYMBOL];
  if (!(seamSymbolWindow[0] < seam && seam < seamSymbolWindow[1])) throw Error('接缝不在符号中间');

  const blockSamples = [master.subarray(0, seam), master.subarray(seam)];
  const wave = writeReelWave(blockSamples);

  return {
    wave,
    master,
    blockSamples: blockSamples.map(block => new Float32Array(block)),
    seam,
    seamSymbolWindow,
    sFrameBytes,
    lPayload,
    truth: {
      blocks: [
        { index: 0, offset: 0, sampleCount: seam, byteLength: seam * 2 },
        { index: 1, offset: seam, sampleCount: f.totalSamples - seam, byteLength: (f.totalSamples - seam) * 2 }
      ],
      messages: {
        P0: { id: 'P0', start: f.p0Start, end: p0End, text: f.p0Text, bytes: c0, crossesSeam: true },
        X: { id: 'X', start: f.xStart, end: xEnd, text: f.xText, bytes: xPayload, status: 'bad-crc', lengthCompliant: true },
        P1: { id: 'P1', start: f.p1Start, end: p1End, text: f.sameText, bytes: same },
        P2: { id: 'P2', start: f.p2Start, end: p2End, text: f.sameText, bytes: same, touches: 'P1' },
        L: { id: 'L', start: f.lStart, end: lEnd, text: null, bytes: lPayload },
        S: { id: 'S', start: sStart, end: sEnd, text: f.sText, bytes: sBody, nestedIn: 'L' }
      },
      expected: {
        totalSamples: f.totalSamples,
        blockCount: 2,
        maxCount: 4,
        segmentationCount: 2,
        modes: ['disputed'],
        unanimousIds: ['P0', 'P1', 'P2'],
        branchBodyOrders: [
          [f.p0Text, f.sameText, f.sameText, 'L-binary-40'],
          [f.p0Text, f.sameText, f.sameText, f.sText]
        ],
        disputedOptions: [
          { id: 'L', start: f.lStart, end: lEnd },
          { id: 'S', start: sStart, end: sEnd }
        ]
      }
    }
  };
}
