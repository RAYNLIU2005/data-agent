// Format only at the display boundary. Intl accepts exact decimal strings.
const fixed = new Intl.NumberFormat('zh-CN', {
  minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'negative'
});
export function metricText(value) {
  if (value == null) return '—';
  if (typeof value === 'number' && Number.isFinite(value) ||
      typeof value === 'string' && /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value) && Number.isFinite(Number(value))) {
    return fixed.format(value);
  }
  return String(value);
}

export function isMeasure(value, column) {
  if (column.unit) return true;
  if (/(?:^|_)(?:id|code|sku|year|month|day|status|date|rank|phone|zip|no)$|编号|编码|日期|年份|月份|状态码|类别|排名|电话|序号|单号|^ID$/i.test(column.key ?? '') ||
      /编号|编码|日期|年份|月份|状态码|类别|排名|电话|序号|单号|^ID$|^SKU$/i.test(column.label ?? '')) return false;
  return typeof value === 'number' || typeof value === 'string' &&
    (/^-?(?:0|[1-9]\d*)\.\d+$/.test(value) || /count|total|amount|price|sum|qty|数量|金额|人数|数值/i.test(column.key + ' ' + column.label));
}
export const cellText = (value, column) => isMeasure(value, column) ? metricText(value) : String(value ?? '—');
