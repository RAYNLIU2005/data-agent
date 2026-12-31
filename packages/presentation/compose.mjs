import { createHash } from 'node:crypto';
import { explorationLabels, httpStatus, requestId, traceId } from './presentation-status.mjs';
export const VERSION = '1.0';
const statuses = new Set(['success', 'partial', 'needs_clarification', 'blocked', 'error', 'cancelled']);
const skills = new Set(['metadata-query', 'metric-query', 'detail-query', 'aggregation-query']);
const evidenceStates = new Set(['verified', 'observed', 'declared', 'inferred', 'assumed', 'unknown', 'conflicted']);
const confidences = new Set(['high', 'medium', 'low']);
const evidenceTypes = new Set(['metric_definition', 'business_definition', 'business_relation', 'data_source', 'physical_mapping', 'sql_query', 'calculation_rule', 'data_quality', 'execution_record', 'gateway_receipt']);
const sensitiveEvidence = new Set(['data_source', 'physical_mapping', 'sql_query']);
const presentations = new Set(['comparison', 'trend', 'ranking', 'anomaly', 'distribution', 'correlation', 'composition', 'funnel', 'heatmap', 'process', 'cross_domain']);
const mode = {
  direct: 'M1',
  kpi: 'M2',
  detail: 'M3',
  brief: 'M4',
  full: 'M5',
  exception: 'M6'
};
const labels = {
  spend: '花费',
  cost_raw: '花费',
  currency_raw: '原币种',
  date: '日期',
  channel: '渠道',
  source_region: '区域',
  clicks: '点击量',
  impressions: '曝光量',
  ctr: '全部点击率',
  ctr_candidate: '候选点击率'
};
const measures = {
  spend: '',
  cost_raw: '',
  clicks: '次',
  impressions: '次',
  ctr: '%',
  ctr_candidate: '%'
};
const lists = value => Array.isArray(value) ? value : [];
const objects = value => lists(value).filter(item => item && typeof item === 'object' && !Array.isArray(item));
const has = (obj, key) => Object.hasOwn(obj, key);
const str = (v, max = 500) => typeof v === 'string' ? [...v.replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu, '')].slice(0, max).join('').trim() : '';
const stable = (...values) => createHash('sha256').update(JSON.stringify(values)).digest('hex').slice(0, 16);
const scalar = value => value === null || typeof value === 'string' || typeof value === 'number' && Number.isFinite(value) || typeof value === 'boolean';
const statusLabels = {
  verified: '已核验',
  observed: '实际观察',
  declared: '来源声明',
  ...explorationLabels
};
const executionLabels = {
  success: '已完成',
  partial_success: '部分完成',
  empty: '无匹配记录',
  denied: '已拒绝',
  auth_failed: '身份核验失败',
  not_found: '资源不存在',
  not_visible: '授权目录未返回',
  metadata_unavailable: '元数据不可用',
  invalid_request: '请求校验失败',
  unavailable: '服务不可用',
  blocked: '前置条件未满足',
  skipped: '未执行',
  failed: '执行失败',
  timeout: '超时',
  cancelled: '已取消'
};
const directions = new Set(['positive', 'negative', 'neutral', 'context_dependent']);
function columnsFor(input) {
  const cols = lists(input);
  if (!cols.length || cols.length > 50) throw Error('INVALID_COLUMNS');
  const columns = cols.map(value => {
    const col = typeof value === 'string' ? {
      key: value
    } : value;
    const key = str(col?.key ?? col?.name, 80);
    if (!key) throw Error('INVALID_COLUMN');
    return {
      key,
      label: str(col.label, 80) || (has(labels, key) ? labels[key] : key),
      type: str(col.type ?? col.data_type, 48),
      unit: str(col.unit, 24) || (has(measures, key) ? measures[key] : '')
    };
  });
  if (new Set(columns.map(col => col.key)).size !== columns.length) throw Error('DUPLICATE_COLUMN');
  return columns;
}
function tableFrom(r, title) {
  const columns = columnsFor(r.columns);
  if (!Array.isArray(r.rows) || r.rows.length > 500 || r.rows.some(row => !Array.isArray(row) || row.length !== columns.length || row.some(cell => !scalar(cell)))) throw Error('INVALID_ROWS');
  if (r.returned_rows !== undefined && r.returned_rows !== r.rows.length) throw Error('INVALID_RETURNED_ROWS');
  if (r.total_rows !== undefined && (!Number.isSafeInteger(r.total_rows) || r.total_rows < r.rows.length)) throw Error('INVALID_TOTAL_ROWS');
  const order = lists(r.order_by);
  if (order.some(key => !columns.some(col => col.key === key))) throw Error('INVALID_SORT');
  return {
    kind: 'table',
    title,
    columns,
    rows: structuredClone(r.rows),
    returned_rows: r.rows.length,
    total_rows: r.total_rows,
    truncated: !!(r.truncated || r.next_page != null || r.next_offset != null || lists(r.truncated_cells).length),
    order_by: order
  };
}
function dates(r) {
  const items = lists(r.periods).length ? r.periods : r.period ? [r.period] : [];
  return items.map(p => [str(p.start_date ?? p.start, 30), str(p.end_date ?? p.end, 30), str(p.timezone, 48)].filter(Boolean).join(' 至 ')).filter(Boolean);
}
function sources(entry, disclose) {
  return objects(entry.evidence).flatMap((item, i) => {
    const type = evidenceTypes.has(item.type) ? item.type : 'data_source';
    if (type === 'execution_record' || item.visibility === 'internal_only' || !evidenceStates.has(item.status)) return [];
    const id = `${entry.task_id}/e${i + 1}`;
    if (type === 'gateway_receipt') {
      const request_id = requestId(item.request_id);
      const status = httpStatus(item.http_status);
      const code = typeof item.code === 'string' && /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/i.test(item.code) && item.code.length <= 64 ? item.code : '';
      if (!request_id && !code) return [];
      const execution = executionLabels[item.execution_status] ?? '状态未确认';
      const requestedOnly = columns => lists(columns).filter(name => typeof name === 'string' && /^[A-Za-z_][A-Za-z0-9_$]{0,62}$/.test(name)).slice(0, 24).join('、');
      const unknown = requestedOnly(item.unverified_columns);
      const denied = item.execution_status === 'denied' ? requestedOnly(item.denied_columns) : '';
      return [{
        id,
        kind: 'evidence',
        type,
        observation_id: item.observation_id,
        title: str(entry.task_title, 80) || '查询回执',
        status: item.status,
        status_label: execution,
        request_id,
        execution_status: item.execution_status,
        observed_at: item.observed_at,
        visibility: 'expanded',
        content: [status && `HTTP ${status}`, code, denied && `明确拒绝字段：${denied}`, unknown && `待核验字段：${unknown}`, request_id && `请求 ID ${request_id}`].filter(Boolean).join(' · ')
      }];
    }
    const restricted = sensitiveEvidence.has(type) || item.sensitivity !== 'public';
    const sqlTrusted = type !== 'sql_query' || item.executed === true && item.status === 'verified' && !!(item.execution_id || requestId(item.request_id));
    const allowed = sqlTrusted && disclose({
      id,
      task_id: entry.task_id,
      evidence: item
    }) === true;
    const title = allowed || !restricted ? str(item.title, 100) || '分析依据' : '已关联来源依据';
    return [{
      id,
      kind: 'evidence',
      type,
      observation_id: item.observation_id,
      title,
      status: item.status,
      status_label: statusLabels[item.status],
      visibility: !restricted && item.visibility === 'inline' ? 'inline' : 'expanded',
      ...(allowed ? {
        content: str(item.content ?? item.scope, 2500),
        source: str(item.source, 200),
        execution_id: str(item.execution_id ?? item.request_id, 128)
      } : !restricted && item.visibility === 'inline' ? {
        content: str(item.content, 500)
      } : {})
    }];
  });
}
function validationState(entry) {
  const r = entry.result;
  const codes = new Set(objects(entry.errors).map(x => x.code));
  if (entry.execution_status === 'denied' || !entry.execution_status && (codes.has('OBJECT_NOT_GRANTED') || codes.has('PERMISSION_DENIED'))) return 'permission_denied';
  if (entry.status === 'needs_clarification') return 'clarification';
  if (r?.validation?.passed === false || codes.has('VALIDATION_FAILED') || codes.has('INVALID_MAPPING') || codes.has('MAPPING_CONFLICT')) return 'validation_failed';
  if (['blocked', 'skipped'].includes(entry.execution_status)) return 'dependency_blocked';
  if (['blocked', 'error', 'cancelled'].includes(entry.status)) return 'execution_failed';
  if (entry.execution_status === 'empty' || Array.isArray(r?.rows) && !r.rows.length) return 'empty_result';
  return entry.execution_status === 'partial_success' || entry.status === 'partial' || r?.truncated || r?.next_page != null || lists(r?.truncated_cells).length ? 'partial_result' : undefined;
}
const constraints = {
  permission_denied: '当前请求无权读取所需数据。权限生效后可按原范围重查。',
  dependency_blocked: '前置条件未满足，查询未执行。',
  clarification: '需要先确认影响统计结果的口径或范围。',
  validation_failed: '部分字段映射或统计结果未通过核验，受影响的数据未呈现。',
  execution_failed: '部分查询未能完成，涵盖范围以实际返回为准。',
  empty_result: '按本次条件查询无匹配记录，业务指标值未知。',
  partial_result: '本次只获得部分结果，请结合覆盖和截断说明阅读。'
};
function metricBlock(m) {
  const definition = str(m.definition);
  const label = str(m.name ?? m.label ?? m.id, 100);
  if (!label) return;
  const value = m.value;
  if (value !== undefined && (!scalar(value) || typeof value === 'boolean')) throw Error('INVALID_METRIC');
  const change = m.comparison;
  if (change && (!['absolute', 'relative_percent', 'percentage_points'].includes(change.kind) || !scalar(change.value) || change.value === null || typeof change.value === 'boolean' || !scalar(change.baseline) || change.baseline === null || typeof change.baseline === 'boolean')) throw Error('INVALID_COMPARISON');
  return {
    kind: 'metric',
    title: label,
    definition,
    formula: str(m.formula, 500),
    unit: str(m.unit, 30),
    value,
    grain: str(Array.isArray(m.grain) ? m.grain.join('、') : m.grain, 140),
    period: str(m.period ?? m.time?.label ?? m.time, 160),
    dimensions: lists(m.dimensions).map(item => str(item?.name ?? item, 60)).filter(Boolean),
    rules: str(m.calculation_rule ?? m.null_and_zero_rules, 500),
    definition_source: str(m.public_definition_source, 120),
    definition_status: evidenceStates.has(m.definition_status) ? m.definition_status : undefined,
    mapping_status: evidenceStates.has(m.mapping_status) ? m.mapping_status : undefined,
    business_direction: directions.has(m.business_direction) ? m.business_direction : 'context_dependent',
    ...(change ? {
      comparison: {
        kind: change.kind,
        value: change.value,
        baseline: change.baseline,
        period: str(change.period, 80),
        direction: ['up', 'down', 'flat'].includes(change.direction) ? change.direction : undefined
      }
    } : {})
  };
}
const registry = {
  asset_discovery: {
    mode: 'brief',
    order: ['answer', 'entity', 'table', 'graph', 'finding', 'metric']
  },
  metric_definition: {
    mode: 'direct',
    order: ['metric', 'answer', 'finding']
  },
  detail_query: {
    mode: 'detail',
    order: ['answer', 'table', 'finding']
  },
  single_kpi: {
    mode: 'kpi',
    order: ['answer', 'metric', 'table', 'finding', 'chart']
  },
  multidimensional_analysis: {
    mode: 'brief',
    order: ['finding', 'metric', 'chart', 'table', 'answer']
  },
  trend_analysis: {
    mode: 'brief',
    order: ['finding', 'metric', 'chart', 'table', 'answer']
  },
  ranking_analysis: {
    mode: 'brief',
    order: ['answer', 'finding', 'chart', 'table', 'metric']
  },
  anomaly_analysis: {
    mode: 'brief',
    order: ['finding', 'answer', 'chart', 'table', 'metric']
  },
  cross_domain_analysis: {
    mode: 'full',
    order: ['finding', 'metric', 'chart', 'table', 'entity', 'graph', 'answer']
  },
  clarification: {
    mode: 'exception',
    order: ['answer', 'metric', 'finding', 'table']
  },
  validation_failed: {
    mode: 'exception',
    order: ['answer', 'finding', 'metric', 'table']
  },
  dependency_blocked: {
    mode: 'exception',
    order: ['answer', 'finding', 'metric', 'table']
  },
  permission_denied: {
    mode: 'exception',
    order: ['answer', 'finding', 'metric', 'table']
  },
  empty_result: {
    mode: 'exception',
    order: ['answer', 'table', 'metric']
  },
  partial_result: {
    mode: 'exception',
    order: ['answer', 'finding', 'metric', 'table', 'chart']
  },
  execution_failed: {
    mode: 'exception',
    order: ['answer', 'finding', 'metric', 'table']
  },
  exploratory_response: {
    mode: 'direct',
    order: ['answer', 'exploration_note']
  }
};
function selectScenarios(input, report, features, issues) {
  const hints = new Set(lists(input.operations).filter(tag => presentations.has(tag)));
  const intents = new Set(lists(input.intent));
  const normal = [];
  const aggregate = features.aggregation || intents.has('aggregation_query');
  if (aggregate) {
    if (hints.has('cross_domain') || features.themes > 1 && (features.datasets.size > 1 || features.metrics > 3 || features.entities > 3 && features.relations > 1)) normal.push('cross_domain_analysis');
    for (const tag of ['anomaly', 'ranking', 'trend']) if (hints.has(tag)) normal.push(`${tag}_analysis`);
    normal.push(features.dimensions || hints.has('comparison') ? 'multidimensional_analysis' : 'single_kpi');
  }
  if (features.detail || intents.has('detail_query')) normal.push('detail_query');
  if (features.metric || intents.has('metric_query') && !aggregate) normal.push('metric_definition');
  if (features.metadata || intents.has('metadata_discovery') || intents.has('structure_query')) normal.push('asset_discovery');
  const priority = ['permission_denied', 'dependency_blocked', 'clarification', 'validation_failed', 'execution_failed', 'empty_result', 'partial_result'];
  const exception = priority.filter(value => issues.has(value));
  const blockedQuery = (intents.has('aggregation_query') || intents.has('detail_query')) && !features.fulfilledQuery && issues.has('permission_denied');
  const scenarios = blockedQuery || ['blocked', 'needs_clarification', 'failed'].includes(report.completion_status) || !features.hasData ? [...exception, ...normal] : [...normal, ...exception];
  const primary = scenarios[0] ?? (report.completion_status === 'exploration_only' ? 'exploratory_response' : 'partial_result');
  let depth = registry[primary].mode;
  if (primary === 'asset_discovery' && features.smallMetadata) depth = 'direct';
  if (input.depth === 'full' && depth !== 'exception' && !['metric_definition', 'detail_query'].includes(primary)) depth = 'full';
  if (input.depth === 'brief' && depth === 'full') depth = 'brief';
  return {
    primary,
    secondary: [...new Set(scenarios.slice(1))],
    mode: mode[depth],
    hints
  };
}
function chartFor(table, choice, grouping, compositionVerified) {
  if (!table || table.truncated || table.rows.length < 2 || table.rows.length > 24) return;
  const date = table.columns.findIndex(c => c.key === 'date' || c.type === 'date');
  const groups = lists(grouping).map(value => typeof value === 'string' ? value : value?.key).filter(Boolean);
  const x = date >= 0 && choice.hints.has('trend') ? date : table.columns.findIndex(c => groups.includes(c.key));
  const currency = table.columns.findIndex(c => c.key === 'currency_raw' || c.key === 'currency');
  const hasMixedCurrency = currency >= 0 && new Set(table.rows.map(row => row[currency])).size > 1;
  const numeric = index => table.rows.every(row => typeof row[index] === 'number' && Number.isFinite(row[index]) && Math.abs(row[index]) <= 1e15);
  if (x < 0) return;
  const column = table.columns.findIndex((c, i) => i !== x && numeric(i) && !/^(?:source_rows|.*_nonnull)$/u.test(c.key) && (c.type === 'number' || has(measures, c.key)) && !(hasMixedCurrency && (c.key === 'cost_raw' || c.key === 'spend' || c.unit && c.unit !== '%' && c.unit !== '次')));
  if (column < 0) return;
  const names = table.rows.map(row => row[x]);
  if (names.some(name => typeof name !== 'string' || !str(name, 60))) return;
  let type = date === x && choice.hints.has('trend') ? 'line' : 'bar';
  let series;
  if (type === 'line') {
    const duplicateDates = new Set(names).size !== names.length;
    const grouped = duplicateDates ? table.columns.findIndex(c => c.key !== table.columns[x].key && groups.includes(c.key)) : -1;
    if (duplicateDates && grouped < 0) return;
    const datesBySeries = new Map();
    for (const [index, dateValue] of names.entries()) {
      const key = grouped < 0 ? '' : table.rows[index][grouped];
      if (typeof key !== 'string' || key.length > 60 || grouped >= 0 && !key.trim() || !/^\d{4}-\d{2}(?:-\d{2})?$/u.test(dateValue) || datesBySeries.has(key) && datesBySeries.get(key) >= dateValue) return;
      datesBySeries.set(key, dateValue);
    }
    if (datesBySeries.size > 5) return;
    if (grouped >= 0) series = table.columns[grouped].key;
  } else if (new Set(names).size !== names.length) return;
  if (choice.hints.has('composition') && compositionVerified && table.rows.length <= 6 && table.rows.every(row => row[column] >= 0) && table.rows.some(row => row[column] > 0)) type = 'pie';
  if (choice.hints.has('distribution')) type = 'distribution';
  if (!choice.hints.has('trend') && choice.hints.has('correlation')) {
    const comparable = table.columns.map((_, i) => i).filter(i => i !== column && numeric(i) && !/^(?:source_rows|.*_nonnull)$/u.test(table.columns[i].key));
    if (comparable.length) return {
      kind: 'chart',
      title: `${table.columns[comparable[0]].label}与${table.columns[column].label}`,
      type: 'scatter',
      table_id: table.id,
      x_key: table.columns[comparable[0]].key,
      y_key: table.columns[column].key,
      unit: table.columns[column].unit,
      refs: [table.id]
    };
  }
  const unit = table.columns[column].unit || (currency >= 0 && !hasMixedCurrency ? str(table.rows[0][currency], 20) : '');
  return {
    kind: 'chart',
    title: `${table.columns[column].label}${type === 'line' ? '趋势' : type === 'distribution' ? '分布' : '对比'}`,
    type,
    table_id: table.id,
    x_key: table.columns[x].key,
    y_key: table.columns[column].key,
    ...(series ? {
      series_key: series
    } : {}),
    unit,
    refs: [table.id]
  };
}
export function composeReport({
  task,
  results,
  exploration = [],
  discloseEvidence = () => false
}) {
  if (!task || typeof task !== 'object' || !str(task.user_query, 1200) || !Array.isArray(results) || !results.length && !exploration.length || results.length > 24) throw Error('INVALID_REPORT_INPUT');
  if (typeof task.task_id !== 'string' || !task.task_id || task.revision !== undefined && (!Number.isSafeInteger(task.revision) || task.revision < 1)) throw Error('INVALID_REPORT_REVISION');
  const reports = {
    report_id: `R-${stable(task.task_id)}`,
    schema_version: VERSION,
    completion_status: 'success',
    request_id: traceId(task.request_id),
    task_statuses: [],
    metadata: {
      created_at: task.created_at ?? new Date().toISOString(),
      title: str(task.title, 80) || '问数结果',
      domain: str(task.domain, 60),
      scopes: [],
      objects: [],
      periods: [],
      source_task_ids: [],
      revision: task.revision ?? 1
    },
    executive_summary: [],
    sections: [],
    metrics: [],
    findings: [],
    tables: [],
    visualizations: [],
    business_context: {
      entities: [],
      relations: [],
      processes: []
    },
    evidence: [],
    exploration: [],
    limitations: [],
    follow_ups: [],
    references: []
  };
  const blocks = new Map();
  const issues = new Set();
  const features = {
    themes: 0,
    datasets: new Set(),
    metrics: 0,
    dimensions: 0,
    entities: 0,
    relations: 0,
    hasData: false,
    fulfilledQuery: false,
    smallMetadata: false
  };
  const tasks = new Set();
  const opportunities = [];
  const limits = new Map();
  const receipts = new Map();
  const observationEvidence = new Map();
  const context = task.scope;
  if (context?.resource) reports.metadata.scopes.push(str(context.resource, 180));
  if (context?.start_date && context?.end_date) reports.metadata.periods.push(...dates({
    period: context
  }));
  const insert = (entry, block, i) => {
    const item = {
      ...block,
      id: `${block.kind}-${stable(entry.task_id, block.kind, i)}`
    };
    if (blocks.has(item.id)) throw Error('DUPLICATE_BLOCK');
    blocks.set(item.id, item);
    return item;
  };
  for (const entry of results) {
    if (!skills.has(entry?.skill_name) || !statuses.has(entry.status) || typeof entry.task_id !== 'string' || !/^[\w.:-]{1,120}$/u.test(entry.task_id) || tasks.has(entry.task_id)) throw Error('INVALID_PROFESSIONAL_RESULT');
    tasks.add(entry.task_id);
    const r = entry.result;
    let issue = validationState(entry);
    if (entry.status === 'success' && (!r || typeof r !== 'object' || Array.isArray(r))) issue = 'validation_failed';
    if (entry.skill_name === 'aggregation-query' && ['success', 'partial'].includes(entry.status) && r?.validation?.passed !== true) issue = 'validation_failed';
    const numericResult = ['detail-query', 'aggregation-query'].includes(entry.skill_name) && Array.isArray(r?.rows) || objects(r?.metrics).some(metric => metric.value !== undefined);
    if (numericResult && ['success', 'partial'].includes(entry.status) && !objects(entry.evidence).some(e => e.status === 'verified')) issue = 'validation_failed';
    if (issue) issues.add(issue);
    const allowed = !['permission_denied', 'dependency_blocked', 'execution_failed', 'validation_failed'].includes(issue);
    const refs = [...new Set(sources(entry, discloseEvidence).flatMap(({
      observation_id,
      ...e
    }) => {
      if (!allowed && e.type !== 'gateway_receipt') return [];
      const receiptKey = e.type === 'gateway_receipt' && e.request_id ? JSON.stringify([e.request_id, e.title, e.execution_status]) : undefined;
      const existing = receipts.get(receiptKey);
      const id = existing ?? e.id;
      if (!existing) {
        if (receiptKey) receipts.set(receiptKey, id);
        blocks.set(id, e);
        reports.evidence.push(e);
      }
      if (observation_id) {
        const linked = observationEvidence.get(observation_id) ?? [];
        linked.push(id);
        observationEvidence.set(observation_id, linked);
      }
      return [id];
    }))];
    const taskTitle = str(entry.task_title ?? entry.title, 80);
    const resource = str(entry.scope?.resource, 140);
    const taskPeriod = entry.scope?.start_date && entry.scope?.end_date ? dates({
      period: entry.scope
    })[0] : '';
    const execution = issue === 'validation_failed' ? 'failed' : issue === 'empty_result' ? 'empty' : entry.execution_status ?? (entry.status === 'error' ? 'failed' : entry.status === 'partial' ? 'partial_success' : entry.status);
    reports.task_statuses.push({
      task_id: entry.task_id,
      title: taskTitle,
      resource,
      period: taskPeriod,
      execution_status: execution,
      issue,
      evidence_ids: refs
    });
    const section = {
      section_id: `S-${stable(entry.task_id)}`,
      title: str(entry.title, 80),
      objective: str(entry.objective, 150),
      block_refs: [],
      order: reports.sections.length,
      visibility: 'inline'
    };
    const add = (block, i) => {
      const item = insert(entry, {
        ...block,
        refs: [...new Set([...lists(block.refs), ...refs])]
      }, i);
      section.block_refs.push(item.id);
      return item;
    };
    for (const limitation of [issue && {
      message: entry.reason ?? constraints[issue],
      code: issue
    }, ...(allowed ? lists(entry.warnings).map(message => ({
      message,
      code: 'coverage'
    })) : [])].filter(Boolean)) {
      const text = str(limitation.message, 400);
      if (!text) continue;
      const key = JSON.stringify([limitation.code, text]);
      const existing = limits.get(key) ?? {
        kind: 'limitation',
        title: '范围与限制',
        text,
        code: limitation.code,
        labels: new Set(),
        refs: new Set()
      };
      if (limitation.code !== 'coverage') {
        const label = [taskTitle, resource && resource !== context?.resource ? resource : '', taskPeriod && !reports.metadata.periods.includes(taskPeriod) ? taskPeriod : ''].filter(Boolean).join(' · ');
        if (label) existing.labels.add(label);
      }
      refs.forEach(ref => existing.refs.add(ref));
      limits.set(key, existing);
    }
    if (issue === 'clarification') {
      for (const [i, item] of objects(entry.unresolved).entries()) {
        const question = str(item.question ?? item.next, 240);
        if (question) reports.follow_ups.push(insert(entry, {
          kind: 'follow_up',
          title: '请确认',
          text: question,
          refs
        }, i));
      }
    }
    if (!allowed || !r || typeof r !== 'object') continue;
    const dataset = r.dataset ?? r.aggregation_plan?.dataset;
    if (typeof dataset === 'string') features.datasets.add(dataset);
    const scope = str(entry.public_scope ?? r.scope, 180);
    if (scope && (!context?.resource || entry.scope?.resource !== context.resource)) reports.metadata.scopes.push(scope);
    reports.metadata.periods.push(...dates(r));
    const emitTable = (table, i) => {
      const t = add(table, i);
      reports.tables.push(t);
      return t;
    };
    if (entry.skill_name === 'metadata-query') {
      features.metadata = true;
      section.title ||= '可用数据与表结构';
      const datasets = objects(r.datasets);
      datasets.forEach(item => {
        if (typeof item.id === 'string') features.datasets.add(item.id);
      });
      if (datasets.length) emitTable(tableFrom({
        columns: [{
          key: 'asset',
          label: '数据资产'
        }, {
          key: 'purpose',
          label: '用途'
        }, {
          key: 'grain',
          label: '粒度'
        }, {
          key: 'time',
          label: '时间字段'
        }, {
          key: 'status',
          label: '适用性'
        }],
        rows: datasets.map(item => [str(item.public_name ?? item.label ?? item.name, 100) || '已发现的数据集', str(item.purpose, 160), lists(item.grain).join('、') || str(item.grain, 80), str(item.time_field, 70), {
          verified: '已确认',
          candidate_verified: '已验证候选',
          unverified: '尚未验证',
          unsuitable: '不适用'
        }[item.suitability] ?? '尚未验证'])
      }, '候选数据集'), 0);
      const columns = objects(r.columns).filter(item => item.public !== false);
      if (columns.length) emitTable(tableFrom({
        columns: [{
          key: 'field',
          label: '字段名'
        }, {
          key: 'type',
          label: '数据类型'
        }],
        rows: columns.map(item => [str(item.name ?? item.key, 80), str(item.type ?? item.data_type, 48)])
      }, '表结构'), 1);
      features.smallMetadata = columns.length > 0 && !datasets.length && !lists(r.semantic_objects).length;
    }
    if (entry.skill_name === 'metric-query' || entry.skill_name === 'aggregation-query') {
      features.metric ||= entry.skill_name === 'metric-query';
      section.title ||= entry.skill_name === 'metric-query' ? '指标与口径' : '统计结果';
      objects(r.metrics).forEach((item, i) => {
        const block = metricBlock(item);
        if (block && (block.value !== undefined || block.definition || block.formula)) {
          reports.metrics.push(add(block, i));
          features.metrics++;
        }
      });
    }
    if (Array.isArray(r.rows) && r.rows.length && ['detail-query', 'aggregation-query'].includes(entry.skill_name)) {
      const aggregation = entry.skill_name === 'aggregation-query';
      features.detail ||= !aggregation;
      features.aggregation ||= aggregation;
      section.title ||= '查询明细';
      const table = emitTable(tableFrom(r, aggregation ? section.title : '查询明细'), 0);
      features.fulfilledQuery ||= table.rows.length > 0;
      if (aggregation && table.rows.length) opportunities.push({
        table,
        entry,
        section,
        group: r.group_by,
        compositionVerified: r.coverage?.complete === true && r.validation?.composition_total_verified === true
      });
      if (aggregation) features.dimensions += lists(r.group_by).length;
      if (!aggregation && r.filters && typeof r.filters === 'object') {
        const filters = Object.entries(r.filters).filter(([k, v]) => table.columns.some(c => c.key === k) && scalar(v)).map(([k, v]) => `${table.columns.find(c => c.key === k).label} = ${v === null ? '空值' : str(String(v), 80)}`);
        if (filters.length) add({
          kind: 'answer',
          title: '筛选范围',
          text: filters.join(' · ')
        }, 0);
      }
    }
    const entities = objects(r.semantic_objects ?? r.entities);
    const entityIds = new Map();
    entities.slice(0, 12).forEach((item, i) => {
      const title = str(item.label ?? item.name, 80);
      if (!title || !item.id || entityIds.has(item.id) || !['verified', 'declared'].includes(item.status) || !refs.length) return;
      const entity = add({
        kind: 'entity',
        title,
        text: str(item.definition, 300),
        role: str(item.role, 48),
        attributes: lists(item.public_attributes).map(a => str(a, 80)).filter(Boolean)
      }, i);
      reports.business_context.entities.push(entity);
      entityIds.set(item.id, entity.id);
    });
    const relations = [];
    objects(r.relations).slice(0, 20).forEach((rel, i) => {
      if (!['verified', 'declared'].includes(rel.status) || !refs.length || !entityIds.has(rel.source_id) || !entityIds.has(rel.target_id) || !str(rel.type ?? rel.label, 100)) return;
      const src = entityIds.get(rel.source_id),
        target = entityIds.get(rel.target_id);
      const link = insert(entry, {
        kind: 'relation',
        title: str(rel.label ?? rel.type, 100),
        source_id: src,
        target_id: target,
        direction: rel.direction === 'undirected' ? 'undirected' : 'forward',
        type: str(rel.type, 60),
        cardinality: str(rel.cardinality, 30),
        status: rel.status,
        refs: [src, target, ...refs]
      }, i);
      reports.business_context.relations.push(link);
      relations.push(link);
    });
    if (relations.length) {
      const process = relations.every(rel => rel.type === 'precedes');
      const graph = add({
        kind: 'graph',
        title: process ? '业务过程' : '业务关系',
        graph_type: process ? 'process' : 'relations',
        nodes: [...new Set(relations.flatMap(rel => [rel.source_id, rel.target_id]))],
        edges: relations.map(rel => rel.id),
        refs: relations.map(rel => rel.id)
      }, 0);
      if (process) reports.business_context.processes.push(graph.id);
    }
    features.entities += entityIds.size;
    features.relations += relations.length;
    const resultBlocks = section.block_refs.map(id => blocks.get(id));
    objects(r.findings).slice(0, 8).forEach((finding, i) => {
      const support = lists(finding.support).flatMap(s => {
        if (s?.kind === 'metric') return resultBlocks.filter(b => b.kind === 'metric' && b.title === s.name && b.value === s.value && b.value !== undefined).map(b => b.id);
        if (s?.kind === 'cell') return resultBlocks.filter(b => b.kind === 'table' && Number.isInteger(s.row) && b.columns.some((c, j) => c.key === s.column && b.rows[s.row]?.[j] === s.value)).map(b => b.id);
        if (s?.kind === 'relation') return relations.filter(b => b.title === s.name).map(b => b.id);
        return [];
      });
      const claim = str(finding.claim, 360);
      const assertion = finding.assertion;
      if (!claim || !support.length || !['fact', 'observation', 'interpretation', 'hypothesis', 'verified_cause'].includes(assertion) || assertion === 'verified_cause' && !objects(entry.evidence).some(e => e.type === 'data_quality' && e.status === 'verified' && e.supports_causality === true)) return;
      reports.findings.push(add({
        kind: 'finding',
        title: str(finding.title, 100) || '分析发现',
        text: claim,
        assertion,
        ...(confidences.has(finding.confidence) ? {
          confidence: finding.confidence
        } : {}),
        refs: support
      }, i));
    });
    if (section.block_refs.length) {
      reports.sections.push(section);
      features.themes++;
      features.hasData ||= section.block_refs.some(id => blocks.get(id).kind !== 'table' || blocks.get(id).rows.length > 0);
    }
  }
  exploration.forEach((note, i) => {
    const refs = [...new Set(note.observation_refs.flatMap(id => observationEvidence.get(id) ?? []))];
    reports.exploration.push(insert({
      task_id: task.task_id
    }, {
      kind: 'exploration_note',
      title: explorationLabels[note.status],
      status: note.status,
      text: note.text,
      refs
    }, i));
  });
  for (const [key, {
    labels,
    refs,
    ...block
  }] of limits) {
    reports.limitations.push(insert({
      task_id: `limit-${stable(key)}`
    }, {
      ...block,
      text: labels.size ? `${[...labels].join('、')}：${block.text}` : block.text,
      refs: [...refs]
    }, 0));
  }
  reports.metadata.source_task_ids = [...tasks];
  reports.metadata.objects = [...new Set(reports.business_context.entities.map(entity => entity.title))];
  reports.metadata.periods = [...new Set(reports.metadata.periods)];
  reports.metadata.scopes = [...new Set(reports.metadata.scopes)];
  if (issues.has('clarification')) reports.completion_status = 'needs_clarification';else if (features.hasData && [...issues].some(value => value !== 'empty_result')) reports.completion_status = 'partial_success';else if (!features.hasData && (issues.has('permission_denied') || issues.has('dependency_blocked'))) reports.completion_status = 'blocked';else if (!features.hasData && (issues.has('execution_failed') || issues.has('validation_failed'))) reports.completion_status = 'failed';else if (!features.hasData && exploration.length && !issues.size) reports.completion_status = 'exploration_only';
  const choice = selectScenarios(task, reports, features, issues);
  reports.presentation_mode = choice.mode;
  if (['M4', 'M5'].includes(choice.mode)) for (const {
    table,
    entry,
    section,
    group,
    compositionVerified
  } of opportunities.slice(0, 3)) {
    const chart = chartFor(table, choice, group, compositionVerified);
    if (!chart) continue;
    const block = insert(entry, {
      ...chart,
      refs: [table.id, ...table.refs]
    }, 0);
    section.block_refs.push(block.id);
    reports.visualizations.push(block);
  }
  reports.executive_summary = reports.findings.filter(f => ['fact', 'observation'].includes(f.assertion)).slice(0, 3).map(f => f.id);
  if (reports.completion_status === 'exploration_only') {
    const summary = insert({
      task_id: task.task_id
    }, {
      kind: 'answer',
      title: '本轮结论',
      text: '仅有探索性判断，暂无已核验结果。'
    }, 0);
    reports.executive_summary.push(summary.id);
  }
  if (reports.completion_status === 'partial_success' && !reports.executive_summary.length) {
    const metricOnly = reports.metrics.length && reports.tables.length === 0 && reports.business_context.entities.length === 0;
    const text = metricOnly ? '已取得指标口径。数据查询未完成，具体影响见下方。' : '已取得部分结果。未完成事项见下方。';
    const refs = [...new Set((metricOnly ? reports.metrics : reports.sections.flatMap(section => section.block_refs)).flatMap(item => typeof item === 'string' ? lists(blocks.get(item)?.refs) : lists(item.refs)))];
    const summary = insert({
      task_id: task.task_id
    }, {
      kind: 'answer',
      title: '本轮结论',
      text,
      refs
    }, 0);
    reports.executive_summary.push(summary.id);
  }
  reports.references = [...blocks.values()].flatMap(block => lists(block.refs).map(target => ({
    from: block.id,
    to: target
  })));
  for (const link of reports.references) if (!blocks.has(link.to)) throw Error('UNRESOLVED_REFERENCE');
  reports.blocks = Object.fromEntries(blocks);
  return {
    report: reports,
    plan: makePlan(reports, choice)
  };
}
function makePlan(report, choice) {
  const {
    primary,
    secondary,
    mode: outputMode
  } = choice;
  const order = [...new Set([...registry[primary].order, ...secondary.flatMap(s => registry[s].order), 'answer', 'metric', 'finding', 'table', 'entity', 'graph', 'chart'])];
  const ids = new Set();
  const cards = [];
  const addCard = (title, purpose, refs) => {
    const block_refs = refs.filter(id => !ids.has(id) && !!ids.add(id));
    if (block_refs.length || !cards.length) cards.push({
      card_id: `C-${stable(report.report_id, purpose, cards.length)}`,
      title,
      purpose,
      visibility: purpose === 'evidence' ? 'expanded' : 'inline',
      layout: ['M2', 'M5'].includes(outputMode) ? 'adaptive' : 'vertical',
      block_refs
    });
  };
  const limits = report.limitations.map(b => b.id);
  const exploration = report.exploration.map(b => b.id);
  const follow = report.follow_ups.map(b => b.id);
  const sorted = refs => refs.slice().sort((a, b) => order.indexOf(report.blocks[a].kind) - order.indexOf(report.blocks[b].kind));
  const evidence = report.evidence.filter(b => b.content).map(b => b.id);
  if (outputMode === 'M5') {
    addCard(report.metadata.title, 'summary', [...report.executive_summary, ...report.metrics.slice(0, 3).map(m => m.id), ...exploration, ...limits, ...follow]);
    report.sections.forEach(s => addCard(s.title, `section:${s.section_id}`, sorted(s.block_refs)));
    if (evidence.length) addCard('分析依据', 'evidence', evidence);
  } else {
    const content = sorted(report.sections.flatMap(s => s.block_refs));
    addCard(outputMode === 'M1' ? '' : report.metadata.title, 'answer', [...report.executive_summary, ...content, ...exploration, ...limits, ...follow, ...evidence]);
  }
  return {
    plan_id: `P-${stable(report.report_id, report.metadata.revision, primary)}`,
    schema_version: VERSION,
    scenario_version: VERSION,
    channel: 'feishu',
    card_schema_version: '2.0',
    report_id: report.report_id,
    revision: report.metadata.revision,
    layout_strategy: 'mobile_first',
    evidence_policy: 'hybrid',
    presentation_mode: outputMode,
    primary_scenario: primary,
    secondary_scenarios: secondary,
    cards,
    rendering_preferences: {
      max_columns: 6,
      max_rows: 20,
      max_components: 24,
      max_pages: 10,
      max_wire_bytes: 27000,
      visualization: Object.fromEntries(report.visualizations.map(v => [v.id, v.type === 'distribution' ? 'python' : 'vchart']))
    },
    fallback_policy: {
      chart: 'table',
      graph: 'relationships',
      card: 'compact',
      failed_send: 'stop'
    }
  };
}
