// 十六路交错奇偶：正文与校验的每一位按位置进入 16 条独立校射线，
// 每条线一个奇偶位。连续至多 16 个符号的遮挡在每条线上至多留下一个失位，
// 因此可唯一恢复；保证范围（连续 8 个符号）由此覆盖，且可靠位永不改动。
export const REDUNDANCY_LANES = 16;

export function bodyParity(bits) {
  const parity = new Uint8Array(REDUNDANCY_LANES);
  for (let index = 0; index < bits.length; index++) {
    if (bits[index]) parity[index % REDUNDANCY_LANES] ^= 1;
  }
  return Array.from(parity);
}

// symbols 与 paritySymbols 都是判位结果，unreliable 即失位（擦除位置已知）。
// 只有每条校射线至多一个失位且奇偶位可靠时，解才唯一。
export function recoverBody(symbols, paritySymbols) {
  const lanes = Array.from({ length: REDUNDANCY_LANES }, () => ({ known: 0, erased: [] }));
  for (let index = 0; index < symbols.length; index++) {
    const symbol = symbols[index];
    const lane = lanes[index % REDUNDANCY_LANES];
    if (symbol.reliable) lane.known ^= symbol.bit;
    else lane.erased.push(index);
  }
  const bits = symbols.map(symbol => (symbol.reliable ? symbol.bit : 0));
  const recovered = [], conflicts = [], ambiguous = [];
  for (let laneIndex = 0; laneIndex < REDUNDANCY_LANES; laneIndex++) {
    const lane = lanes[laneIndex];
    const parity = paritySymbols[laneIndex];
    const parityKnown = parity?.reliable;
    if (lane.erased.length === 0) {
      if (parityKnown && parity.bit !== lane.known) conflicts.push({ lane: laneIndex, indices: [] });
    } else if (lane.erased.length === 1) {
      if (parityKnown) {
        const index = lane.erased[0];
        bits[index] = lane.known ^ parity.bit;
        recovered.push(index);
      } else {
        ambiguous.push({ lane: laneIndex, indices: lane.erased });
      }
    } else {
      ambiguous.push({ lane: laneIndex, indices: lane.erased });
    }
  }
  recovered.sort((a, b) => a - b);
  const status = conflicts.length ? 'conflict' : ambiguous.length ? 'ambiguous' : 'ok';
  return { status, bits, recovered, conflicts, ambiguous };
}
