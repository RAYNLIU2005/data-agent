import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
export const schema = JSON.parse(readFileSync(new URL('./ontology-enrichment.schema.json', import.meta.url), 'utf8'));
export const baseBytes = readFileSync(new URL('./ontology-index.json', import.meta.url));
export const baseHash = createHash('sha256').update(baseBytes).digest('hex');
export const baseModel = JSON.parse(baseBytes);
export const enrichment = JSON.parse(readFileSync(new URL('./ontology-enrichment.json', import.meta.url), 'utf8'));
const own = (v, k) => Object.hasOwn(v, k);
const fail = message => {
  throw Error('INVALID_ONTOLOGY_ENRICHMENT: ' + message);
};
// Implements the exact restricted vocabulary used by the bundled schema, not a general JSON Schema engine.
function structural(v, s, p = '$') {
  if (s.$ref) {
    const target = schema.$defs[s.$ref.split('/').at(-1)];
    if (!target) fail(p + ' unresolved ref');
    return structural(v, target, p);
  }
  if (s.enum && !s.enum.includes(v)) fail(p + ' enum');
  if (s.type === 'object') {
    if (!v || typeof v !== 'object' || Array.isArray(v)) fail(p + ' object required');
    for (const k of s.required ?? []) if (!own(v, k)) fail(p + '.' + k + ' required');
    for (const [k, x] of Object.entries(v)) {
      if (!own(s.properties, k)) fail(p + '.' + k + ' unknown');
      structural(x, s.properties[k], p + '.' + k);
    }
  } else if (s.type === 'array') {
    if (!Array.isArray(v) || v.length < (s.minItems ?? 0) || v.length > (s.maxItems ?? Infinity)) fail(p + ' array bounds');
    if (s.uniqueItems && new Set(v.map(x => JSON.stringify(x))).size !== v.length) fail(p + ' duplicate values');
    v.forEach((x, i) => structural(x, s.items, p + '[' + i + ']'));
  } else if (s.type === 'string') {
    if (typeof v !== 'string' || !v.trim() || v.length < (s.minLength ?? 0) || v.length > (s.maxLength ?? Infinity) || s.pattern && !new RegExp(s.pattern).test(v)) fail(p + ' invalid string');
  } else if (s.type === 'boolean') {
    if (typeof v !== 'boolean') fail(p + ' boolean required');
  } else fail(p + ' unsupported schema vocabulary');
}
const requiredByKind = {
  aggregates: ['description', 'identity'],
  behaviors: ['before', 'after'],
  rules: ['scope', 'expression', 'effectivePeriod'],
  scenarios: [],
  roles: [],
  flows: ['description'],
  metrics: ['grain', 'formula', 'status'],
  reports: [],
  mappings: ['status', 'grain'],
  enterprises: ['description'],
  domains: ['description'],
  goals: ['description'],
  capabilities: ['description'],
  offerings: ['description'],
  applications: ['description'],
  value_streams: ['description']
};
export const architectureRelations = {
  containsDomain: [['enterprises'], ['domains']],
  pursuesGoal: [['domains'], ['goals']],
  hasCapability: [['domains'], ['capabilities']],
  realizesCapability: [['value_streams'], ['capabilities']],
  measuresGoal: [['metrics'], ['goals']],
  usesBusinessObject: [['capabilities'], ['aggregates']],
  usesFlow: [['capabilities'], ['flows']],
  usesMetric: [['capabilities'], ['metrics']],
  offers: [['enterprises'], ['offerings']],
  supportedByCapability: [['offerings'], ['capabilities']],
  supportedByApplication: [['capabilities'], ['applications']],
  supportsScenario: [['capabilities'], ['scenarios']]
};
const architectureKinds = new Set(['enterprises', 'domains', 'goals', 'capabilities', 'offerings', 'applications', 'value_streams']);
export function validateAndMerge(base, overlay, expectedBaseHash) {
  structural(overlay, schema);
  if (overlay.base_model_version !== base.version || overlay.base_sha256 !== expectedBaseHash) fail('base model version or digest mismatch');
  const nodes = new Map(),
    edgeIds = new Map();
  for (const n of base.nodes) {
    if (nodes.has(n.id)) fail('duplicate base id ' + n.id);
    nodes.set(n.id, n);
  }
  const evidence = (x, label) => {
    if (x.evidence.status === 'scoped_verified' && (!x.evidence.observed_at || !x.evidence.scope.trim())) fail(label + ' scoped verification needs time and scope');
    if (x.approval?.status === 'approved' && (!x.approval.version || !x.approval.source_ref || !x.approval.effective_period)) fail(label + ' approval needs version/source/effectivity');
  };
  for (const n of overlay.nodes) {
    if (nodes.has(n.id)) fail('cannot overwrite node ' + n.id);
    for (const k of requiredByKind[n.kind]) if (!own(n, k)) fail(n.id + ' missing ' + k);
    evidence(n, n.id);
    nodes.set(n.id, n);
  }
  const requireNode = (id, kinds, label) => {
    const n = nodes.get(id);
    if (!n || kinds && !kinds.includes(n.kind)) fail(label + ' invalid node ' + id);
    return n;
  };
  const requireNodes = (ids, kinds, label) => ids.forEach(x => requireNode(x, kinds, label));
  for (const e of [...base.edges, ...overlay.edges]) {
    requireNode(e.src, null, 'edge source');
    requireNode(e.dst, null, 'edge target');
    if (e.id) {
      if (edgeIds.has(e.id)) fail('duplicate edge id ' + e.id);
      edgeIds.set(e.id, e);
    }
  }
  const edgeKeys = new Set(base.edges.map(e => JSON.stringify([e.src, e.dst, e.relation, e.id ?? ''])));
  const edgeTriples = new Set(base.edges.map(e => JSON.stringify([e.src, e.dst, e.relation])));
  for (const e of overlay.edges) {
    const k = JSON.stringify([e.src, e.dst, e.relation, e.id]);
    const triple = JSON.stringify([e.src, e.dst, e.relation]);
    if (edgeKeys.has(k) || edgeTriples.has(triple)) fail('duplicate/overwritten edge ' + e.id);
    edgeKeys.add(k);
    edgeTriples.add(triple);
    evidence(e, e.id);
    const a = nodes.get(e.src).kind,
      b = nodes.get(e.dst).kind;
    if (architectureKinds.has(a) || architectureKinds.has(b) || own(architectureRelations, e.relation)) {
      const contract = architectureRelations[e.relation];
      if (!contract || !contract[0].includes(a) || !contract[1].includes(b)) fail(e.id + ' invalid architecture relation endpoints');
    }
    const isObject = nodes.get(e.src).kind === 'aggregates' && nodes.get(e.dst).kind === 'aggregates';
    if (isObject !== Boolean(e.cardinality) || isObject && !e.referenceField || !isObject && e.referenceField) fail(e.id + ' invalid relation cardinality/reference');
  }
  const allEdges = [...base.edges, ...overlay.edges];
  function unique(records, key, label, kind) {
    const seen = new Set();
    for (const x of records) {
      if (seen.has(x[key])) fail('duplicate ' + label + ' ' + x[key]);
      seen.add(x[key]);
      if (kind) requireNode(x[key], [kind], label);
      evidence(x, label);
    }
  }
  for (const x of overlay.aliases) {
    requireNode(x.node_id, null, 'alias');
    evidence(x, 'alias');
  }
  unique(overlay.aliases, 'node_id', 'alias', null);
  unique(overlay.physical_bindings, 'binding_id', 'binding', null);
  const bindings = new Map(overlay.physical_bindings.map(x => [x.binding_id, x]));
  for (const b of bindings.values()) {
    requireNode(b.mapping_id, ['mappings'], 'binding');
    requireNode(b.mapped_node_id, ['aggregates', 'metrics'], 'binding');
    if (!allEdges.some(e => e.src === b.mapping_id && e.dst === b.mapped_node_id && e.relation === 'semanticRef')) fail(b.binding_id + ' missing semanticRef');
    const columns = new Set(b.field_bindings.map(f => f.column));
    if (b.key_columns.some(k => !columns.has(k))) fail(b.binding_id + ' unbound key column');
    if (b.evidence.status === 'scoped_verified' && !b.key_columns.length) fail(b.binding_id + ' verified scope requires explicit key columns');
    for (const v of b.value_mappings ?? []) {
      if (!columns.has(v.column)) fail(b.binding_id + ' unbound value column');
      evidence(v, b.binding_id + ' value mapping');
      if (v.value_type === 'null' && v.physical_value !== 'NULL' || v.value_type === 'boolean' && !['true', 'false'].includes(v.physical_value) || v.value_type === 'integer' && !/^-?\d+$/.test(v.physical_value) || v.value_type === 'decimal' && !/^-?\d+(\.\d+)?$/.test(v.physical_value)) fail(b.binding_id + ' invalid typed literal');
    }
    const pairs = b.field_bindings.map(f => JSON.stringify([f.semantic_field, f.column, f.role]));
    if (new Set(pairs).size !== pairs.length) fail(b.binding_id + ' duplicate field binding');
  }
  unique(overlay.relationship_bindings, 'binding_id', 'relation binding', null);
  for (const b of overlay.relationship_bindings) {
    const e = edgeIds.get(b.edge_id),
      s = bindings.get(b.source_binding_id),
      t = bindings.get(b.target_binding_id);
    if (!e || !e.cardinality || !s || !t || s.mapped_node_id !== e.src || t.mapped_node_id !== e.dst) fail(b.binding_id + ' inconsistent relationship endpoints');
    if (s.environment !== t.environment) fail(b.binding_id + ' inconsistent environment');
    if (b.join_keys.some(k => !s.field_bindings.some(x => x.column === k.source_column) || !t.field_bindings.some(x => x.column === k.target_column))) fail(b.binding_id + ' unmapped join column');
    if (b.evidence.status === 'scoped_verified' && (s.evidence.status !== 'scoped_verified' || t.evidence.status !== 'scoped_verified')) fail(b.binding_id + ' verified edge needs scoped endpoint evidence');
  }
  unique(overlay.metric_specs, 'metric_id', 'metric', 'metrics');
  for (const m of overlay.metric_specs) {
    requireNodes(m.dimension_ids, ['aggregates'], 'metric dimensions');
    requireNodes(m.rule_ids, ['rules'], 'metric rules');
    for (const c of [m.numerator, m.denominator].filter(Boolean)) {
      requireNodes(c.object_ids, ['aggregates'], 'metric objects');
      requireNodes(c.mapping_ids, ['mappings'], 'metric mappings');
    }
  }
  unique(overlay.process_specs, 'flow_id', 'flow', 'flows');
  for (const f of overlay.process_specs) {
    const stages = new Set(f.stages.map(x => x.id));
    if (stages.size !== f.stages.length) fail(f.flow_id + ' duplicate stage');
    for (const s of f.stages) {
      requireNodes(s.entity_ids, ['aggregates'], 'stage entities');
      requireNodes(s.behavior_ids, ['behaviors'], 'stage behaviors');
      requireNodes(s.mapping_ids, ['mappings'], 'stage mappings');
    }
    for (const x of [...f.entry_stage_ids, ...f.terminal_stage_ids]) if (!stages.has(x)) fail(f.flow_id + ' unknown entry/terminal stage');
    for (const t of f.transitions) {
      if (!stages.has(t.from) || !stages.has(t.to)) fail(f.flow_id + ' unknown transition stage');
      requireNodes(t.rule_ids, ['rules'], 'transition rules');
      for (const id of t.relationship_edge_ids) if (!edgeIds.get(id)?.cardinality) fail(f.flow_id + ' invalid transition relation');
    }
  }
  unique(overlay.scenario_specs, 'scenario_id', 'scenario', 'scenarios');
  for (const s of overlay.scenario_specs) {
    requireNodes(s.metric_ids, ['metrics'], 'scenario metrics');
    requireNodes(s.flow_ids, ['flows'], 'scenario flows');
    requireNodes(s.rule_ids, ['rules'], 'scenario rules');
    requireNodes(s.report_ids, ['reports'], 'scenario reports');
  }
  unique(overlay.rule_specs, 'rule_id', 'rule', 'rules');
  for (const s of overlay.rule_specs) requireNodes(s.input_ids, null, 'rule inputs');
  unique(overlay.object_profiles ?? [], 'node_id', 'object profile', 'aggregates');
  unique(overlay.source_hints ?? [], 'node_id', 'source hint', null);
  for (const h of overlay.source_hints ?? []) {
    requireNode(h.node_id, ['aggregates', 'mappings', 'metrics'], 'source hint');
    if (h.catalog_search_terms.some(t => !/^[a-zA-Z0-9_ -]+$/.test(t))) fail(h.node_id + ' invalid catalog term');
  }
  return {
    ...base,
    nodes: [...nodes.values()],
    edges: allEdges
  };
}
export const model = validateAndMerge(baseModel, enrichment, baseHash);
