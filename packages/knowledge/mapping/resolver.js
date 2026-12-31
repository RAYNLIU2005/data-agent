import { contains, dateOk, validPeriod, normalizeType, keyOf, verifyRegistry, digest } from './contracts.js';
import { model } from '../ontology-model.js';
const own = (x, k) => Object.hasOwn(x, k);
const ids = x => Array.isArray(x) && x.length <= 30 && x.every(v => typeof v === 'string' && v.length > 0 && v.length <= 120) && new Set(x).size === x.length;
export function validateResolveArgs(a) {
  if (!a || a.mode !== 'resolve_mapping' || Object.keys(a).some(k => !['mode', 'query', 'dimensions', 'period', 'timezone', 'target'].includes(k)) || typeof a.query !== 'string' || !a.query.trim() || a.query.length > 120 || a.target !== undefined && (typeof a.target !== 'string' || !a.target.trim() || a.target.length > 120) || a.dimensions !== undefined && !ids(a.dimensions) || a.period !== undefined && (!validPeriod(a.period) || Object.keys(a.period).some(k => !['start', 'end_exclusive'].includes(k))) || a.timezone !== undefined && (typeof a.timezone !== 'string' || a.timezone.length > 100)) throw Error('INVALID_ONTOLOGY_QUERY: resolve_mapping arguments');
  if (a.timezone !== undefined) try {
    new Intl.DateTimeFormat('en', {
      timeZone: a.timezone
    }).format(0);
  } catch {
    throw Error('INVALID_ONTOLOGY_QUERY: timezone');
  }
  if (a.target !== undefined && a.dimensions?.length) throw Error('INVALID_ONTOLOGY_QUERY: relationship request does not accept dimensions');
  if (a.target !== undefined && a.query === a.target) throw Error('INVALID_ONTOLOGY_QUERY: distinct object endpoints');
  return a;
}
function selected(reg, a) {
  const objects = reg.records.filter(r => r.kind === 'object' && ['candidate', 'verified', 'published'].includes(r.state));
  if (a.target !== undefined) {
    const edges = new Set(model.edges.filter(e => e.cardinality && (e.src === a.query && e.dst === a.target || e.dst === a.query && e.src === a.target)).map(e => e.id));
    const relations = reg.records.filter(x => x.kind === 'relationship' && ['candidate', 'verified', 'published'].includes(x.state) && edges.has(x.definition.edge_id)).slice(0, 3);
    const refs = new Set(relations.flatMap(x => [x.definition.source_binding + '@' + x.definition.source_version, x.definition.target_binding + '@' + x.definition.target_version]));
    return {
      objects: objects.filter(x => refs.has(keyOf(x.definition))),
      relations
    };
  }
  return {
    objects: objects.filter(x => {
      const d = x.definition;
      return [d.object_id, d.mapping_id].includes(a.query) || d.metrics.some(m => m.metric_id === a.query) || d.behaviors.some(b => b.behavior_id === a.query);
    }).sort((a, b) => (b.state === 'published') - (a.state === 'published') || b.definition.version - a.definition.version).slice(0, 3),
    relations: []
  };
}
export function candidateBindings(reg, a) {
  validateResolveArgs(a);
  verifyRegistry(reg);
  return selected(reg, a).objects.map(r => r.definition);
}
// Per invocation, trusted host executes the existing Gateway tools for exact assets.
// No identity/authorization/environment fields accepted from the Agent.
export async function collectCurrentMetadata(reg, a, call, {
  signal,
  scopeRestricted = false
} = {}) {
  validateResolveArgs(a);
  const evidence = new Map();
  if (scopeRestricted || typeof call !== 'function') return evidence;
  const candidates = candidateBindings(reg, a);
  for (const d of candidates) {
    signal?.throwIfAborted();
    const k = keyOf(d),
      asset = d.asset;
    try {
      const catalog = await call('list_authorized_objects', {
        ...asset,
        limit: 1,
        offset: 0
      });
      if (catalog?.ok !== true || catalog.status !== 'success' || !catalog.request_id || !catalog.items?.some(x => x.schema === asset.schema && x.object_name === asset.table)) continue;
      const columns = new Map();
      const refs = [];
      let pos = 0;
      const required = new Set(d.properties.map(p => p.column));
      for (let i = 0; i < 4; i++) {
        signal?.throwIfAborted();
        const meta = await call('describe_table', {
          ...asset,
          limit: 100,
          offset: pos,
          sample_rows: 0
        });
        if (meta?.ok !== true || !['success', 'partial_success'].includes(meta.status) || meta.schema !== asset.schema || meta.table !== asset.table || !meta.request_id || !Array.isArray(meta.items)) break;
        refs.push(meta.request_id);
        for (const c of meta.items) {
          if (columns.has(c.name)) throw Error('DUPLICATE_METADATA');
          columns.set(c.name, c);
        }
        if ([...required].every(x => columns.has(x))) {
          if (d.properties.every(p => typeof columns.get(p.column)?.data_type === 'string' && normalizeType(columns.get(p.column).data_type) === normalizeType(p.data_type))) evidence.set(k, {
            catalog_ref: catalog.request_id,
            metadata_refs: refs,
            all_required_types_match: true
          });
          break;
        }
        if (!Number.isSafeInteger(meta.next_offset) || meta.next_offset <= pos) break;
        pos = meta.next_offset;
      }
    } catch (e) {
      signal?.throwIfAborted(); /* intentionally withhold errors containing physical metadata */
    }
  }
  return evidence;
}
export function resolveMapping(reg, a, policy = {}) {
  validateResolveArgs(a);
  verifyRegistry(reg);
  const found = model.nodes.some(n => n.id === a.query);
  const {
    objects,
    relations
  } = selected(reg, a);
  const visible = new Map();
  const candidates = [];
  const observed = d => {
    if (policy.mappingRegistryDigest !== digest(reg)) return null;
    try {
      const v = policy.mappingMetadata?.(keyOf(d));
      return v?.all_required_types_match === true && typeof v.catalog_ref === 'string' && v.catalog_ref && Array.isArray(v.metadata_refs) && v.metadata_refs.length ? v : null;
    } catch {
      return null;
    }
  };
  const effective = r => r.state === 'published' && policy.mappingEnvironment === r.definition.environment && dateOk(policy.mappingAsOf) && a.period && contains(r.definition.effective_period, a.period) && contains(r.validation_period, a.period) && r.validation_as_of <= policy.mappingAsOf && r.published_on <= policy.mappingAsOf;
  for (const r of objects) {
    const d = r.definition,
      v = observed(d);
    if (!v) continue;
    visible.set(keyOf(d), r);
    const m = d.metrics.find(x => x.metric_id === a.query),
      dimensionIds = a.dimensions ?? [];
    const missing = dimensionIds.filter(x => !m?.dimensions.includes(x) && !(a.query === d.object_id && d.properties.some(p => p.id === x)));
    const time = m && d.times.find(t => t.id === m.time_id);
    const mayDisclose = v => {
      try {
        return policy.canDiscloseMappingValue?.(d, v) === true;
      } catch {
        return false;
      }
    };
    const ready = !!effective(r) && !missing.length && (!m || m.filters.every(id => d.values.some(v => v.id === id && mayDisclose(v)))) && (!m || a.timezone === time?.zone) && (!model.nodes.some(n => n.id === a.query && n.kind === 'metrics') || !!m);
    candidates.push({
      binding_id: d.id,
      version: d.version,
      state: r.state,
      environment_match: policy.mappingEnvironment === d.environment,
      scope_status: a.period && contains(d.effective_period, a.period) ? 'declared_window_contains_request' : 'window_unconfirmed',
      status: ready ? 'planning_ready_revalidate_data' : 'candidate_only',
      asset: d.asset,
      grain: d.grain,
      properties: d.properties.map(({
        id,
        column,
        data_type,
        meaning
      }) => ({
        id,
        column,
        data_type,
        meaning
      })),
      identity: d.identity,
      values: d.values.map(v => ({
        id: v.id,
        property: v.property,
        label: v.label,
        scope: v.scope,
        status: r.state === 'published' ? 'published_scope_only' : 'candidate',
        literal_status: 'requires_current_value_evidence_or_trusted_disclosure',
        ...(mayDisclose(v) ? {
          physical_value: v.physical_value,
          literal_status: 'trusted_disclosure_revalidate_current_value'
        } : {})
      })),
      times: d.times,
      metric: m ?? null,
      behaviors: d.behaviors,
      missing_dimensions: missing,
      current_metadata: v,
      period: a.period ?? null,
      timezone: a.timezone ?? null,
      validation_required: ['current_gateway_sql_authorization', 'identity_null_duplicates', 'current_values_and_business_scope', 'coverage_and_reconciliation']
    });
  }
  const joins = [];
  for (const r of relations) {
    const d = r.definition,
      s = visible.get(d.source_binding + '@' + d.source_version),
      t = visible.get(d.target_binding + '@' + d.target_version);
    if (!s || !t) continue;
    const ready = !!effective(r) && !!effective(s) && !!effective(t) && d.strategy !== 'bridge_required';
    joins.push({
      binding_id: d.id,
      version: d.version,
      edge_id: d.edge_id,
      source_binding: keyOf(s.definition),
      target_binding: keyOf(t.definition),
      traversal: a.query === s.definition.object_id ? 'forward' : 'reverse',
      declared_cardinality: d.cardinality,
      strategy: d.strategy === 'direct_join' && a.query !== s.definition.object_id && d.cardinality === 'MANY_TO_ONE' ? 'preaggregate' : d.strategy,
      keys: d.keys,
      temporal: d.temporal,
      ...(d.event_order ? {
        event_order: d.event_order
      } : {}),
      temporal_properties: d.temporal_properties,
      status: ready ? 'planning_ready_revalidate_data' : 'candidate_only',
      validation_required: ['verify_current_join_keys', 'fanout_and_unmatched', 'temporal_scope', 'reconcile_totals']
    });
  }
  return {
    version: model.version,
    extension_revision: reg.ontology_extension,
    base_sha256: reg.ontology_sha256,
    mapping_revision: reg.revision,
    node: found ? {
      id: a.query,
      kind: model.nodes.find(n => n.id === a.query).kind
    } : null,
    status: !found ? 'UNKNOWN_ID' : a.target !== undefined ? joins.some(j => j.status.startsWith('planning_ready')) ? 'PLANNING_READY_REVALIDATE_DATA' : joins.length ? 'CANDIDATE_ONLY' : 'NO_VISIBLE_VALIDATED_RELATION' : candidates.some(c => c.status.startsWith('planning_ready')) ? 'PLANNING_READY_REVALIDATE_DATA' : candidates.length ? 'CANDIDATE_ONLY' : 'NO_VISIBLE_MAPPING',
    items: candidates,
    relationships: joins,
    notes: ['Current disclosure is metadata only, not permission to execute SQL.', 'No visible mapping is not proof of nonexistence.', 'Candidate values, grain and historical formulas require current business confirmation; no historical result is returned.', 'Ready denotes a published applicable planning contract, not a validated current result.']
  };
}
