import { decimalCalculation } from './decimal-math.js';
import { verifiedMeasures } from './measure-evidence.js';
import { createHash } from 'node:crypto';
import { accessSync, constants } from 'node:fs';
import { rendererPython } from '../presentation/python.js';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { BoundChartEvidence, chartCategory, chartNumber } from './chart-binding.js';
const countUnit = /^(?:次|人|个|条|件|笔|份|单|订单|订单数|次数|提交次数|人次|counts?|events?)$/iu;
const dimension = /^(?:label|name|category|channel|market|platform|region|country|status|status_code|shop|store|date|day|week|month|period|[a-z][a-z0-9_]*_(?:name|label|day|date|week|month|status|status_code))$/i;
const dateBinding = /^(\d{4}-\d{2}-\d{2})(?:[T ]((?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,6})?)?)(Z|([+-](?:0\d|1[0-5]))(?::?([0-5]\d))?))?$/;
const countExpression = /\bCOUNT\s*\((?:[^()]|\([^()]*\))*\)(?:\s*::\s*(?:pg_catalog\.)?(?:bigint|int8|integer|int4|smallint|int2))?\s+(?:AS\s+)?([a-z][a-z0-9_]*)\b/gi;
const candidateLimit = 24;
function dateBoundary(value) {
  const match = typeof value === 'string' && dateBinding.exec(value);
  if (!match) return;
  const [, date, time, zone, hours, minutes] = match;
  const day = Date.parse(date);
  if (!Number.isFinite(day) || new Date(day).toISOString().slice(0, 10) !== date) return;
  const offset = hours ? hours + ':' + (minutes ?? '00') : zone;
  const boundary = time ? Date.parse(date + 'T' + time + offset) : day;
  if (Number.isFinite(boundary)) return boundary;
}

// Only a bound, exclusive SQL end inside the last monthly bucket proves a partial month.
function partialMonth(args, points) {
  const end = points.at(-1)?.[0];
  if (/\b(?:OR|UNION|INTERSECT|EXCEPT|LIMIT|OFFSET|FETCH)\b/i.test(args.sql) || !/^\d{4}-(?:0[1-9]|1[0-2])$/.test(end ?? '') || !consecutive(points.map(p => p[0]))) return;
  const predicate = /\bWHERE\s+([a-z_][\w]*)\s*>=\s*(?:CAST\(\$(\d+) AS pg_catalog\.timestamptz\)|\$(\d+))\s+AND\s+\1\s*<\s*(?:CAST\(\$(\d+) AS pg_catalog\.timestamptz\)|\$(\d+))/i.exec(args.sql);
  if (!predicate) return;
  const start = args.parameters?.[Number(predicate[2] ?? predicate[3]) - 1];
  const finish = args.parameters?.[Number(predicate[4] ?? predicate[5]) - 1];
  if (typeof start !== 'string' || typeof finish !== 'string' || !finish.startsWith(end + '-') || start.slice(10) !== finish.slice(10) || !/T00:00:00(?:Z|[+-]\d{2}:\d{2})$/.test(finish) || !start.startsWith(points[0][0] + '-01T') || finish.slice(8, 10) === '01') return;
  return {
    label: end,
    value: points.at(-1)[1],
    end_exclusive: finish.slice(0, 10)
  };
}
export function chartTransportReady(bot) {
  if (typeof bot?.render === 'function' && typeof bot.sendPayload === 'function') return true;
  try {
    accessSync(rendererPython(), constants.X_OK);
    return typeof bot?.render === 'function' && typeof bot.api?.uploadImage === 'function' && typeof bot.resourceScope === 'function' && typeof bot.resourceCache?.get === 'function' && typeof bot.resourceCache?.set === 'function';
  } catch {
    return false;
  }
}
export const textOnlyRequest = text => /(?:只(?:要|告诉我|给我)\s*(?:总数|总量|数字|文字|正文|文本)|仅(?:要|用|输出)?\s*(?:文字|正文|文本)|(?:不|别)(?:要|用|生成|使用|画)\s*(?:图表?|卡片))/u.test(text);
function consecutive(labels) {
  if (labels.length < 2) return false;
  if (labels.every(x => /^\d{4}-(?:0[1-9]|1[0-2])$/.test(x))) {
    const months = labels.map(x => Number(x.slice(0, 4)) * 12 + Number(x.slice(5)));
    return months.slice(1).every((x, i) => x - months[i] === 1);
  }
  if (!labels.every(x => /^\d{4}-\d{2}-\d{2}$/.test(x))) return false;
  const days = labels.map(x => Date.parse(x));
  return days.every((v, i) => Number.isFinite(v) && new Date(v).toISOString().slice(0, 10) === labels[i]) && days.slice(1).every((x, i) => x - days[i] === 86400000);
}
export function hasDuplicateChartKeys(source) {
  const keys = new Set();
  for (const item of source.matchAll(/"(?:[^"\\]|\\.)*"/gu)) {
    if (!source.slice(item.index + item[0].length).trimStart().startsWith(':')) continue;
    const key = JSON.parse(item[0]);
    if (keys.has(key)) return true;
    keys.add(key);
  }
  return false;
}
export function chartDeclarations(source, stripAll = false) {
  const removed = [];
  let count = 0;
  function visit(node, depth) {
    if (node.type === 'code' && node.lang?.toLowerCase() === 'dsh-chart') {
      count++;
      if (stripAll || depth !== 1 || node.lang !== 'dsh-chart') {
        removed.push([node.position.start.offset, node.position.end.offset]);
      }
    } else for (const child of node.children ?? []) visit(child, depth + 1);
  }
  visit(fromMarkdown(source), 0);
  let text = source;
  for (const [start, end] of removed.reverse()) text = text.slice(0, start) + text.slice(end);
  return {
    count,
    text,
    removed: removed.length
  };
}
export class ChartEvidence {
  #observations = [];
  #bound = new BoundChartEvidence();
  #measures = new Map();
  #scalar = false;
  observe(args, value) {
    if (value?.ok === true && value.status === 'success' && value.business_sql_executed === true && value.truncated === false && !['metadata', 'mixed'].includes(value.result_shape) && value.rows?.length === 1 && value.rows[0]?.some(v => chartNumber(v) !== undefined)) this.#scalar = true;
    this.#bound.observe(value);
    if (['metadata', 'mixed'].includes(value?.result_shape)) return;
    if (this.#observations.length >= candidateLimit || value?.ok !== true || value.status !== 'success' || value.business_sql_executed !== true || value.truncated !== false || value.truncated_cells?.length || !/^[a-f0-9]{32}$/.test(value.request_id ?? '') || !Array.isArray(value.columns) || !Array.isArray(value.rows) || value.rows.length < 2 || value.rows.length > 100 || typeof args?.sql !== 'string' || !/\bGROUP\s+BY\b/i.test(args.sql)) return;
    this.observeMeasures(args, value);
    const bounds = (args.parameters ?? []).map(dateBoundary).filter(Number.isFinite);
    if (bounds.length && (bounds.length < 2 || bounds[0] >= bounds[1])) return;
    // CASE-bucketed periods can have the outer interval followed by interior edges.
    // Admit only distinct, strictly interior edges and a complete ordered time series.
    const multiBoundary = bounds.length > 2;
    if (multiBoundary && (!/\bCASE\b/i.test(args.sql) || new Set(bounds).size !== bounds.length || bounds.slice(2).some(x => x <= bounds[0] || x >= bounds[1]))) return;
    const countAliases = new Set([...args.sql.matchAll(countExpression)].map(x => x[1].toLowerCase()));
    const fields = value.columns.map((name, index) => ({
      name,
      index
    })).filter(x => typeof x.name === 'string');
    const scope = createHash('sha256').update(JSON.stringify([args.sql, args.parameters])).digest('hex');
    const dimensions = fields.filter(x => dimension.test(x.name));
    const counts = fields.filter(x => countAliases.has(x.name.toLowerCase()) && !/^(?:row_count|rows|source_rows|row_total|rows_with_.*|report_name_count)$/i.test(x.name));
    for (const label of dimensions) for (const count of counts) {
      const points = value.rows.map(row => [chartCategory(row?.[label.index], label.name), chartNumber(row?.[count.index])]);
      if (multiBoundary && (!/^(?:date|day|month|period|[a-z][a-z0-9_]*_(?:day|date|month))$/i.test(label.name) || !consecutive(points.map(p => p[0])))) continue;
      if (!points.every(([x, y]) => typeof x === 'string' && x.trim() && [...x].length <= 96 && !/[\p{Cc}\p{Cf}]/u.test(x) && Number.isSafeInteger(y) && y >= 0) || new Set(points.map(([x]) => x)).size !== points.length) continue;
      this.#observations.push({
        points,
        scope,
        request_id: value.request_id,
        label_column: label.name,
        value_column: count.name,
        result_shape: value.result_shape,
        multiBoundary,
        partial_period: partialMonth(args, points),
        composition: !multiBoundary && !/\b(?:LIMIT|OFFSET|FETCH|ROLLUP|CUBE|GROUPING\s+SETS)\b/i.test(args.sql)
      });
      if (this.#observations.length >= candidateLimit) return;
    }
  }
  observeMeasures(args, value) {
    if (this.#measures.size >= candidateLimit || !['unknown', 'grouped'].includes(value.result_shape) || !Array.isArray(value.truncated_cells) || value.truncated_cells.length !== 0 || new Set(value.columns).size !== value.columns.length || value.rows.some(row => !Array.isArray(row) || row.length !== value.columns.length)) return;
    const verified = verifiedMeasures(args, value);
    for (const [column, measure] of verified) {
      const vi = value.columns.indexOf(column);
      for (const [li, label] of value.columns.entries()) {
        if (this.#measures.size >= candidateLimit) return;
        if (li === vi || !measure.group_columns.includes(label)) continue;
        const points = value.rows.map(row => [row[li], chartNumber(row[vi])]);
        if (!points.every(([x, y]) => typeof x === 'string' && x.trim() && y !== undefined) || new Set(points.map(([x]) => x)).size !== points.length) continue;
        this.#measures.set(JSON.stringify([value.request_id, label, column]), {
          measure,
          points
        });
      }
    }
  }
  noChartReason() {
    if (this.#measures.size || this.#observations.length) return 'eligible_not_selected';
    return this.#scalar ? 'simple_no_chart' : 'no_verified_candidate';
  }
  chartOptions(requestId) {
    const options = [];
    for (const [key, {
      measure,
      points
    }] of this.#measures) {
      const [request_id, label_column, value_column] = JSON.parse(key);
      if (request_id !== requestId) continue;
      options.push({
        label_column,
        value_column,
        unit: measure.unit,
        measure: measure.column,
        aggregation: measure.aggregation,
        ...(measure.windows ? {
          windows: measure.windows
        } : {}),
        rows: points.length
      });
    }
    for (const entry of this.#observations) {
      if (entry.request_id !== requestId || entry.points.length > 36) continue;
      const temporal = consecutive(entry.points.map(p => p[0]));
      options.push({
        label_column: entry.label_column,
        value_column: entry.value_column,
        unit: '次',
        rows: entry.points.length,
        eligible_types: temporal ? ['line'] : entry.composition ? ['bar', 'pie'] : ['bar'],
        ...(entry.partial_period ? {
          partial_period: entry.partial_period
        } : {})
      });
    }
    return options;
  }
  verifyMeasure(spec) {
    if (!spec.source || !['bar', 'line'].includes(spec.type)) return;
    const {
      request_id,
      label_column,
      value_column
    } = spec.source;
    const observed = this.#measures.get(JSON.stringify([request_id, label_column, value_column]));
    if (!observed) return;
    if (spec.unit !== observed.measure.unit) return {
      code: 'CHART_MEASURE_UNIT_MISMATCH'
    };
    if (spec.type === 'line' && !consecutive(spec.labels)) return {
      code: 'CHART_PERIOD_UNVERIFIED'
    };
    if (spec.labels.length !== observed.points.length || spec.values.length !== observed.points.length || new Set(spec.labels).size !== spec.labels.length) return {
      code: 'CHART_RESULT_COVERAGE_MISMATCH'
    };
    const lookup = new Map(observed.points);
    return spec.labels.every((x, i) => lookup.has(x) && lookup.get(x) === spec.values[i]) ? {
      request_id
    } : {
      code: 'CHART_EVIDENCE_MISMATCH'
    };
  }
  periodSeries(source) {
    const {
      request_id,
      label_column,
      value_column,
      comparison_column
    } = source;
    const entry = column => this.#measures.get(JSON.stringify([request_id, label_column, column]));
    const current = entry(value_column),
      baseline = entry(comparison_column);
    if (!current || !baseline) return {
      code: 'CHART_DERIVATION_UNVERIFIED'
    };
    const a = current.measure,
      b = baseline.measure;
    if (a.resource !== b.resource || a.column !== b.column || a.unit !== b.unit) return {
      code: 'CHART_MEASURE_UNIT_MISMATCH'
    };
    if (a.aggregation !== 'conditional_sum' || b.aggregation !== 'conditional_sum' || a.windows[0][0] <= b.windows[0][1]) return {
      code: 'CHART_PERIOD_UNVERIFIED'
    };
    // CASE ELSE 0 can represent an unobserved category/period. Until a
    // coverage column is bound, use another dataset when either total is zero.
    if ([current, baseline].some(series => series.points.some(([, value]) => value === 0))) return {
      code: 'CHART_PERIOD_COVERAGE_UNVERIFIED'
    };
    return {
      current,
      baseline
    };
  }
  contribution(source) {
    const {
      current,
      baseline,
      code
    } = this.periodSeries(source);
    if (code) return {
      code
    };
    const base = new Map(baseline.points);
    if (base.size !== current.points.length || current.points.some(([label]) => !base.has(label))) return {
      code: 'CHART_RESULT_COVERAGE_MISMATCH'
    };
    const points = current.points.map(([label, value]) => [label, decimalCalculation('difference', [value, base.get(label)])]);
    if (points.length <= 8) return {
      points
    };
    const decreases = points.filter(p => p[1] < 0).sort((a, b) => a[1] - b[1]).slice(0, 3);
    const increases = points.filter(p => p[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 3);
    if (decreases.length + increases.length < 2) return {
      code: 'CHART_TYPE_UNSUITABLE'
    };
    return {
      points: [...decreases, ...increases],
      subset: true
    };
  }
  verifyPeriodChart(spec) {
    const {
      current,
      code
    } = this.periodSeries(spec.source);
    if (code) return {
      code
    };
    if (spec.type !== 'bar' || !['comparison', 'change'].includes(spec.view)) return {
      code: 'CHART_TYPE_UNSUITABLE'
    };
    if (spec.unit !== current.measure.unit) return {
      code: 'CHART_MEASURE_UNIT_MISMATCH'
    };
    const {
      comparison_column,
      ...source
    } = spec.source;
    if (spec.view === 'comparison') {
      const checked = this.verifyMeasure({
        ...spec,
        source
      });
      if (!checked.request_id) return checked;
      if (!Array.isArray(spec.baseline_values)) return {
        code: 'CHART_SOURCE_DATA_INVALID'
      };
      return this.verifyMeasure({
        ...spec,
        source: {
          ...source,
          value_column: comparison_column
        },
        values: spec.baseline_values
      });
    }
    const contribution = this.contribution(spec.source);
    if (contribution.code) return {
      code: contribution.code
    };
    const points = new Map(contribution.points);
    return points.size === spec.labels.length && points.size === spec.values.length && new Set(spec.labels).size === points.size && spec.labels.every((label, i) => points.has(label) && points.get(label) === spec.values[i]) ? {
      request_id: source.request_id
    } : {
      code: 'CHART_DERIVATION_MISMATCH'
    };
  }
  partialPeriod(source) {
    const entry = this.#observations.find(o => o.request_id === source.request_id && o.label_column === source.label_column && o.value_column === source.value_column);
    return entry?.partial_period ? {
      partial_period: entry.partial_period
    } : {};
  }
  verify(spec) {
    const explicit = spec?.source;
    if (explicit?.comparison_column) return this.verifyPeriodChart(spec);
    const measure = this.verifyMeasure(spec);
    if (measure) return measure;
    if (!explicit && ['bar', 'line'].includes(spec.type)) {
      const matches = [...this.#measures].flatMap(([key]) => {
        const [request_id, label_column, value_column] = JSON.parse(key);
        const source = {
          request_id,
          label_column,
          value_column
        };
        return this.verifyMeasure({
          ...spec,
          source
        })?.request_id ? [source] : [];
      });
      if (matches.length > 1) return {
        code: 'CHART_SCOPE_AMBIGUOUS'
      };
      if (matches.length === 1) return {
        request_id: matches[0].request_id,
        source: matches[0]
      };
    }
    if (explicit !== undefined) {
      const strict = this.#bound.verify(spec);
      if (strict.request_id && spec.type !== 'pie' && countUnit.test(spec.unit)) return {
        ...strict,
        ...this.partialPeriod(explicit)
      };
      // Retain the legacy, already verified count path, now with exact observation/column identity.
      // Never mark unknown as grouped or relax it for arbitrary measures.
      if (!explicit || Object.keys(explicit).sort().join(',') !== 'label_column,request_id,value_column') return strict;
    }
    if (spec.type === 'pie' && (!explicit || spec.labels.length < 2 || spec.labels.length > 10 || spec.values.some(v => !Number.isSafeInteger(v) || v < 0) || spec.values.every(v => v === 0))) return {
      code: 'CHART_COMPOSITION_INVALID'
    };
    if (!countUnit.test(spec.unit)) return {
      code: 'CHART_UNIT_UNVERIFIED'
    };
    if (new Set(spec.labels).size !== spec.labels.length) return {
      code: 'CHART_DUPLICATE_LABEL'
    };
    if (spec.type === 'line' && !consecutive(spec.labels)) return {
      code: 'CHART_PERIOD_UNVERIFIED'
    };
    const candidates = this.#observations.filter(({
      points,
      request_id,
      label_column,
      value_column,
      result_shape,
      multiBoundary,
      composition,
      partial_period
    }) => {
      if (spec.type === 'pie' && (!composition || points.length !== spec.labels.length)) return false;
      if (multiBoundary && spec.type !== 'line') return false;
      if (explicit && (result_shape !== 'unknown' && !(spec.type === 'pie' && result_shape === 'grouped') || explicit.request_id !== request_id || explicit.label_column !== label_column || explicit.value_column !== value_column)) return false;
      if (points.length < spec.labels.length) return false;
      const requested = spec.labels.map((label, i) => [label, spec.values[i]]);
      const ordered = spec.type === 'line' ? [...points].sort(([a], [b]) => a.localeCompare(b)) : points;
      if (points.length === requested.length) {
        if (spec.type === 'line') return requested.every(([x, y], i) => ordered[i][0] === x && ordered[i][1] === y);
        const lookup = new Map(points);
        return requested.every(([x, y]) => lookup.get(x) === y);
      }
      if (spec.type === 'line' && partial_period && points.length === requested.length + 1) return requested.every(([x, y], i) => ordered[i][0] === x && ordered[i][1] === y);
      return spec.type === 'bar' && points.every((p, i) => !i || points[i - 1][1] >= p[1]) && requested.every(([x, y], i) => ordered[i][0] === x && ordered[i][1] === y);
    });
    if (!candidates.length) return {
      code: 'CHART_EVIDENCE_MISMATCH'
    };
    if (new Set(candidates.map(x => x.scope)).size > 1) return {
      code: 'CHART_SCOPE_AMBIGUOUS'
    };
    const candidate = candidates.at(-1);
    return {
      request_id: candidate.request_id,
      source: {
        request_id: candidate.request_id,
        label_column: candidate.label_column,
        value_column: candidate.value_column
      },
      ...(candidate.partial_period ? {
        partial_period: candidate.partial_period
      } : {})
    };
  }
}
