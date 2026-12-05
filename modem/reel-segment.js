// 整卷切分：候选是“前导到 CRC 末端全部有效”的报文，每条带实际起点与占用区间。
// 一套切分是按实际起点排序、区间两两不交叠（首尾相接允许）的候选集合。
// 先取条数最多的切分；条数相同的切分再按正文序列/起点序列裁决或进入争议分支。

export function intervalsOverlap(a, b) {
  return a.start < b.end && b.start < a.end;
}

function byStart(a, b) {
  return a.start - b.start || a.end - b.end || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

// 枚举全部“条数最多”的可行切分。区间按末端排序后做区间调度 DP，
// 再沿 DP 回溯所有最优集合；返回的每套切分都按实际起点排序。
export function enumerateMaximumSegmentations(messages, cap = 20000) {
  if (messages.length === 0) return { segmentations: [[]], capped: false };
  const ordered = [...messages].sort((a, b) => a.end - b.end || a.start - b.start || (a.id < b.id ? -1 : 1));
  const count = ordered.length;
  const ends = ordered.map(message => message.end);
  const previous = ordered.map((message, index) => {
    let low = 0, high = index - 1, answer = -1;
    while (low <= high) {
      const middle = (low + high) >> 1;
      if (ends[middle] <= message.start) { answer = middle; low = middle + 1; }
      else high = middle - 1;
    }
    return answer;
  });
  const dp = new Array(count);
  for (let index = 0; index < count; index++) {
    const take = 1 + (previous[index] >= 0 ? dp[previous[index]] : 0);
    const skip = index > 0 ? dp[index - 1] : 0;
    dp[index] = Math.max(take, skip);
  }
  const bestCount = dp[count - 1];
  const sets = [];
  let capped = false;

  function recurse(index, need, chosen) {
    if (sets.length >= cap) { capped = true; return; }
    if (need === 0) { sets.push(chosen.slice()); return; }
    if (index < 0 || dp[index] !== need) return;
    if (index > 0 && dp[index - 1] === need) recurse(index - 1, need, chosen);
    const predecessor = previous[index];
    const takeCount = 1 + (predecessor >= 0 ? dp[predecessor] : 0);
    if (takeCount === need) {
      const nextChosen = [...chosen, ordered[index]];
      if (need - 1 === 0) sets.push(nextChosen);
      else recurse(predecessor, need - 1, nextChosen);
    }
  }
  recurse(count - 1, bestCount, []);

  const segmentations = sets.map(set => set.slice().sort(byStart));
  return { segmentations, capped };
}

function bodySequenceKey(segmentation) {
  return segmentation.messages.map(message => message.bodyHex).join('\u0001');
}

function compareStartSequences(a, b) {
  const length = Math.min(a.length, b.length);
  for (let index = 0; index < length; index++) {
    if (a[index] !== b[index]) return a[index] - b[index];
  }
  return a.length - b.length;
}

// 争议候选按占用区间的交叠关系连通成组（如长报文内嵌短报文）。
function overlapComponents(messages) {
  const remaining = new Set(messages.map(message => message.id));
  const components = [];
  while (remaining.size > 0) {
    const firstId = remaining.values().next().value;
    const first = messages.find(message => message.id === firstId);
    remaining.delete(firstId);
    const component = [first];
    const queue = [first];
    while (queue.length > 0) {
      const current = queue.shift();
      for (const candidate of messages) {
        if (remaining.has(candidate.id) && intervalsOverlap(current, candidate)) {
          remaining.delete(candidate.id);
          component.push(candidate);
          queue.push(candidate);
        }
      }
    }
    components.push(component.sort(byStart));
  }
  return components;
}

export function analyzeSegmentations(messages) {
  const { segmentations: raw, capped } = enumerateMaximumSegmentations(messages);
  const segmentations = raw.map((set, index) => ({
    index,
    ids: set.map(message => message.id),
    starts: set.map(message => message.start),
    messages: set
  }));
  const maxCount = segmentations[0]?.messages.length ?? 0;
  const referenceKey = segmentations[0] ? bodySequenceKey(segmentations[0]) : '';
  const bodiesAllSame = segmentations.every(segmentation => bodySequenceKey(segmentation) === referenceKey);

  if (bodiesAllSame) {
    let chosen = segmentations[0];
    for (const segmentation of segmentations) {
      if (compareStartSequences(segmentation.starts, chosen.starts) < 0) chosen = segmentation;
    }
    return {
      mode: 'earliest-start',
      maxCount,
      segmentationCount: segmentations.length,
      enumerationCapped: capped,
      segmentations,
      chosenIndex: chosen.index,
      received: chosen.messages,
      commonPrefixIds: chosen.ids,
      commonSuffixIds: [],
      disputeGroups: [],
      branches: null
    };
  }

  const idSets = segmentations.map(segmentation => new Set(segmentation.ids));
  const unanimousIds = new Set(
    messages.filter(message => idSets.every(set => set.has(message.id))).map(message => message.id)
  );
  const received = messages.filter(message => unanimousIds.has(message.id)).sort(byStart);
  const contested = messages.filter(message => !unanimousIds.has(message.id));

  const length = segmentations[0]?.ids.length ?? 0;
  let commonPrefix = 0;
  while (commonPrefix < length && segmentations.every(s => s.ids[commonPrefix] === segmentations[0].ids[commonPrefix])) {
    commonPrefix++;
  }
  let commonSuffix = 0;
  while (commonSuffix < length - commonPrefix &&
         segmentations.every(s => s.ids[length - 1 - commonSuffix] === segmentations[0].ids[length - 1 - commonSuffix])) {
    commonSuffix++;
  }

  const byId = new Map(messages.map(message => [message.id, message]));
  const disputeGroups = overlapComponents(contested).map((component, groupIndex) => ({
    groupId: `D${groupIndex + 1}`,
    range: { start: Math.min(...component.map(m => m.start)), end: Math.max(...component.map(m => m.end)) },
    options: component.map(message => ({
      id: message.id,
      start: message.start,
      end: message.end,
      bodyHex: message.bodyHex,
      text: message.text ?? null,
      appearsIn: segmentations.filter(s => s.ids.includes(message.id)).map(s => s.index)
    }))
  }));

  const branches = [{
    commonPrefixIds: segmentations[0].ids.slice(0, commonPrefix),
    commonSuffixIds: segmentations[0].ids.slice(length - commonSuffix),
    alternatives: segmentations.map(segmentation => ({
      segmentationIndex: segmentation.index,
      orderedBodyHex: segmentation.messages.map(message => message.bodyHex),
      middle: segmentation.ids.slice(commonPrefix, length - commonSuffix).map(id => byId.get(id))
    }))
  }];

  return {
    mode: 'disputed',
    maxCount,
    segmentationCount: segmentations.length,
    enumerationCapped: capped,
    segmentations,
    chosenIndex: null,
    received,
    commonPrefixIds: segmentations[0].ids.slice(0, commonPrefix),
    commonSuffixIds: segmentations[0].ids.slice(length - commonSuffix),
    disputeGroups,
    branches
  };
}
