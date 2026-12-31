import { verifyRegistry, digest, keyOf, dateOk } from './contracts.js';
import { validateObject, validateRelationship } from './validation.js';
const assert = (ok, msg) => {
  if (!ok) throw Error('MAPPING_TRANSITION: ' + msg);
};
const clear = r => {
  for (const k of ['validation_digest', 'validation_period', 'validation_as_of', 'validation_ref', 'review_ref', 'reviewer', 'published_on']) delete r[k];
};
// Pure transitions; only trusted management CLI invokes. No MCP write tool.
export function transition(reg, operation, {
  expected_revision,
  at,
  record,
  definition,
  kind,
  observation,
  approval,
  change_reason
} = {}) {
  verifyRegistry(reg);
  assert(expected_revision === reg.revision, 'revision conflict');
  assert(dateOk(at), 'day required');
  const next = structuredClone(reg);
  next.revision++;
  const subject = next.records.find(r => keyOf(r.definition) === record);
  if (operation === 'propose') {
    assert(definition && ['object', 'relationship'].includes(kind), 'definition and kind required');
    const siblings = next.records.filter(r => r.definition.id === definition.id);
    assert(definition.version === Math.max(0, ...siblings.map(r => r.definition.version)) + 1, 'revision must increase by one');
    next.records.push({
      kind,
      definition: structuredClone(definition),
      state: 'candidate'
    });
  } else if (operation === 'verify') {
    assert(subject && ['candidate', 'review_required'].includes(subject.state), 'candidate or review_required only');
    const v = subject.kind === 'object' ? validateObject(subject.definition, observation) : validateRelationship(subject.definition, observation, next.records.filter(r => r.kind === 'object').map(r => r.definition));
    assert(v.passed, 'failed checks: ' + v.checks.filter(c => !c.pass).map(c => c.id).join(','));
    assert(v.as_of <= at, 'future observation');
    clear(subject);
    Object.assign(subject, {
      state: 'verified',
      validation_digest: v.definition_digest,
      validation_period: v.period,
      validation_as_of: v.as_of,
      validation_ref: v.observation_digest
    });
  } else if (operation === 'publish') {
    assert(subject?.state === 'verified', 'verified record required');
    assert(approval && typeof approval.reviewer === 'string' && approval.reviewer.trim() && typeof approval.ref === 'string' && approval.ref.trim() && approval.decision === 'approve' && approval.definition_digest === digest(subject.definition) && approval.validation_ref === subject.validation_ref, 'explicit scoped approval required');
    assert(!subject.definition.environment.startsWith('historical-') && !subject.definition.environment.startsWith('fixture-'), 'historical/fixture never publish in live registry');
    assert(at >= subject.validation_as_of, 'approval date');
    const old = next.records.filter(r => r.definition.id === subject.definition.id && r.state === 'published');
    old.forEach(r => {
      r.state = 'retired';
      invalidateDependencies(next, r);
    });
    Object.assign(subject, {
      state: 'published',
      review_ref: approval.ref,
      reviewer: approval.reviewer,
      published_on: at
    });
  } else if (['invalidate', 'retire'].includes(operation)) {
    assert(subject && subject.state !== 'retired' && typeof change_reason === 'string' && change_reason.trim(), 'record and reason required');
    subject.state = operation === 'retire' ? 'retired' : 'review_required';
    invalidateDependencies(next, subject);
  } else throw Error('MAPPING_TRANSITION: unknown operation');
  return verifyRegistry(next);
}
function invalidateDependencies(reg, subject) {
  for (const r of reg.records) {
    if (r.kind !== 'relationship' || !['verified', 'published'].includes(r.state)) continue;
    const d = r.definition,
      s = subject.definition;
    if (d.source_binding === s.id && d.source_version === s.version || d.target_binding === s.id && d.target_version === s.version) r.state = 'review_required';
  }
}
// Compare exact current catalog exports; partial/missing evidence is review_required, not proof of deletion.
export function drift(reg, snapshots) {
  verifyRegistry(reg);
  const results = [];
  for (const r of reg.records.filter(x => x.kind === 'object' && x.state === 'published')) {
    const d = r.definition,
      s = snapshots.find(x => x.environment === d.environment && x.schema === d.asset.schema && x.table === d.asset.table);
    const reasons = [];
    if (!s || s.complete !== true) reasons.push('current_catalog_not_verified');else for (const p of d.properties) {
      const c = s.columns?.find(c => c.name === p.column);
      if (!c) reasons.push('column_missing:' + p.id);else if (c.data_type !== p.data_type) reasons.push('type_changed_or_alias:' + p.id);
    }
    if (reasons.length) results.push({
      record: keyOf(d),
      state: 'review_required',
      reasons
    });
  }
  return results;
}
