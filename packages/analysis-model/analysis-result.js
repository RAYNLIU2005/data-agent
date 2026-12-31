import { decimalCalculation } from '../evidence/decimal-math.js';
import { createHash, randomUUID } from 'node:crypto';
import { VERSION, analysisDraftSchema, analysisResultSchema, validate } from '../contracts/contracts.js';
import { chartCategory, chartNumber } from '../evidence/chart-binding.js';
import { ChartEvidence } from '../evidence/chart-evidence.js';
const rid = /^[a-f0-9]{32}$/;
const forbidden = /api[_-]?key|password|secret|credential|token|邮箱|手机号|证件|email|phone|身份证|内部日志/i;
const hash = v => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const require = (ok, code) => {
  if (!ok) throw Error(code);
};
const copy = v => JSON.parse(JSON.stringify(v));
const minted = new WeakSet();
const freeze = value => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
};
export const isBuiltAnalysis = value => minted.has(value);
const unique = xs => new Set(xs).size === xs.length;
const cellValue = x => x === null || typeof x === 'boolean' || typeof x === 'string' && x.length <= 512 && !/[\p{Cc}\p{Cf}]/u.test(x) || typeof x === 'number' && Number.isFinite(x) && (!Number.isInteger(x) || Number.isSafeInteger(x));
const presentableData = new Set(['query_sql', 'read_rows']);
const good = new Set(['success', 'empty', 'partial_success']);
const sensitiveParameter = /api[_-]?key|password|secret|credential|token|authorization|email|phone|手机号|邮箱|身份证/i;
function sqlEvidence(c) {
  if (c.name !== 'query_sql' || c.audit?.status !== 'success' || c.audit?.code || c.value?.ok !== true || c.value?.business_sql_executed !== true || typeof c.args?.sql !== 'string') return {};
  const parameters = Array.isArray(c.args.parameters) ? c.args.parameters.slice(0, 32).map(v => typeof v === 'string' && sensitiveParameter.test(v) ? '[REDACTED]' : v).filter(v => v === null || typeof v === 'string' && v.length <= 512 || typeof v === 'number' && Number.isFinite(v) || typeof v === 'boolean') : [];
  return {
    sql: c.args.sql,
    sql_parameters: parameters,
    sql_provenance: 'actual_query_sql_tool_call'
  };
}
function dataOf(call) {
  const v = call.value;
  return presentableData.has(call.name) && good.has(call.audit?.status) && !call.audit?.code && rid.test(call.audit?.request_id ?? '') && v?.request_id === call.audit.request_id && v?.ok === true && (call.name !== 'query_sql' || v.business_sql_executed === true && !['metadata', 'mixed'].includes(v.result_shape)) && Array.isArray(v.columns) && v.columns.length <= 24 && unique(v.columns) && v.columns.every(c => typeof c === 'string') && Array.isArray(v.rows) && v.rows.length <= 100 && v.rows.every(r => Array.isArray(r) && r.length === v.columns.length);
}
function evidenceOf(c) {
  return {
    id: c.observation_id,
    tool: c.name,
    execution_status: c.audit.status,
    observed_at: c.audit.observed_at,
    source_kind: c.name === 'business_ontology' ? 'ontology_declaration' : c.audit.provider === 'openmetadata' ? 'catalog_declaration' : presentableData.has(c.name) ? 'warehouse_result' : 'warehouse_metadata',
    ...(c.audit.request_id ? {
      request_id: c.audit.request_id
    } : {}),
    ...(c.audit.code ? {
      code: c.audit.code
    } : {}),
    ...(c.scope?.resource ? {
      resource: c.scope.resource
    } : {}),
    ...(typeof c.args?.query_ref === 'string' && /^[a-f0-9]{64}$/.test(c.args.query_ref) ? {
      query_ref: c.args.query_ref
    } : {}),
    ...(c.name === 'business_ontology' && typeof c.value?.version === 'string' ? {
      ontology_version: c.value.version
    } : {}),
    ...(c.name === 'business_ontology' && typeof c.value?.extension_revision === 'string' ? {
      ontology_revision: c.value.extension_revision
    } : {}),
    ...(c.name === 'business_ontology' && /^[a-f0-9]{64}$/.test(c.value?.base_sha256 ?? '') ? {
      ontology_base_sha256: c.value.base_sha256
    } : {}),
    ...(c.name === 'business_ontology' && Number.isInteger(c.value?.mapping_revision) && c.value.mapping_revision > 0 && c.value.mapping_revision <= 2147483647 ? {
      mapping_revision: c.value.mapping_revision
    } : {}),
    ...sqlEvidence(c),
    digest: hash([c.name, c.args, c.value, c.audit])
  };
}
function valueOf(cell, datasets) {
  const d = datasets.find(x => x.id === cell.dataset);
  const i = d?.columns.findIndex(c => c.key === cell.column) ?? -1;
  require(d && i >= 0 && cell.row < d.rows.length, 'ANALYSIS_CELL_UNKNOWN');
  return d.rows[cell.row][i];
}
function calculation(spec, datasets) {
  const values = spec.operands.map(c => {
    const d = datasets.find(x => x.id === c.dataset);
    require(d?.coverage === 'complete_returned_result', 'ANALYSIS_CALC_PARTIAL');
    const v = valueOf(c, datasets);
    // Inputs already in the tool return; exact decimal strings only within the plotting precision contract.
    const n = chartNumber(v);
    require(n !== undefined, 'ANALYSIS_CALC_NOT_NUMERIC');
    return n;
  });
  require(unique(spec.operands.map(c => JSON.stringify(c))), 'ANALYSIS_CALC_DUPLICATE');
  require(!['difference', 'change_percent'].includes(spec.operation) || values.length === 2, 'ANALYSIS_CALC_ARITY');
  const decimals = spec.decimals ?? 2;
  const value = decimalCalculation(spec.operation, values, decimals);
  require(value !== undefined, 'ANALYSIS_CALC_ZERO_DENOMINATOR');
  require(Number.isFinite(value) && Math.abs(value) <= 1e12, 'ANALYSIS_CALC_RANGE');
  return {
    ...spec,
    decimals,
    value,
    precision: 'rounded_to_' + decimals + '_decimal_places',
    semantic_status: 'model_selected_operands'
  };
}
export function buildAnalysisResult(draft, calls, context) {
  validate(analysisDraftSchema, draft);
  if (draft.scope.time_window) {
    const t = draft.scope.time_window,
      iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;
    require(iso.test(t.start) && iso.test(t.end_exclusive) && Number.isFinite(Date.parse(t.start)) && Date.parse(t.start) < Date.parse(t.end_exclusive), 'ANALYSIS_TIME_WINDOW_INVALID');
    try {
      new Intl.DateTimeFormat('en', {
        timeZone: t.timezone
      });
    } catch {
      throw Error('ANALYSIS_TIMEZONE_INVALID');
    }
  }
  require(Array.isArray(calls) && unique(calls.map(c => c.observation_id)), 'ANALYSIS_OBSERVATIONS_INVALID');
  const byId = new Map(calls.map(c => [c.observation_id, c]));
  require(unique(draft.evidence_refs) && draft.evidence_refs.every(r => byId.has(r)), 'ANALYSIS_EVIDENCE_UNKNOWN');
  const chosen = new Set(draft.evidence_refs);
  const get = ref => {
    require(chosen.has(ref), 'ANALYSIS_EVIDENCE_NOT_SELECTED');
    return byId.get(ref);
  };
  const allIds = [...draft.datasets, ...(draft.calculations ?? []), ...(draft.findings ?? []), ...(draft.insights ?? [])].map(x => x.id);
  require(unique(allIds) && allIds.every(id => !byId.has(id)), 'ANALYSIS_ID_DUPLICATE');
  const evidence = draft.evidence_refs.map(r => evidenceOf(get(r)));
  let charts = 0;
  const automaticCharts = [];
  const datasets = draft.datasets.map(spec => {
    const c = get(spec.observation_id),
      v = c.value;
    require(dataOf(c), 'ANALYSIS_DATASET_UNAVAILABLE');
    // A chart can reference a real result column without the model repeating that
    // column in the table projection. Keep the chart binding strict, but make the
    // projection complete for every column used by the chart.
    const columns = [...spec.columns];
    const chartKeys = spec.chart ? [spec.chart.label_column, spec.chart.value_column, ...(spec.chart.type === 'pie' ? [] : [spec.chart.comparison_column])].filter(Boolean) : [];
    for (const key of chartKeys) {
      if (columns.some(column => column.key === key)) continue;
      columns.push({
        key,
        label: key,
        ...(key === spec.chart.value_column || key === spec.chart.comparison_column ? {
          unit: spec.chart.unit
        } : {})
      });
    }
    const keys = columns.map(x => x.key);
    require(columns.length <= 24 && unique(keys) && keys.every(k => v.columns.includes(k) && !forbidden.test(k)), 'ANALYSIS_COLUMN_INVALID');
    const indices = keys.map(k => v.columns.indexOf(k));
    const rows = v.rows.map(row => indices.map(i => row[i]));
    require(rows.every(row => row.every(cellValue)), 'ANALYSIS_CELL_INVALID');
    const buildChart = (shape, title) => {
      const {
        label_column,
        value_column,
        type,
        unit
      } = shape;
      const {
        comparison_column,
        view
      } = type === 'pie' ? {} : shape;
      const source = {
        request_id: c.audit.request_id,
        label_column,
        value_column,
        ...(comparison_column ? {
          comparison_column
        } : {})
      };
      const i = keys.indexOf(label_column),
        j = keys.indexOf(value_column),
        k = keys.indexOf(comparison_column);
      if (i < 0 || j < 0 || i === j || Boolean(view) !== Boolean(comparison_column) || comparison_column && (k < 0 || k === i || k === j)) return {
        code: 'ANALYSIS_CHART_COLUMN'
      };
      const candidate = {
        type,
        title,
        unit,
        labels: rows.map(r => chartCategory(r[i], label_column)),
        values: rows.map(r => chartNumber(r[j])),
        source
      };
      if (view) {
        candidate.view = view;
        if (view === 'comparison') candidate.baseline_values = rows.map(r => chartNumber(r[k]));else {
          const derived = verifier.contribution(source);
          if (derived.code) return {
            code: derived.code
          };
          candidate.labels = derived.points.map(([label]) => label);
          candidate.values = derived.points.map(([, value]) => value);
          if (derived.subset) candidate.title = title.slice(0, 51) + '（主要变化项）';
        }
      }
      const max = type === 'line' ? 36 : type === 'pie' ? 10 : 16;
      if (!complete || candidate.title.length > 60 || unit.length > 16 || candidate.labels.length > max || !candidate.labels.every(l => typeof l === 'string' && l.length <= 96) || !candidate.values.every(Number.isFinite) || candidate.baseline_values && !candidate.baseline_values.every(Number.isFinite) || Buffer.byteLength(JSON.stringify(candidate)) > 8000) return {
        code: 'CHART_PLAN_DATA_INVALID'
      };
      const proof = verifier.verify(candidate);
      return proof.request_id ? {
        chart: candidate
      } : {
        code: proof.code ?? 'CHART_EVIDENCE_MISMATCH'
      };
    };
    const complete = c.audit.status !== 'partial_success' && v.truncated === false && Array.isArray(v.truncated_cells) && v.truncated_cells.length === 0;
    const coverage = complete ? 'complete_returned_result' : 'partial_or_unverified_returned_result';
    const verifier = context.chartEvidence ?? new ChartEvidence();
    if (!context.chartEvidence && c.name === 'query_sql') verifier.observe(c.args, v);
    if (spec.primary_columns) require(unique(spec.primary_columns) && spec.primary_columns.every(key => keys.includes(key)), 'ANALYSIS_PRIMARY_COLUMN');
    let chart,
      chart_status = 'not_requested';
    const operation = context.operation;
    const suitable = complete && c.name === 'query_sql' && rows.length >= 2 && ['comparison', 'ranking', 'trend', 'composition', 'contribution'].includes(operation);
    const automatic = [];
    if (suitable) {
      const options = verifier.chartOptions(c.audit.request_id).filter(o => keys.includes(o.label_column) && keys.includes(o.value_column));
      if (operation === 'contribution') {
        for (const current of options) {
          if (current.aggregation !== 'conditional_sum' || current.unit.length > 16) continue;
          for (const base of options) {
            if (base.label_column !== current.label_column || base.measure !== current.measure || base.unit !== current.unit || base.aggregation !== 'conditional_sum' || base.windows[0][1] >= current.windows[0][0]) continue;
            const metric = current.unit === 'CNY' ? '人民币应收' : current.unit === '件' ? '销量' : columns.find(c => c.key === current.value_column).label;
            automatic.push({
              type: 'bar',
              title: `${columns.find(c => c.key === current.label_column).label}${metric}变化`,
              unit: current.unit,
              label_column: current.label_column,
              value_column: current.value_column,
              comparison_column: base.value_column,
              view: 'change'
            });
          }
        }
      } else {
        const type = operation === 'trend' ? 'line' : operation === 'composition' ? 'pie' : 'bar';
        for (const option of options) {
          if (!option.eligible_types && !['bar', 'line'].includes(type) || option.eligible_types && !option.eligible_types.includes(type)) continue;
          const unit = columns.find(c => c.key === option.value_column)?.unit;
          if (!unit) continue;
          automatic.push({
            type,
            unit,
            title: spec.title,
            label_column: option.label_column,
            value_column: option.value_column
          });
        }
      }
    }
    if (spec.chart) {
      const planned = charts < 3 ? buildChart(spec.chart, spec.title) : {
        code: 'CHART_LIMIT'
      };
      chart = planned.chart;
      chart_status = chart ? 'bound_current_result' : 'table_fallback';
      if (chart) charts++;
      context.onChartDecision?.({
        status: chart ? 'agent_selected' : 'plan_rejected',
        code: planned.code,
        request_id: c.audit.request_id
      });
    }
    if (!chart) for (const option of automatic) {
      const built = buildChart(option, option.title);
      if (built.chart) automaticCharts.push({
        dataset: spec.id,
        chart: built.chart
      });
    }
    return {
      id: spec.id,
      evidence_id: c.observation_id,
      title: spec.title,
      columns: copy(columns),
      rows,
      coverage,
      ...(spec.primary_columns ? {
        primary_columns: spec.primary_columns
      } : {}),
      shape: v.result_shape ?? 'unknown',
      chart_status,
      ...(chart ? {
        chart
      } : {})
    };
  });
  // Fall back only to verified evidence already selected for this report.
  // For contribution prefer the unique monetary measure, otherwise keep ambiguity visible.
  const preferred = context.operation === 'contribution' && automaticCharts.some(x => x.chart.unit === 'CNY') ? automaticCharts.filter(x => x.chart.unit === 'CNY') : automaticCharts;
  if (charts === 0 && preferred.length === 1) {
    const candidate = preferred[0];
    const dataset = datasets.find(d => d.id === candidate.dataset);
    dataset.chart = candidate.chart;
    dataset.chart_status = 'bound_current_result';
    context.onChartDecision?.({
      status: 'derived_from_evidence',
      request_id: dataset.chart.source.request_id
    });
  } else if (charts === 0) {
    context.onChartDecision?.({
      status: preferred.length ? 'eligible_not_selected' : context.intent === 'metric_query' ? 'simple_no_chart' : 'no_verified_candidate'
    });
  }
  const semantic_refs = (draft.semantic_refs ?? []).map(s => {
    const c = get(s.observation_id),
      v = c.value;
    require(c.name === 'business_ontology' && good.has(c.audit.status) && !c.audit.code && typeof v?.version === 'string', 'ANALYSIS_SEMANTIC_UNAVAILABLE');
    const node = [v.node, ...(Array.isArray(v.items) ? v.items.map(x => x?.node ?? x?.neighbor ?? x) : []), ...(Array.isArray(v.relations?.items) ? v.relations.items.map(x => x?.neighbor) : [])].find(n => n?.id === s.node_id);
    require(node, 'ANALYSIS_SEMANTIC_UNKNOWN');
    const state = node.evidence?.status ?? node.evidence_status,
      source = node.evidence?.source_ref ?? node.evidence_ref;
    const spec = v.node?.id === node.id ? [v.enrichment?.metric_spec, v.enrichment?.process_spec, v.enrichment?.scenario_spec, v.enrichment?.rule_spec, v.enrichment?.object_profile].find(Boolean) : null;
    const approval = spec?.approval?.status ?? node.approval_status;
    return {
      evidence_id: s.observation_id,
      node_id: s.node_id,
      ontology_version: v.version,
      kind: node.kind ?? 'unknown',
      role: s.role ?? 'related',
      status: 'declared',
      ...(Number.isInteger(v.mapping_revision) && v.mapping_revision > 0 && v.mapping_revision <= 2147483647 ? {
        mapping_revision: v.mapping_revision
      } : {}),
      ...(['unknown', 'candidate', 'declared', 'scoped_verified'].includes(state) ? {
        ontology_evidence_status: state
      } : {}),
      ...(typeof source === 'string' && source.length <= 400 && source.trim() ? {
        ontology_evidence_ref: source
      } : {}),
      ...(['unknown', 'draft', 'approved', 'retired'].includes(approval) ? {
        ontology_approval_status: approval
      } : {}),
      ...(/^[a-f0-9]{64}$/.test(node.semantic_spec_sha256 ?? '') ? {
        ontology_spec_sha256: node.semantic_spec_sha256
      } : {}),
      ...(typeof v.extension_revision === 'string' ? {
        ontology_revision: v.extension_revision
      } : {}),
      ...(/^[a-f0-9]{64}$/.test(v.base_sha256 ?? '') ? {
        ontology_base_sha256: v.base_sha256
      } : {})
    };
  });
  const calculations = (draft.calculations ?? []).map(s => calculation(s, datasets));
  const kpis = (draft.kpis ?? []).map(k => {
    require(Boolean(k.cell) !== Boolean(k.calculation), 'ANALYSIS_KPI_REFERENCE');
    const calc = calculations.find(x => x.id === k.calculation);
    const value = k.cell ? valueOf(k.cell, datasets) : calc?.value;
    require(value !== undefined && (value === null || chartNumber(value) !== undefined || typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value)), 'ANALYSIS_KPI_VALUE_INVALID');
    let comparison;
    if (k.baseline && k.cell) {
      const current = datasets.find(d => d.id === k.cell.dataset),
        baseline = datasets.find(d => d.id === k.baseline.dataset);
      const now = chartNumber(value),
        prior = chartNumber(valueOf(k.baseline, datasets));
      if (now !== undefined && prior !== undefined && current?.coverage === 'complete_returned_result' && baseline?.coverage === 'complete_returned_result' && current.columns.find(c => c.key === k.cell.column)?.unit === k.unit && baseline.columns.find(c => c.key === k.baseline.column)?.unit === k.unit) {
        comparison = {
          baseline: k.baseline,
          value: prior,
          change: decimalCalculation('difference', [now, prior]),
          change_percent: prior > 0 ? decimalCalculation('change_percent', [now, prior], 1) : null
        };
      }
    }
    return {
      label: k.label,
      unit: k.unit,
      ...(comparison ? {
        comparison
      } : {}),
      ...(k.cell ? {
        cell: k.cell
      } : {
        calculation: k.calculation
      }),
      value,
      source_status: k.cell ? datasets.find(x => x.id === k.cell.dataset).coverage : calc.precision
    };
  });
  const refIds = new Set([...datasets.map(x => x.id), ...calculations.map(x => x.id), ...evidence.map(x => x.id)]);
  const findings = (draft.findings ?? []).map(f => {
    require(unique(f.refs) && f.refs.every(r => refIds.has(r)), 'ANALYSIS_FINDING_REF');
    if (f.status === 'descriptive') require(f.refs.some(r => datasets.some(d => d.id === r && d.rows.length) || calculations.some(d => d.id === r)), 'ANALYSIS_FINDING_DATA_REQUIRED');
    return {
      ...f,
      verification: 'model_authored_not_entailment_verified'
    };
  });
  const insights = (draft.insights ?? []).map(i => {
    require(unique(i.finding_ids) && i.finding_ids.every(id => findings.some(f => f.id === id)), 'ANALYSIS_INSIGHT_FINDING_REF');
    return {
      ...i,
      status: 'candidate',
      verification: 'requires_business_review'
    };
  });
  const limitations = [...draft.limitations];
  if (context.capture_truncated) limitations.push('本轮证据捕获达到上限，未覆盖全部调用。');
  if (evidence.some(e => !good.has(e.execution_status))) limitations.push('所选证据包含失败或未确认调用，不代表业务为零。');
  if (datasets.some(d => d.coverage !== 'complete_returned_result')) limitations.push('部分结果的返回完整性未确认；不得视为完整业务总体。');
  if (!datasets.length) limitations.push('本结构化结果不含可展示的数仓结果。');
  limitations.push('统计范围和业务口径由 Agent 根据证据陈述；回执绑定仅验证返回结果，不证明口径、源端同步或推断因果。');
  const result = {
    schema_version: VERSION,
    type: 'AnalysisResult',
    id: randomUUID(),
    created_at: new Date(context.now ?? Date.now()).toISOString(),
    trace_id: context.trace_id ?? null,
    intent: context.intent ?? null,
    operation: context.operation ?? null,
    depth: context.depth ?? 'auto',
    title: draft.title,
    scope: copy(draft.scope),
    answer: {
      text: draft.answer,
      verification: 'model_authored'
    },
    evidence,
    datasets,
    semantic_refs,
    calculations,
    kpis,
    findings,
    insights,
    limitations: [...new Set(limitations)]
  };
  validate(analysisResultSchema, result);
  freeze(result);
  minted.add(result);
  return result;
}
export const analysisDigest = hash;
