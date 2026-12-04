// 完整解释的裁决策略：按正文分组 CRC 干净解释，
// 多正文 -> 歧义；同正文 -> 取证据最强的一条。
export function groupAdmissible(annotated) {
  const groups = new Map();
  for (const item of annotated) {
    if (!item.admissible) continue;
    const key = item.bodyKey;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  for (const group of groups.values()) {
    group.sort((a, b) => b.candidate.score - a.candidate.score);
  }
  return groups;
}

// 从一组 CRC 完整解释中选择证据最强的正文键；无候选返回 null。
export function strongestBodyKey(groups) {
  let bestKey = null;
  let bestScore = -Infinity;
  for (const [key, items] of groups) {
    const score = items[0].candidate.score;
    if (score > bestScore) {
      bestScore = score;
      bestKey = key;
    }
  }
  return bestKey;
}
