import { statusLabel } from './status.js';

function node(name, className, text) {
  const element = document.createElement(name);
  if (className) element.className = className;
  if (text !== undefined && text !== null) element.textContent = text;
  return element;
}

function spacedHex(compact) {
  return compact ? compact.match(/.{2}/g).join(' ') : '';
}

function locationText(location) {
  if (!location?.spans?.length) return '坐标不可用';
  return location.spans.map(span => `块 ${span.block + 1} 内样点 ${span.inBlockStart}–${span.inBlockEnd}（${span.samples} 样点）`).join('；');
}

function coordinateLine(candidate) {
  const end = candidate.end ?? candidate.examinedEnd;
  return `绝对连续样点 [${candidate.start}, ${end})${candidate.end ? '' : '（读至此处）'} · ${locationText(candidate.location)}`;
}

function bodyBlock(candidate) {
  const wrap = node('div', 'body-block');
  if (candidate.text != null) wrap.appendChild(node('div', 'body-text', candidate.text));
  const hex = candidate.body?.hex ?? spacedHex(candidate.bodyHex);
  if (hex) wrap.appendChild(node('code', 'body-hex', hex));
  if (!candidate.bodyHex) wrap.appendChild(node('span', 'muted', '没有可交付正文'));
  return wrap;
}

function crcBadge(candidate) {
  if (!candidate.crc) return null;
  const ok = candidate.crc.expected === candidate.crc.actual;
  return node('span', `badge crc ${ok ? 'ok' : 'bad'}`,
    `CRC ${candidate.crc.actual.toString(16).padStart(4, '0')}/${candidate.crc.expected.toString(16).padStart(4, '0')}${ok ? ' ✓' : ' ✗'}`);
}

function metaLine(candidate) {
  const parts = [];
  const d = candidate.diagnostics;
  if (d?.examined) parts.push(`可靠符号 ${d.reliable}/${d.examined}`);
  if (candidate.leaderScore != null) parts.push(`前导评分 ${candidate.leaderScore.toFixed(3)}`);
  parts.push(`前导命中样点 ${candidate.leaderRange[0]}–${candidate.leaderRange[1]}`);
  return node('div', 'meta-line', parts.join(' · '));
}

function messageCard(candidate, ordinal, tone) {
  const card = node('article', `message-card ${tone ?? ''}`);
  const header = node('div', 'card-header');
  header.appendChild(node('span', 'card-title', ordinal ? `报文 ${ordinal}` : candidate.id));
  header.appendChild(node('span', `badge status-${candidate.status}`, statusLabel[candidate.status] ?? candidate.status));
  const crc = crcBadge(candidate);
  if (crc) header.appendChild(crc);
  card.appendChild(header);
  card.appendChild(node('div', 'coord-line', coordinateLine(candidate)));
  card.appendChild(bodyBlock(candidate));
  card.appendChild(metaLine(candidate));
  return card;
}

function commonStrip(title, ids, report) {
  const strip = node('div', 'common-strip');
  strip.appendChild(node('span', 'strip-title', title));
  const chips = node('div', 'chip-row');
  const byId = new Map(report.candidates.map(candidate => [candidate.id, candidate]));
  for (const id of ids) {
    const candidate = byId.get(id);
    if (!candidate) continue;
    chips.appendChild(node('span', 'body-chip', `${candidate.start} · ${candidate.text ?? spacedHex(candidate.bodyHex).slice(0, 23)}`));
  }
  strip.appendChild(chips);
  return strip;
}

function renderDispute(report) {
  const seg = report.segmentation;
  const box = node('div', 'dispute-box');
  box.appendChild(node('h3', null,
    `争议裁决：${seg.segmentationCount} 套切分都有 ${seg.maxCount} 条报文，但正文序列不同`));
  box.appendChild(node('p', 'hint-line',
    '仅在每套最大切分中正文与占用区间都相同的报文计入“确认收到”；下列区间存在多种可能解释，按分支保留全部顺序。'));

  for (const group of seg.disputeGroups) {
    const groupBox = node('div', 'dispute-group');
    groupBox.appendChild(node('h4', null,
      `争议样点区间 [${group.range.start}, ${group.range.end})（按原数据块/块内样点核对见各选项坐标）`));
    const options = node('div', 'option-list');
    for (const option of group.options) {
      const candidate = report.candidates.find(item => item.id === option.id);
      options.appendChild(messageCard(candidate, null, 'disputed-option'));
    }
    groupBox.appendChild(options);
    box.appendChild(groupBox);
  }

  const tree = node('div', 'branch-tree');
  tree.appendChild(commonStrip('共同前段（每套切分一致）', seg.commonPrefixIds, report));
  for (const segmentation of seg.segmentations) {
    const row = node('div', 'branch-row');
    row.appendChild(node('div', 'branch-label', `分支 ${segmentation.index + 1} · 起点序列 [${segmentation.starts.join(', ')}]`));
    const order = node('ol', 'branch-order');
    const contestedIds = new Set(seg.disputeGroups.flatMap(group => group.options.map(option => option.id)));
    segmentation.messages.forEach((candidate, index) => {
      const item = node('li', `branch-item ${contestedIds.has(candidate.id) ? 'is-disputed' : 'is-common'}`);
      item.appendChild(node('div', 'branch-item-head', `#${index + 1} 绝对样点 [${candidate.start}, ${candidate.end}) · ${candidate.id}`));
      item.appendChild(node('div', 'branch-body', candidate.text ?? `二进制 ${spacedHex(candidate.bodyHex)}`));
      item.appendChild(node('div', 'coord-line', locationText(candidate.location)));
      order.appendChild(item);
    });
    row.appendChild(order);
    tree.appendChild(row);
  }
  if (seg.commonSuffixIds.length) tree.appendChild(commonStrip('共同后段（每套切分一致）', seg.commonSuffixIds, report));
  box.appendChild(tree);
  return box;
}

function renderRejected(rejected) {
  const box = node('details', 'rejected-box');
  box.open = true;
  box.appendChild(node('summary', null, `未参加切分的前导/帧候选（${rejected.length}）：长度不合规、截断、低置信或校验失败`));
  const list = node('div', 'rejected-list');
  for (const candidate of rejected) {
    const row = node('div', 'rejected-row');
    const head = node('div', 'card-header');
    head.appendChild(node('span', `badge status-${candidate.status}`, statusLabel[candidate.status] ?? candidate.status));
    head.appendChild(node('span', 'coord-line', coordinateLine(candidate)));
    const crc = crcBadge(candidate);
    if (crc) head.appendChild(crc);
    row.appendChild(head);
    if (candidate.text != null || candidate.bodyHex) {
      row.appendChild(node('div', 'meta-line', `读到正文：${candidate.text ?? '（非 UTF-8）'} ${candidate.bodyHex ? spacedHex(candidate.bodyHex) : ''}`));
    }
    row.appendChild(metaLine(candidate));
    list.appendChild(row);
  }
  box.appendChild(list);
  return box;
}

function renderAllSegmentations(report) {
  const seg = report.segmentation;
  const details = node('details', 'all-segments');
  details.appendChild(node('summary', null, `查看全部 ${seg.segmentationCount} 套最大切分（每套 ${seg.maxCount} 条，按实际起点排序）`));
  seg.segmentations.forEach(segmentation => {
    const block = node('div', 'segmentation-set');
    block.appendChild(node('h4', null, `切分 ${segmentation.index + 1}${seg.chosenIndex === segmentation.index ? ' · 正文序列相同，选中起点最早这套' : ''}`));
    const table = node('ol', 'segmentation-list');
    segmentation.messages.forEach((candidate, index) => {
      const item = node('li');
      item.textContent = `#${index + 1} ${candidate.id}  [${candidate.start}, ${candidate.end})  ${candidate.text ?? spacedHex(candidate.bodyHex)}`;
      table.appendChild(item);
    });
    block.appendChild(table);
    details.appendChild(block);
  });
  return details;
}

export function renderReelReport(root, report) {
  root.replaceChildren();
  const counts = report.counts;
  const seg = report.segmentation;

  const title = node('h2', 'reel-title');
  if (counts.validMessages === 0) title.textContent = '整卷抄录：没有校验通过的报文';
  else if (seg.mode === 'disputed') title.textContent = `整卷抄录：确认收到 ${seg.received.length} 条 · ${seg.disputeGroups.length} 组争议分支`;
  else title.textContent = `整卷抄录：选定起点最早的切分，共 ${seg.received.length} 条`;
  root.appendChild(title);

  const seams = report.audio.seams.map(seam => seam.absoluteSample).join('、') || '无';
  root.appendChild(node('p', 'reel-summary',
    `连续绝对样点 ${report.audio.totalSamples}（${report.audio.durationSeconds.toFixed(2)} 秒，上限 14 秒）· ` +
    `${report.audio.blockCount} 个原数据块 · 接缝样点 ${seams} · 前导簇 ${counts.leaderClusters}（原始命中 ${report.scan.rawLeaderHits}）· ` +
    `有效报文 ${counts.validMessages} · 最大切分 ${counts.maxSegmentationCount} 条 / 共 ${counts.segmentationCount} 套`));

  root.appendChild(node('h3', 'received-heading',
    seg.mode === 'disputed' ? '确认收到的报文（正文与占用区间在每套最大切分中均相同）' : '抄录报文（正文序列相同，取起点序列最早的切分）'));
  const list = node('div', 'message-list');
  if (report.received.length === 0) list.appendChild(node('p', 'muted', '没有可确认的报文；请查看下方候选与争议说明。'));
  report.received.forEach((candidate, index) => list.appendChild(messageCard(candidate, index + 1, 'received')));
  root.appendChild(list);

  if (seg.mode === 'disputed') root.appendChild(renderDispute(report));

  const rejected = report.candidates.filter(candidate => candidate.status !== 'valid');
  if (rejected.length) root.appendChild(renderRejected(rejected));

  root.appendChild(renderAllSegmentations(report));
}

export function renderReelPlaceholder(root) {
  root.replaceChildren(
    node('h2', 'reel-title', '整卷抄录'),
    node('p', 'reel-summary', '选择含多个数据块的 WAV 后，这里显示连续绝对样点上的全部切分、确认报文与争议分支。')
  );
}
