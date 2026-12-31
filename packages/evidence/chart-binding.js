// A chart is a view of one current-turn, successful, complete grouped result.
// The server's syntactic shape is not proof that the result answers the question,
// or that the model's title/unit/interpretation is correct.
const rid = /^[a-f0-9]{32}$/;
const blocked = /api[_-]?key|password|secret|credential|token|[\w]+_hash|邮箱|手机号|证件|email|phone|身份证|内部日志/i;
const name = x => typeof x === 'string' && x.trim() && [...x].length <= 128 && !/[\p{Cc}\p{Cf}]/u.test(x) && !blocked.test(x);
const label = x => typeof x === 'string' && x.trim() && [...x].length <= 96 && !/[\p{Cc}\p{Cf}]/u.test(x);
export function chartCategory(value, column) {
  return typeof value === 'number' && Number.isSafeInteger(value) && /^(?:[a-z][a-z0-9_]*_)?status(?:_code)?$/i.test(column) ? String(value) : value;
}
export function chartNumber(x) {
  if (typeof x === 'number') return Number.isFinite(x) && Math.abs(x) <= 1e12 && (!Number.isInteger(x) || Number.isSafeInteger(x)) ? x : undefined;
  // Exact visible decimal strings within the plotting precision contract; no
  // exponent, locale conversion, silent rounding, null=>0, or overflow.
  if (typeof x === 'string' && /^-?\d+\.\d+$/.test(x)) x = x.replace(/0+$/, '').replace(/\.$/, '');
  if (typeof x !== 'string' || !/^-?(?:0|[1-9]\d*)(?:\.\d{1,6})?$/.test(x) || x.replace(/[-.]/g, '').length > 12) return;
  const n = Number(x),
    digits = x.split('.')[1]?.length ?? 0;
  return Math.abs(n) <= 1e12 && n.toFixed(digits) === x ? n : undefined;
}
export function isGroupedObservation(v) {
  return v?.ok === true && v.status === 'success' && v.business_sql_executed === true && v.result_shape === 'grouped' && v.truncated === false && Array.isArray(v.truncated_cells) && v.truncated_cells.length === 0 && rid.test(v.request_id ?? '') && Array.isArray(v.columns) && v.columns.length >= 2 && v.columns.length <= 24 && new Set(v.columns).size === v.columns.length && v.columns.every(x => typeof x === 'string') && Array.isArray(v.rows) && v.rows.length >= 2 && v.rows.length <= 100 && v.rows.every(r => Array.isArray(r) && r.length === v.columns.length);
}
function continuous(labels) {
  if (labels.every(x => /^\d{4}-(?:0[1-9]|1[0-2])$/.test(x))) {
    const v = labels.map(x => Number(x.slice(0, 4)) * 12 + Number(x.slice(5)));
    return v.slice(1).every((x, i) => x - v[i] === 1);
  }
  if (!labels.every(x => /^\d{4}-\d{2}-\d{2}$/.test(x))) return false;
  const v = labels.map(x => Date.parse(x));
  return v.every((x, i) => Number.isFinite(x) && new Date(x).toISOString().slice(0, 10) === labels[i]) && v.slice(1).every((x, i) => x - v[i] === 86400000);
}
export class BoundChartEvidence {
  #observations = new Map();
  observe(v) {
    if (this.#observations.size >= 24 || !isGroupedObservation(v)) return;
    this.#observations.set(v.request_id, {
      columns: [...v.columns],
      rows: v.rows.map(r => [...r])
    });
  }
  verify(spec) {
    const src = spec?.source;
    if (!src || Object.keys(src).sort().join(',') !== 'label_column,request_id,value_column' || !rid.test(src.request_id ?? '') || !name(src.label_column) || !name(src.value_column) || src.label_column === src.value_column) return {
      code: 'CHART_SOURCE_INVALID'
    };
    const v = this.#observations.get(src.request_id);
    if (!v) return {
      code: 'CHART_SOURCE_UNAVAILABLE'
    };
    const li = v.columns.indexOf(src.label_column),
      vi = v.columns.indexOf(src.value_column);
    if (li < 0 || vi < 0) return {
      code: 'CHART_SOURCE_COLUMN'
    };
    const points = v.rows.map(r => [r[li], chartNumber(r[vi])]);
    if (!points.every(([x, y]) => label(x) && y !== undefined) || new Set(points.map(x => x[0])).size !== points.length) return {
      code: 'CHART_SOURCE_DATA_INVALID'
    };
    if (!Array.isArray(spec.labels) || !Array.isArray(spec.values) || spec.labels.length !== spec.values.length || spec.labels.length < 2 || new Set(spec.labels).size !== spec.labels.length || !spec.values.every(x => typeof x === 'number' && Number.isFinite(x))) return {
      code: 'CHART_SOURCE_DATA_INVALID'
    };
    if (spec.type === 'line') {
      if (points.length !== spec.labels.length || !continuous(spec.labels)) return {
        code: 'CHART_PERIOD_UNVERIFIED'
      };
    } else if (spec.type !== 'bar') return {
      code: 'CHART_SOURCE_INVALID'
    };
    if (points.length === spec.labels.length) {
      const index = new Map(points);
      if (spec.labels.every((x, i) => index.has(x) && index.get(x) === spec.values[i])) return {
        request_id: src.request_id
      };
    } else if (spec.type === 'bar' && spec.labels.length < points.length && points.every((p, i) => !i || points[i - 1][1] >= p[1]) && spec.labels.every((x, i) => points[i][0] === x && points[i][1] === spec.values[i])) return {
      request_id: src.request_id
    };
    return {
      code: 'CHART_EVIDENCE_MISMATCH'
    };
  }
}
