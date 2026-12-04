// 统计真正检查过的前缀符号：单路支持、共同支持、冲突与各类失败原因。
export function summarize(symbols) {
  const read = symbols.filter(Boolean);
  const countBy = predicate => read.filter(predicate).length;
  return {
    examined: read.length,
    reliable: countBy(symbol => symbol.reliable),
    singleSupport: countBy(symbol => symbol.reliable && symbol.support !== 'both'),
    jointSupport: countBy(symbol => symbol.reliable && symbol.support === 'both'),
    conflicts: countBy(symbol => symbol.reason === 'conflict'),
    missing: countBy(symbol => symbol.reason === 'missing'),
    silence: countBy(symbol => symbol.reason === 'silence'),
    noCarrier: countBy(symbol => symbol.reason === 'no-carrier'),
    weak: countBy(symbol => symbol.reason === 'weak'),
    dualWeak: countBy(symbol => symbol.reason === 'dual-weak'),
    meanConfidence: read.length
      ? read.reduce((sum, symbol) => sum + (symbol.left.confidence ?? 0), 0) / read.length
      : null
  };
}
