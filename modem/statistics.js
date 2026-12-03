export function summarize(symbols) {
  const read = symbols.filter(Boolean);
  return { examined: read.length, reliable: read.filter(symbol => symbol.reliable).length,
    meanConfidence: read.length ? read.reduce((sum, symbol) => sum + symbol.confidence, 0) / read.length : null };
}
