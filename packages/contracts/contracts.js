// Versioned public contract. Schema and runtime validation share one definition.
export const VERSION = '1.0.0';
const str = (maxLength = 240, minLength = 1) => ({
  type: 'string',
  minLength,
  maxLength
});
const obj = (properties, required = Object.keys(properties)) => ({
  type: 'object',
  additionalProperties: false,
  properties,
  required
});
const arr = (items, maxItems, minItems = 0) => ({
  type: 'array',
  items,
  maxItems,
  minItems
});
const en = (...values) => ({
  type: 'string',
  enum: values
});
const integer = (minimum, maximum) => ({
  type: 'integer',
  minimum,
  maximum
});
const id = {
  ...str(48),
  pattern: '^[A-Za-z][A-Za-z0-9_.:-]{0,47}$'
};
const observation = {
  ...str(3),
  pattern: '^o(?:[1-9]|1[0-9]|20)$'
};
const ids = (max = 12, min = 1) => arr(id, max, min);
const cell = obj({
  dataset: id,
  row: integer(0, 99),
  column: str(128)
});
const timeWindow = obj({
  start: {
    ...str(40),
    description: '完整 ISO 8601 起始时刻，包含秒和 UTC 偏移，例如 2026-01-01T00:00:00+08:00。'
  },
  end_exclusive: {
    ...str(40),
    description: '完整 ISO 8601 排他结束时刻，包含秒和 UTC 偏移。'
  },
  timezone: {
    ...str(80),
    description: '业务 IANA 时区，例如 Asia/Shanghai。'
  }
});
const scope = obj({
  subject: str(),
  objective: str(400),
  period: str(160),
  grain: str(160),
  definition: str(500),
  source_note: str(320),
  time_window: timeWindow,
  dimensions: arr(str(128), 12),
  filters: arr(str(160), 12)
}, ['subject', 'objective', 'period', 'grain', 'definition']);
const column = obj({
  key: str(128),
  label: str(128),
  unit: str(32)
}, ['key', 'label']);
const comparisonView = en('comparison', 'change');
const optionalValue = s => ({
  anyOf: [s, {
    type: 'null'
  }]
});
const chart = obj({
  view: {
    ...optionalValue(comparisonView),
    description: '仅两期柱状图填写，环图与普通图传 null。'
  },
  comparison_column: {
    ...optionalValue(str(128)),
    description: '仅两期柱状图填写实际基期列，其余传 null。'
  },
  type: en('bar', 'line', 'pie'),
  label_column: str(128),
  value_column: str(128),
  unit: str(32)
}, ['type', 'label_column', 'value_column', 'unit']);
const dataset = obj({
  id,
  observation_id: observation,
  title: str(),
  columns: arr(column, 24, 1),
  primary_columns: arr(str(128), 4, 1),
  chart: {
    ...optionalValue(chart),
    description: '仅对真实可图表化的多行结果设置；其他情况传 null。'
  }
}, ['id', 'observation_id', 'title', 'columns']);
const semantic = obj({
  observation_id: observation,
  node_id: str(160),
  role: en('subject', 'metric', 'dimension', 'scenario', 'process', 'rule', 'related')
}, ['observation_id', 'node_id']);
const calc = obj({
  id,
  label: str(128),
  operation: en('sum', 'difference', 'ratio_percent', 'change_percent'),
  operands: arr(cell, 100, 2),
  unit: str(32),
  decimals: integer(0, 6)
}, ['id', 'label', 'operation', 'operands', 'unit']);
const kpi = obj({
  baseline: optionalValue(cell),
  label: str(128),
  unit: str(32),
  cell: {
    ...optionalValue(cell),
    description: '直接引用真实单元格；计算指标传 null。'
  },
  calculation: {
    ...optionalValue(id),
    description: '引用已声明的 calculation.id；直接单元格指标传 null。'
  }
}, ['label', 'unit']);
const finding = obj({
  id,
  text: str(500),
  status: en('descriptive', 'inferred', 'hypothesis', 'conflict'),
  refs: ids(12)
});
const insight = obj({
  id,
  title: str(200),
  finding_ids: ids(),
  interpretation: obj({
    status: en('inferred', 'hypothesis', 'unknown'),
    text: str(500)
  }),
  impact: str(400),
  recommendation: obj({
    action: str(400),
    validation: str(400),
    conditions: str(400)
  })
}, ['id', 'title', 'finding_ids', 'interpretation']);
export const analysisDraftSchema = obj({
  title: str(200),
  scope,
  answer: str(500),
  datasets: arr(dataset, 8),
  semantic_refs: arr(semantic, 12),
  calculations: arr(calc, 12),
  kpis: arr(kpi, 8),
  findings: arr(finding, 12),
  insights: arr(insight, 8),
  limitations: arr(str(400), 12),
  evidence_refs: arr(observation, 20)
}, ['title', 'scope', 'answer', 'datasets', 'limitations', 'evidence_refs']);

// Strict subset of JSON Schema used by both model tool and host. No coercion.
export function validate(schema, value, path = '$') {
  const fail = () => {
    throw new Error('ANALYSIS_SCHEMA_INVALID:' + path);
  };
  if (schema.anyOf) {
    for (const variant of schema.anyOf) {
      try {
        return validate(variant, value, path);
      } catch {}
    }
    fail();
  }
  if (Object.hasOwn(schema, 'const') && value !== schema.const) fail();
  if (schema.enum && !schema.enum.includes(value)) fail();
  if (schema.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) fail();
    if (Object.keys(value).some(k => !Object.hasOwn(schema.properties, k)) || schema.required.some(k => !Object.hasOwn(value, k))) fail();
    for (const k of Object.keys(value)) validate(schema.properties[k], value[k], path + '.' + k);
  } else if (schema.type === 'array') {
    if (!Array.isArray(value) || value.length < schema.minItems || value.length > schema.maxItems) fail();
    value.forEach((v, i) => validate(schema.items, v, path + '[' + i + ']'));
  } else if (schema.type === 'string') {
    if (typeof value !== 'string' || (schema.minLength ?? 0) > 0 && !value.trim() || value.length < (schema.minLength ?? 0) || value.length > (schema.maxLength ?? Infinity) || /[\p{Cc}\p{Cf}]/u.test(schema['x-allow-newlines'] === true ? value.replace(/[\r\n\t]/g, '') : value) || schema.pattern && !new RegExp(schema.pattern).test(value)) fail();
  } else if (schema.type === 'integer') {
    if (!Number.isSafeInteger(value) || value < schema.minimum || value > schema.maximum) fail();
  } else if (schema.type === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) fail();
  } else if (schema.type === 'boolean') {
    if (typeof value !== 'boolean') fail();
  } else if (schema.type === 'null') {
    if (value !== null) fail();
  } else fail();
  return value;
}
export const resultContract = {
  version: VERSION,
  type: 'AnalysisResult',
  identity: ['id', 'created_at', 'trace_id'],
  context: ['intent', 'operation', 'depth', 'scope'],
  evidence: ['id', 'tool', 'execution_status', 'request_id', 'observed_at', 'digest', 'source_kind'],
  content: ['answer', 'datasets', 'semantic_refs', 'calculations', 'kpis', 'findings', 'insights', 'limitations'],
  invariants: ['evidence only from current prepared observation', 'receipt does not prove business correctness', 'never coerce null to zero', 'interpretation is not verified fact', 'only authorized same-turn SQL/parameters may be disclosed; no identity stored in result']
};
const constant = s => ({
  type: 'string',
  const: s
});
const nullable = s => ({
  anyOf: [s, {
    type: 'null'
  }]
});
const stamp = {
  ...str(32),
  pattern: '^\\d{4}-\\d{2}-\\d{2}T'
};
const uuid = {
  ...str(36),
  pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
};
const digest = {
  ...str(64),
  pattern: '^[0-9a-f]{64}$'
};
const evidence = obj({
  id: observation,
  tool: str(80),
  execution_status: str(80),
  observed_at: stamp,
  source_kind: en('ontology_declaration', 'catalog_declaration', 'warehouse_result', 'warehouse_metadata'),
  request_id: {
    ...str(32),
    pattern: '^[0-9a-f]{32}$'
  },
  resource: str(160),
  code: str(80),
  ontology_version: str(160),
  ontology_revision: str(160),
  ontology_base_sha256: digest,
  mapping_revision: integer(1, 2147483647),
  query_ref: digest,
  sql: {
    ...str(16384),
    'x-allow-newlines': true
  },
  sql_parameters: arr({
    anyOf: [str(512, 0), {
      type: 'number'
    }, {
      type: 'boolean'
    }, {
      type: 'null'
    }]
  }, 32),
  sql_provenance: constant('actual_query_sql_tool_call')
}, ['id', 'tool', 'execution_status', 'observed_at', 'source_kind', 'digest'].filter(x => x !== 'digest'));
// add digest as mandatory, also used to detect accidental archive corruption.
evidence.properties.digest = digest;
evidence.required.push('digest');
const dataCell = {
  anyOf: [str(512, 0), {
    type: 'number'
  }, {
    type: 'boolean'
  }, {
    type: 'null'
  }]
};
const coverage = en('complete_returned_result', 'partial_or_unverified_returned_result');
const chartSource = obj({
  request_id: {
    ...str(32),
    pattern: '^[0-9a-f]{32}$'
  },
  label_column: str(128),
  value_column: str(128),
  comparison_column: str(128)
}, ['request_id', 'label_column', 'value_column']);
const chartSpec = obj({
  type: en('bar', 'line', 'pie'),
  title: str(60),
  unit: str(16),
  labels: arr(str(96), 36, 2),
  values: arr({
    type: 'number'
  }, 36, 2),
  view: comparisonView,
  baseline_values: arr({
    type: 'number'
  }, 16, 2),
  source: chartSource
}, ['type', 'title', 'unit', 'labels', 'values', 'source']);
const datasetOut = obj({
  id,
  evidence_id: observation,
  title: str(240),
  primary_columns: arr(str(128), 4, 1),
  columns: arr(column, 24, 1),
  rows: arr(arr(dataCell, 24, 1), 100),
  coverage,
  shape: str(32),
  chart_status: en('not_requested', 'bound_current_result', 'table_fallback'),
  chart: chartSpec
}, ['id', 'evidence_id', 'title', 'columns', 'rows', 'coverage', 'shape', 'chart_status']);
const semanticOut = obj({
  evidence_id: observation,
  node_id: str(160),
  ontology_version: str(160),
  kind: str(80),
  role: en('subject', 'metric', 'dimension', 'scenario', 'process', 'rule', 'related'),
  status: constant('declared'),
  ontology_revision: str(160),
  ontology_base_sha256: digest,
  mapping_revision: integer(1, 2147483647),
  ontology_evidence_status: en('unknown', 'candidate', 'declared', 'scoped_verified'),
  ontology_evidence_ref: str(400),
  ontology_spec_sha256: digest,
  ontology_approval_status: en('unknown', 'draft', 'approved', 'retired')
}, ['evidence_id', 'node_id', 'ontology_version', 'kind', 'role', 'status']);
const calcOut = obj({
  ...calc.properties,
  decimals: integer(0, 6),
  value: {
    type: 'number'
  },
  precision: str(80),
  semantic_status: constant('model_selected_operands')
});
const kpiOut = obj({
  comparison: obj({
    baseline: cell,
    value: {
      type: 'number'
    },
    change: {
      type: 'number'
    },
    change_percent: nullable({
      type: 'number'
    })
  }),
  label: str(128),
  unit: str(32),
  cell,
  calculation: id,
  value: dataCell,
  source_status: str(80)
}, ['label', 'unit', 'value', 'source_status']);
const findingOut = obj({
  ...finding.properties,
  verification: constant('model_authored_not_entailment_verified')
});
const candidateOut = obj({
  ...insight.properties,
  status: constant('candidate'),
  verification: constant('requires_business_review')
}, [...insight.required, 'status', 'verification']);
const limitations = arr(str(400), 20);
const resultProps = {
  schema_version: constant(VERSION),
  type: constant('AnalysisResult'),
  id: uuid,
  created_at: stamp,
  trace_id: nullable(str(80)),
  intent: nullable(str(80)),
  operation: nullable(str(80)),
  depth: str(20),
  title: str(200),
  scope,
  answer: obj({
    text: str(500),
    verification: constant('model_authored')
  }),
  evidence: arr(evidence, 20),
  datasets: arr(datasetOut, 8),
  semantic_refs: arr(semanticOut, 12),
  calculations: arr(calcOut, 12),
  kpis: arr(kpiOut, 8),
  findings: arr(findingOut, 12),
  insights: arr(candidateOut, 8),
  limitations
};
export const analysisResultSchema = obj(resultProps);
const component = (type, props, required = Object.keys(props)) => obj({
  type: constant(type),
  ...props
}, ['type', ...required]);
export const reportModelSchema = obj({
  schema_version: constant(VERSION),
  type: constant('ReportModel'),
  analysis_id: uuid,
  analysis_digest: digest,
  title: str(200),
  created_at: stamp,
  intent: nullable(str(80)),
  operation: nullable(str(80)),
  depth: str(20),
  layout_profile: en('asset', 'detail', 'composition', 'trend', 'process', 'diagnostic', 'decision', 'scenario', 'metric', 'general'),
  components: arr({
    anyOf: [component('answer', {
      text: str(500)
    }), component('scope', {
      scope
    }), component('kpis', {
      items: arr(kpiOut, 8, 1)
    }), component('table', {
      detail_only: {
        type: 'boolean'
      },
      dataset_id: id,
      title: str(240),
      primary_columns: arr(str(128), 4, 1),
      columns: arr(column, 24, 1),
      rows: arr(arr(dataCell, 24, 1), 100),
      coverage,
      evidence_id: observation
    }, ['dataset_id', 'title', 'columns', 'rows', 'coverage', 'evidence_id']), component('chart', {
      dataset_id: id,
      title: str(240),
      spec: chartSpec
    }), component('calculations', {
      items: arr(calcOut, 12, 1)
    }), component('findings', {
      items: arr(findingOut, 12, 1),
      detail_only: {
        type: 'boolean'
      }
    }, ['items']), component('insights', {
      items: arr(candidateOut, 8, 1)
    }), component('semantics', {
      items: arr(semanticOut, 12, 1)
    }), component('evidence', {
      items: arr(evidence, 20)
    }), component('limitations', {
      items: limitations
    })]
  }, 32, 3)
});
const knowledgeSchema = obj({
  schema_version: constant(VERSION),
  type: constant('InsightKnowledge'),
  analysis_id: uuid,
  analysis_digest: digest,
  analysis_created_at: stamp,
  candidate_id: id,
  title: str(200),
  scope,
  findings: arr(findingOut, 12, 1),
  interpretation: insight.properties.interpretation,
  impact: str(400),
  recommendation: insight.properties.recommendation,
  semantic_refs: arr(semanticOut, 12),
  limitations,
  evidence: arr(evidence, 20),
  data_manifests: arr(obj({
    id,
    evidence_id: observation,
    columns: arr(column, 24, 1),
    row_count: integer(0, 100),
    coverage,
    shape: str(32),
    digest
  }), 8),
  calculations: arr(calcOut, 12)
}, ['schema_version', 'type', 'analysis_id', 'analysis_digest', 'analysis_created_at', 'candidate_id', 'title', 'scope', 'findings', 'interpretation', 'semantic_refs', 'limitations', 'evidence', 'data_manifests', 'calculations']);
export const insightSchema = obj({
  schema_version: constant(VERSION),
  type: constant('Insight'),
  id: uuid,
  version: integer(1, Number.MAX_SAFE_INTEGER),
  state: en('draft', 'active', 'review_required', 'invalidated', 'superseded'),
  tenant: str(128),
  created_at: stamp,
  updated_at: stamp,
  review_interval_days: integer(1, 366),
  next_review_at: stamp,
  valid_until: nullable(stamp),
  knowledge: knowledgeSchema,
  origin: obj({
    tenant: str(128),
    principal: str(128),
    scope: en('dm', 'group', 'management'),
    chat: str(128)
  }, ['tenant', 'principal', 'scope']),
  links: arr(obj({
    type: en('related_to', 'supports', 'contradicts', 'supersedes', 'superseded_by'),
    target_id: uuid,
    target_version: integer(1, Number.MAX_SAFE_INTEGER)
  }), 101),
  review: obj({
    status: str(80),
    reason: str(500),
    reviewed_at: stamp
  }, ['status'])
});
export const schemas = {
  AnalysisDraft: analysisDraftSchema,
  AnalysisResult: analysisResultSchema,
  ReportModel: reportModelSchema,
  Insight: insightSchema
};
