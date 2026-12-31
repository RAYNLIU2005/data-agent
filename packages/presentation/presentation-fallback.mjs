import { explorationLabels } from './presentation-status.mjs';
function inline(value, cap = 240) {
  if (value === null) return '缺失';
  return [...String(value ?? '').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu, ' ')].slice(0, cap).join('').replace(/[\\`*_{}\[\]()<>|!#]/gu, '\\$&');
}
function businessResult(entry) {
  const value = entry.result;
  const details = [];
  if (entry.reason) details.push(inline(entry.reason));
  if (!value) return details.join(' ');
  if (entry.skill_name === 'metric-query') {
    for (const metric of value.metrics ?? []) {
      details.push([inline(metric.name), inline(metric.definition), metric.formula && `公式 ${inline(metric.formula)}`, metric.definition_status === 'declared' && '来源为企业本体声明，物理映射待核验。'].filter(Boolean).join(' · '));
    }
  } else if (entry.skill_name === 'metadata-query') {
    if (value.columns?.length) details.push(value.columns.map(column => `${inline(column.name)}（${inline(column.data_type)}）`).join('、'));
    for (const item of value.datasets ?? []) {
      if (item.purpose) details.push([inline(item.public_name), inline(item.purpose)].filter(Boolean).join(' · '));
    }
  } else if (value.rows?.length) {
    const limit = entry.skill_name === 'detail-query' ? 1 : 12;
    details.push(`字段：${value.columns.map(column => inline(column)).join(' / ')}`);
    details.push(...value.rows.slice(0, limit).map(row => `  - ${row.map(cell => inline(cell, 100)).join(' / ')}`));
    if (value.rows.length > limit) details.push(`  - 本轮返回 ${value.rows.length} 条，此处显示前 ${limit} 条。`);
    details.push(...entry.warnings.map(warning => `  - ${inline(warning)}`));
  }
  return details.join('\n');
}
export function scopedFallbackMarkdown(scope, entries, exploration = []) {
  const output = [];
  const evidence = [];
  const order = ['metadata-query', 'metric-query', 'aggregation-query', 'detail-query'];
  for (const skill of order) {
    for (const entry of entries.filter(item => item.skill_name === skill)) {
      const content = businessResult(entry);
      if (!content) continue;
      output.push(`- **${inline(entry.task_title)}**：${content}`);
      const receipt = (entry.evidence ?? []).findLast(item => item.type === 'gateway_receipt' && item.request_id);
      if (receipt) evidence.push(`  - ${inline(entry.task_title)}：${receipt.request_id}`);
    }
  }
  for (const note of exploration) output.push(`- **${explorationLabels[note.status]}**：${inline(note.text)}`);
  if (!output.length) return undefined;
  const period = scope.start_date && scope.end_date ? ` · ${scope.start_date} 至 ${scope.end_date}（含首尾）` : '';
  return [`**问数结果** · ${scope.resource}${period}`, ...output, ...(evidence.length ? ['**查询回执**', ...evidence] : [])].join('\n');
}
