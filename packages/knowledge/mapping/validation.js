import { digest, contains, dateOk, normalizeType } from './contracts.js';
// Trusted management-side inputs: definitions, exact environment, metadata, aggregate observations.
// No actual query execution and no assertion from model-provided receipts.
const count = x => Number.isSafeInteger(x) && x >= 0;
export function validateObject(d, observation) {
  const checks = [];
  const add = (id, pass, detail) => checks.push({
    id,
    pass: pass === true,
    detail
  });
  const m = observation?.metadata,
    p = observation?.profile;
  add('definition_digest', observation?.definition_digest === digest(d), 'exact immutable version');
  add('scope', observation?.environment === d.environment && contains(d.effective_period, observation?.period) && dateOk(observation?.as_of) && observation.period.end_exclusive <= observation.as_of, 'environment, closed validation window and date');
  add('metadata_receipt', m?.source === 'gateway_metadata' && typeof m.ref === 'string' && m.ref.length > 0 && m.complete === true && m.schema === d.asset.schema && m.table === d.asset.table, 'trusted complete visible metadata');
  add('field_types', Array.isArray(m?.columns) && new Set(m.columns.map(c => c.name)).size === m.columns.length && d.properties.every(x => m.columns.some(c => c.name === x.column && typeof c.data_type === 'string' && normalizeType(c.data_type) === normalizeType(x.data_type))), 'all mapped columns and exact normalized types');
  add('profile_receipt', p?.source === 'gateway_profile' && typeof p.ref === 'string' && p.ref.length > 0 && p.complete === true && p.definition_digest === digest(d), 'pre-authorized aggregate scope; no samples accepted');
  const counts = !!p && [p.row_count, p.null_key_rows, p.distinct_nonnull_keys, p.duplicate_nonnull_rows].every(count) && p.row_count === p.null_key_rows + p.distinct_nonnull_keys + p.duplicate_nonnull_rows;
  add('identity_counts', counts && p.row_count > 0, 'row = null-key + distinct nonnull + duplicate-extra');
  add('identity_policy', counts && (d.identity.null_policy === 'exclude_and_report' || p.null_key_rows === 0) && (d.identity.duplicate_policy === 'distinct' || p.duplicate_nonnull_rows === 0) && p.distinct_nonnull_keys > 0, 'declared null and duplicate policy');
  add('scope_coverage', p?.coverage_verified === true && typeof p.coverage_ref === 'string' && p.coverage_ref.length > 0, 'independent source coverage evidence, not min/max alone');
  add('value_evidence', Array.isArray(p?.value_counts) && d.values.every(v => p.value_counts.some(x => x.id === v.id && count(x.count) && x.count > 0 && x.count <= p.row_count && x.mapping_confirmed === true && typeof x.owner_ref === 'string' && x.owner_ref.length > 0)), 'observed value and scoped business confirmation');
  add('time_semantics', Array.isArray(p?.time_checks) && d.times.every(t => p.time_checks.some(x => x.id === t.id && x.verified === true && typeof x.ref === 'string' && x.ref.length > 0)), 'event/snapshot basis and timezone');
  add('grain_and_formula_review', typeof p?.semantic_review_ref === 'string' && p.semantic_review_ref.length > 0 && Array.isArray(p.metric_checks) && d.metrics.every(m => p.metric_checks.some(x => x.id === m.metric_id && x.reconciled === true && typeof x.ref === 'string' && x.ref.length > 0)), 'grain, identity and independent metric reconciliation');
  return {
    kind: 'object',
    id: d.id,
    version: d.version,
    definition_digest: digest(d),
    environment: d.environment,
    period: observation?.period,
    as_of: observation?.as_of,
    checks,
    passed: checks.every(x => x.pass),
    observation_digest: digest(observation)
  };
}
export function validateRelationship(d, observation, endpoints) {
  const s = endpoints.find(x => x.id + '@' + x.version === d.source_binding + '@' + d.source_version),
    t = endpoints.find(x => x.id + '@' + x.version === d.target_binding + '@' + d.target_version);
  const p = observation?.profile,
    checks = [];
  const add = (id, pass, detail) => checks.push({
    id,
    pass: pass === true,
    detail
  });
  add('definition_scope', observation?.definition_digest === digest(d) && observation?.environment === d.environment && contains(d.effective_period, observation?.period) && dateOk(observation?.as_of) && observation.period.end_exclusive <= observation.as_of, 'exact relationship version and scope');
  add('endpoints', s && t && s.environment === d.environment && t.environment === d.environment && [s, t].every(x => contains(x.effective_period, observation?.period)) && p?.source_definition_digest === digest(s) && p?.target_definition_digest === digest(t), 'exact source/target versions');
  add('receipt', p?.source === 'gateway_profile' && typeof p.ref === 'string' && p.ref.length > 0 && p.complete === true && p.definition_digest === digest(d), 'trusted aggregate receipt');
  const valid = !!p && ['source_rows', 'target_rows', 'source_null_keys', 'target_null_keys', 'source_unmatched', 'target_unmatched', 'source_max_matches', 'target_max_matches', 'join_rows', 'source_matched', 'target_matched'].every(k => count(p[k])) && p.source_rows === p.source_null_keys + p.source_unmatched + p.source_matched && p.target_rows === p.target_null_keys + p.target_unmatched + p.target_matched && p.source_matched > 0 && p.target_matched > 0 && p.join_rows >= Math.max(p.source_matched, p.target_matched) && p.join_rows <= p.source_matched * p.source_max_matches && p.join_rows <= p.target_matched * p.target_max_matches;
  add('counts', valid, 'match and fan-out counts reconcile');
  add('cardinality', valid && (d.cardinality === 'MANY_TO_MANY' || d.cardinality === 'MANY_TO_ONE' && p.source_max_matches === 1 || d.cardinality === 'ONE_TO_MANY' && p.target_max_matches === 1 || d.cardinality === 'ONE_TO_ONE' && p.source_max_matches === 1 && p.target_max_matches === 1), 'observed match multiplicity');
  add('link_coverage', valid && p.source_null_keys === 0 && p.source_unmatched === 0 && p.target_null_keys === 0 && p.target_unmatched === 0, 'conservative full-match policy for publish candidate; exceptions require reviewed policy extension');
  add('temporal', p?.temporal_verified === true && p?.violations === 0, 'explicit temporal rule verified');
  add('bridge', d.strategy !== 'bridge_required', 'many-to-many bridge definition required (not automated in this release)');
  return {
    kind: 'relationship',
    id: d.id,
    version: d.version,
    definition_digest: digest(d),
    environment: d.environment,
    period: observation?.period,
    as_of: observation?.as_of,
    checks,
    passed: checks.every(x => x.pass),
    observation_digest: digest(observation)
  };
}
