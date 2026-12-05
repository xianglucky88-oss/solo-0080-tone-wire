import { buildRecheckPlan } from '../modem/recheck.js';
import { statusLabel } from './status.js';

const recheckStatusLabel = {
  'no-leader': '无前导，无法补测',
  'invalid-observation': '核对结果非法',
  'no-solution': '无解',
  'inconsistent': '核对结果矛盾',
  'unique': '唯一解释',
  'too-many': '待核位超限，仅提示',
  'ambiguous': '共同位置不足以分清',
  'plan': '已出补测计划'
};

const statusClass = {
  'no-solution': 'rc-no-solution',
  'inconsistent': 'rc-conflict',
  'unique': 'rc-unique',
  'ambiguous': 'rc-ambiguous',
  'too-many': 'rc-too-many',
  'plan': 'rc-plan'
};

function renderSymbol(symbol) {
  return `符号 #${symbol.frameIndex}（字节 ${symbol.byteIndex} 的第 ${symbol.bitInByte} 位）` +
    ` · 样点 ${symbol.sampleStart}–${symbol.sampleEnd - 1}`;
}

// 在独立补测区渲染计划；observations 为操作员已填回的 {符号序号: 0|1}
export function showRecheck(root, buffer, observations = {}) {
  root.classList.remove(...Object.values(statusClass));
  if (!buffer) {
    root.hidden = true;
    return;
  }
  const plan = buildRecheckPlan(buffer, observations);
  root.hidden = false;
  root.classList.add(statusClass[plan.status] || 'rc-plan');

  const head = root.querySelector('.recheck-head');
  const body = root.querySelector('.recheck-body');
  head.textContent = `补测计划：${recheckStatusLabel[plan.status] || plan.status}`;

  const lines = [plan.note];
  if (plan.syncStart != null) lines.push(`沿用前导起点 ${plan.syncStart} 样点，标准符号长度 80 样点。`);
  if (plan.possibleLengths?.length) lines.push(`可能长度（字节）：${plan.possibleLengths.join('、')}`);
  if (plan.pendingTotal != null) lines.push(`当前待核位：${plan.pendingTotal} 个`);

  if (plan.interpretations?.length) {
    lines.push('', `通过原校验的完整解释 ${plan.interpretations.length} 种：`);
    for (const item of plan.interpretations) {
      lines.push(`· 长度 ${item.length} · 待核 ${item.freeBits} 位 · ${item.payload.text ?? '（二进制正文）'} ${item.payload.hex}`);
    }
  }
  if (plan.overLimit?.length) {
    lines.push('', '超限候选长度（不出计划）：',
      ...plan.overLimit.map(item => `· 长度 ${item.length} · 待核 ${item.freeBits} 位`));
  }
  if (plan.selected?.length) {
    lines.push('', `请回原始采集记录核对以下 ${plan.selected.length} 个符号（含原录音样点范围）：`);
    for (const symbol of plan.selected) lines.push(`→ ${renderSymbol(symbol)}`);
  }
  if (plan.commonPositions?.length && plan.status === 'ambiguous') {
    lines.push('', '所有剩余解释的共同待核位置（仍不足以区分）：');
    for (const symbol of plan.commonPositions) lines.push(`· ${renderSymbol(symbol)}`);
  }
  if (plan.conflicts?.length) {
    lines.push('', '矛盾明细：');
    for (const conflict of plan.conflicts) {
      lines.push(`· 长度 ${conflict.length} 的符号 #${conflict.position}：填回 ${conflict.observed}` +
        `，该解释要求 ${conflict.expected ?? '（超出该解释范围）'}`);
    }
  }
  if (plan.unique) {
    lines.push('', `收敛到长度 ${plan.unique.length} 的唯一解释（仅供核对，不作为有效报文交付）：`,
      plan.unique.payload.text ?? '（二进制正文）', plan.unique.payload.hex);
  }
  body.textContent = lines.join('\n');
  return plan;
}

export { recheckStatusLabel };
