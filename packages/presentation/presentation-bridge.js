import { buildAnalysisResult } from '../analysis-model/analysis-result.js';
import { buildReportModel } from '../analysis-model/report-model.js';
import { renderReport } from '../analysis-model/renderers.js';
export const REPORT_MARKER = '[[analysis-report]]';
export function modelCapability(state, allowKpis = true) {
  return {
    version: '1.0.0',
    supported: !state.scope.resource,
    mode: 'optional',
    marker: REPORT_MARKER,
    persistence: 'disabled_in_feishu',
    evidence_revision: state.revision,
    note: '结构化草案使用 analysis_model.limitations，不同时提供 exploration_notes。time_window 使用包含时区偏移的完整 ISO 时间；参数拒绝可修正后重试，无需重新取数。有效草案可用 marker 交付完整报告。' + (allowKpis ? '用户明确要求指标卡时，也可正常写正文，宿主会附上有效草案中的指标。' : '') + '用户明确要求环形图时，宿主也可将已验证的环形图附在普通正文中。'
  };
}
export function observationDescriptor(c, chartEvidence) {
  const v = c.value;
  const options = chartEvidence?.chartOptions(c.audit.request_id) ?? [];
  return {
    tool: c.name,
    status: c.audit.code ? 'failed' : 'observed',
    execution_status: c.audit.status,
    observation_id: c.observation_id,
    ...(options.length ? {
      verified_chart_columns: options
    } : {}),
    ...(c.audit.request_id ? {
      request_id: c.audit.request_id
    } : {}),
    ...(Array.isArray(v?.columns) && Array.isArray(v?.rows) ? {
      columns: v.columns,
      row_count: v.rows.length,
      result_shape: v.result_shape ?? 'unknown',
      truncated: v.truncated ?? null
    } : {}),
    ...(c.name === 'business_ontology' && v?.version ? {
      ontology_version: v.version,
      ontology_mode: c.args?.mode,
      ...(v.node?.id ? {
        ontology_node_id: v.node.id
      } : {}),
      ...(Number.isInteger(v.mapping_revision) ? {
        mapping_revision: v.mapping_revision,
        mapping_status: v.status
      } : {})
    } : {}),
    ...(c.scope?.resource ? {
      resource: c.scope.resource
    } : {})
  };
}
export function prepareStructuredModel(state, draft, options, now) {
  if (state.scope.resource) throw Error('STRUCTURED_MODEL_SCOPED_PATH_UNAVAILABLE');
  if (!state.prepared || state.preparedRevision !== state.revision) throw Error('STRUCTURED_MODEL_PREPARE_STALE');
  const analysis = buildAnalysisResult(draft, state.calls, {
    ...options,
    chartEvidence: state.chartEvidence,
    trace_id: state.trace,
    capture_truncated: state.truncated === true,
    now
  });
  // Build the report once from the verified current-turn result.
  const report = buildReportModel(analysis);
  const md = renderReport(report, 'document').text;
  // Bound rendering cost. Too large -> original final response remains available.
  if (Buffer.byteLength(md) > 100_000) throw Error('STRUCTURED_MODEL_REPORT_TOO_LARGE');
  return {
    analysis,
    report,
    revision: state.revision
  };
}
export function resolveStructuredModel(state, final, charts, {
  requestedKpis = false,
  requestedPie = false
} = {}) {
  const marker = final.trim() === REPORT_MARKER;
  const valid = state && !state.scope.resource && state.model && state.model.revision === state.revision && state.preparedRevision === state.revision;
  if (!marker) {
    if (!final.trim() || !valid) return null;
    const components = state.model.report.components;
    const kpis = requestedKpis ? components.find(c => c.type === 'kpis')?.items : undefined;
    const pies = requestedPie && charts ? components.filter(c => c.type === 'chart' && c.spec.type === 'pie') : [];
    if (!kpis?.length && pies.length !== 1) return null;
    const pie = pies.length === 1 ? pies[0].spec : undefined;
    return {
      text: pie ? final + '\n\n```dsh-chart\n' + JSON.stringify(pie) + '\n```' : final,
      status: pie ? 'chart_with_answer' : 'kpis_with_answer',
      ...(kpis?.length ? {
        kpis
      } : {})
    };
  }
  if (!valid) return {
    text: '本轮结构化报告未能完成校验。请重试或要求以普通文字返回结果。',
    status: 'unavailable'
  };
  return {
    text: renderReport(state.model.report, 'feishu', {
      charts
    }).text,
    status: 'selected',
    analysis: state.model.analysis,
    report: state.model.report
  };
}
