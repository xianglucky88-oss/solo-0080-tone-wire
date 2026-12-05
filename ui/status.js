export const statusLabel = {
  'no-leader': '未找到前导', truncated: '帧已截断', uncertain: '符号置信度过低',
  'invalid-length': '长度字段不合规', 'bad-crc': '校验值不符', valid: '通过校验',
  'illegal-frame': '新格式实际符号串不合法（连音超限或受限编码被破坏）'
};
export const formatLabel = { old: '原格式', short: '抗长音短格式', unknown: '未知格式' };
export const illegalReasonLabel = {
  'run-limit': '同一频率连续出现超过三个符号',
  codeword: '符号不属于受限编码码字',
  id: '新格式识别位不正确',
  'block-alignment': '受限编码块长度不对齐',
  'length-field': '长度字段超出 1–120 字节',
  'group-count': '长度与编码分组数不一致',
  'too-short': '符号串过短'
};
