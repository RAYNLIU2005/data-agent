import { VERSION, validate, analysisResultSchema, reportModelSchema } from '../contracts/contracts.js';
import { analysisDigest } from './analysis-result.js';
const copy = v => JSON.parse(JSON.stringify(v));
const block = (type, data) => ({
  type,
  ...data
});
// One immutable source snapshot -> content blocks -> channel renderer. Selection
// does not make new queries or make claims; exact values are copied from the result.
export function buildReportModel(a) {
  if (a?.type !== 'AnalysisResult' || a.schema_version !== VERSION) throw Error('ANALYSIS_RESULT_REQUIRED');
  validate(analysisResultSchema, a);
  const layout = a.intent === 'structure_query' || a.intent === 'metadata_discovery' ? 'asset' : a.intent === 'detail_query' ? 'detail' : a.intent === 'decision_analysis' || a.operation === 'decision' ? 'decision' : a.intent === 'diagnostic_analysis' || ['anomaly', 'contribution'].includes(a.operation) ? 'diagnostic' : a.intent === 'process_analysis' || ['funnel', 'cohort'].includes(a.operation) ? 'process' : a.intent === 'scenario_analysis' ? 'scenario' : a.operation === 'trend' ? 'trend' : ['composition', 'ranking', 'comparison', 'distribution'].includes(a.operation) ? 'composition' : a.intent === 'metric_query' ? 'metric' : 'general';
  const answer = block('answer', {
      text: a.answer.text
    }),
    scope = block('scope', {
      scope: a.scope
    }),
    data = [],
    semantics = [],
    interpretation = [],
    technical = [];
  const comparable = a.kpis.filter(k => k.comparison);
  const key = c => JSON.stringify([c.dataset, c.row, c.column]);
  const duplicated = new Set(a.calculations.filter(calc => comparable.some(k => ['difference', 'change_percent'].includes(calc.operation) && calc.operands.length === 2 && key(calc.operands[0]) === key(k.cell) && key(calc.operands[1]) === key(k.comparison.baseline) && (calc.operation === 'difference' ? calc.unit === k.unit && calc.value === k.comparison.change : calc.unit === '%' && calc.value === k.comparison.change_percent))).map(c => c.id));
  const items = a.kpis.filter(k => !duplicated.has(k.calculation));
  const coveredCells = new Set(items.flatMap(k => [k.cell, k.comparison?.baseline].filter(Boolean).map(key)));
  const coveredDatasets = new Set();
  if (items.length) data.push(block('kpis', {
    items: copy(items)
  }));
  for (const d of a.datasets) {
    if (d.chart) data.push(block('chart', {
      dataset_id: d.id,
      title: d.title,
      spec: copy(d.chart)
    }));
    const summarized = d.rows.length === 1 && d.columns.every(c => coveredCells.has(key({
      dataset: d.id,
      row: 0,
      column: c.key
    })));
    if (summarized) coveredDatasets.add(d.id);
    if (summarized && d.columns.length === 1 && a.depth !== 'full') continue;
    data.push(block('table', {
      dataset_id: d.id,
      title: d.title,
      columns: copy(d.columns),
      ...(d.primary_columns ? {
        primary_columns: d.primary_columns
      } : {}),
      rows: copy(d.rows),
      coverage: d.coverage,
      evidence_id: d.evidence_id,
      ...(summarized ? {
        detail_only: true
      } : {})
    }));
  }
  const seen = new Set([a.answer.text.trim()]);
  for (const item of a.findings) {
    const text = item.text.trim();
    if (seen.has(text)) continue;
    seen.add(text);
    const detail = item.status === 'descriptive' && item.refs.every(ref => coveredDatasets.has(ref) || duplicated.has(ref));
    const target = detail ? technical : interpretation;
    let findings = target.find(component => component.type === 'findings');
    if (!findings) {
      findings = block('findings', {
        items: [],
        ...(detail ? {
          detail_only: true
        } : {})
      });
      target.push(findings);
    }
    findings.items.push(copy(item));
  }
  if (a.insights.length) interpretation.push(block('insights', {
    items: copy(a.insights)
  }));
  if (a.semantic_refs.length) semantics.push(block('semantics', {
    items: copy(a.semantic_refs)
  }));
  if (a.calculations.length) technical.push(block('calculations', {
    items: copy(a.calculations)
  }));
  technical.push(block('evidence', {
    items: copy(a.evidence)
  }), block('limitations', {
    items: copy(a.limitations)
  }));
  // Choose reading order based on goal, not question length. No requested facts
  // or limitations are removed; scalar tables already shown in KPI are deduplicated.
  let components;
  if (layout === 'asset') components = [answer, scope, ...semantics, ...data, ...interpretation, ...technical];else components = [answer, ...data.filter(c => c.type === 'kpis'), ...data.filter(c => c.type === 'chart'), ...interpretation, ...data.filter(c => c.type === 'table'), scope, ...semantics, ...technical];
  const report = {
    type: 'ReportModel',
    schema_version: VERSION,
    analysis_id: a.id,
    analysis_digest: analysisDigest(a),
    title: a.title,
    created_at: a.created_at,
    intent: a.intent,
    operation: a.operation,
    depth: a.depth,
    layout_profile: layout,
    components
  };
  validate(reportModelSchema, report);
  return report;
}
