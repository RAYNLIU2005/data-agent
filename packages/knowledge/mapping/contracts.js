// Dependency-free validator for the restricted JSON Schema vocabulary in registry.schema.json.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { model, baseHash, enrichment } from '../ontology-model.js';
export const schema = JSON.parse(readFileSync(new URL('./registry.schema.json', import.meta.url), 'utf8'));
const fail = s => {
  throw Error('MAPPING_INVALID: ' + s);
};
export const dateOk = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
export const validPeriod = p => p && dateOk(p.start) && dateOk(p.end_exclusive) && p.start < p.end_exclusive;
export const contains = (a, b) => validPeriod(a) && validPeriod(b) && a.start <= b.start && a.end_exclusive >= b.end_exclusive;
export function canonical(x) {
  if (Array.isArray(x)) return '[' + x.map(canonical).join(',') + ']';
  if (x && typeof x === 'object') return '{' + Object.keys(x).sort().map(k => JSON.stringify(k) + ':' + canonical(x[k])).join(',') + '}';
  return JSON.stringify(x);
}
export const digest = x => createHash('sha256').update(canonical(x)).digest('hex');
function check(x, s, path = '$') {
  if (s.$ref) return check(x, schema.$defs[s.$ref.split('/').at(-1)], path);
  if (s.anyOf) {
    for (const option of s.anyOf) {
      try {
        check(x, option, path);
        return;
      } catch {}
    }
    fail(path + ' union');
  }
  if (s.enum && !s.enum.includes(x)) fail(path + ' enum');
  if (s.type === 'object') {
    if (!x || typeof x !== 'object' || Array.isArray(x) || ![null, Object.prototype].includes(Object.getPrototypeOf(x))) fail(path + ' object');
    for (const k of s.required ?? []) if (!Object.hasOwn(x, k)) fail(path + '.' + k + ' required');
    for (const [k, v] of Object.entries(x)) {
      if (!Object.hasOwn(s.properties, k)) fail(path + '.' + k + ' unknown');
      check(v, s.properties[k], path + '.' + k);
    }
  } else if (s.type === 'array') {
    if (!Array.isArray(x) || x.length < (s.minItems ?? 0) || x.length > (s.maxItems ?? Infinity)) fail(path + ' array');
    x.forEach((v, i) => check(v, s.items, path + '[' + i + ']'));
  } else if (s.type === 'string') {
    if (typeof x !== 'string' || !x.trim() || x.length < (s.minLength ?? 0) || x.length > (s.maxLength ?? Infinity) || /[\p{Cc}\p{Cf}]/u.test(x) || s.pattern && !new RegExp(s.pattern).test(x)) fail(path + ' text');
  } else if (s.type === 'integer') {
    if (!Number.isSafeInteger(x) || x < (s.minimum ?? -Infinity)) fail(path + ' integer');
  } else if (s.type === 'number') {
    if (typeof x !== 'number' || !Number.isFinite(x)) fail(path + ' number');
  } else if (s.type === 'boolean') {
    if (typeof x !== 'boolean') fail(path + ' boolean');
  } else fail(path + ' unknown type');
}
const nodes = new Map(model.nodes.map(x => [x.id, x])),
  edges = new Map(model.edges.filter(x => x.id).map(x => [x.id, x]));
const req = (b, msg) => {
  if (!b) fail(msg);
};
export const keyOf = d => d.id + '@' + d.version;
const unique = (xs, msg) => req(new Set(xs).size === xs.length, msg);
const oneOf = (id, k) => req(nodes.get(id)?.kind === k, id + ' ontology kind');
function tz(zone) {
  try {
    new Intl.DateTimeFormat('en', {
      timeZone: zone
    }).format(0);
    return true;
  } catch {
    return false;
  }
}
export const normalizeType = s => s.trim().toLowerCase().replace(/\s+/g, ' ').replace(/^timestamptz$/, 'timestamp with time zone').replace(/^timestamp$/, 'timestamp without time zone').replace(/^int4$/, 'integer').replace(/^int8$/, 'bigint').replace(/^varchar$/, 'character varying');
export function verifyRegistry(r) {
  check(r, schema);
  req(r.ontology_sha256 === baseHash && r.ontology_extension === enrichment.revision, 'ontology version mismatch');
  unique(r.records.map(x => keyOf(x.definition)), 'duplicate record revision');
  const all = new Map(r.records.map(x => [keyOf(x.definition), x]));
  const active = new Set();
  for (const rec of r.records) {
    const d = rec.definition;
    req(validPeriod(d.effective_period), 'invalid effective period');
    unique(d.evidence.map(x => x.ref), 'duplicate evidence ref');
    d.evidence.forEach(e => req(dateOk(e.observed_at), 'invalid observed_at'));
    if (rec.state === 'published') {
      req(!active.has(d.id), 'multiple active revisions');
      active.add(d.id);
    }
    if (['verified', 'published'].includes(rec.state)) {
      req(rec.validation_digest === digest(d) && validPeriod(rec.validation_period) && contains(d.effective_period, rec.validation_period) && dateOk(rec.validation_as_of) && rec.validation_ref, 'validation missing or stale');
      if (rec.state === 'published') req(rec.review_ref && rec.reviewer && dateOk(rec.published_on) && rec.published_on >= rec.validation_as_of, 'approval missing or stale');
    }
    if (rec.kind === 'object') {
      check(d, schema.$defs.object);
      oneOf(d.object_id, 'aggregates');
      oneOf(d.mapping_id, 'mappings');
      req(model.edges.some(e => e.src === d.mapping_id && e.dst === d.object_id && e.relation === 'semanticRef'), 'mapping missing semanticRef');
      const props = new Map(d.properties.map(p => [p.id, p]));
      unique(d.properties.map(p => p.id), 'property IDs');
      const evs = new Set(d.evidence.map(e => e.ref));
      const field = p => {
        req(props.has(p), 'unknown property ' + p);
        return props.get(p);
      };
      const refs = xs => xs.forEach(x => req(evs.has(x), 'unknown evidence ref'));
      d.properties.forEach(p => refs(p.evidence_refs));
      unique(d.identity.properties, 'identity duplicate');
      d.identity.properties.forEach(field);
      unique(d.values.map(v => v.id), 'value IDs');
      d.values.forEach(v => {
        field(v.property);
        refs(v.evidence_refs);
      });
      unique(d.times.map(t => t.id), 'time IDs');
      d.times.forEach(t => {
        const type = normalizeType(field(t.property).data_type);
        req(['date', 'timestamp with time zone', 'timestamp without time zone'].includes(type) && tz(t.zone), 'time datatype/zone');
      });
      const filters = xs => xs.forEach(x => req(d.values.some(v => v.id === x), 'unknown value id'));
      const time = id => req(d.times.some(t => t.id === id), 'unknown time id');
      unique(d.behaviors.map(x => x.behavior_id), 'duplicate behavior');
      d.behaviors.forEach(b => {
        oneOf(b.behavior_id, 'behaviors');
        time(b.time_id);
        filters(b.filters);
      });
      unique(d.metrics.map(m => m.metric_id), 'duplicate metric');
      d.metrics.forEach(m => {
        oneOf(m.metric_id, 'metrics');
        const spec = enrichment.metric_specs.find(s => s.metric_id === m.metric_id);
        req(spec && [spec.numerator, spec.denominator].filter(Boolean).some(p => p.object_ids.includes(d.object_id) && p.mapping_ids.includes(d.mapping_id)), 'metric mapping not supported by ontology spec');
        [...m.properties, ...m.denominator_properties, ...m.dimensions].forEach(field);
        filters(m.filters);
        time(m.time_id);
        unique(m.properties, 'metric duplicate properties');
        unique(m.dimensions, 'metric duplicate dimensions');
        req(m.operation === 'ratio_of_sums' ? m.properties.length === 1 && m.denominator_properties.length === 1 : m.denominator_properties.length === 0, 'metric denominator mismatch');
        if (['sum', 'avg', 'ratio_of_sums'].includes(m.operation)) req(m.properties.length === 1 && [...m.properties, ...m.denominator_properties].every(p => /^(smallint|integer|bigint|numeric|decimal|real|double precision)(\b|\()/i.test(normalizeType(field(p).data_type))), 'numeric aggregation type');
        if (m.operation === 'count_distinct') req(canonical(m.properties) === canonical(d.identity.properties), 'count distinct identity mismatch');
      });
    } else {
      check(d, schema.$defs.relation);
      const s = all.get(d.source_binding + '@' + d.source_version),
        t = all.get(d.target_binding + '@' + d.target_version),
        e = edges.get(d.edge_id);
      req(s?.kind === 'object' && t?.kind === 'object' && e?.cardinality === d.cardinality && e.src === s.definition.object_id && e.dst === t.definition.object_id, 'relation endpoints');
      req(d.environment === s.definition.environment && d.environment === t.definition.environment, 'relation environment');
      if (rec.state === 'published') req(s.state === 'published' && t.state === 'published' && contains(s.definition.effective_period, d.effective_period) && contains(t.definition.effective_period, d.effective_period), 'relationship dependency not published');
      unique(d.keys.map(k => k.source_property), 'duplicate source keys');
      unique(d.keys.map(k => k.target_property), 'duplicate target keys');
      for (const k of d.keys) {
        const a = s.definition.properties.find(p => p.id === k.source_property),
          b = t.definition.properties.find(p => p.id === k.target_property);
        req(a && b && normalizeType(a.data_type) === normalizeType(b.data_type), 'join key missing or type mismatch');
      }
      if (d.strategy === 'direct_join') req(d.cardinality === 'MANY_TO_ONE' || d.cardinality === 'ONE_TO_ONE', 'unsafe direct fanout');
      if (d.cardinality === 'MANY_TO_MANY') req(d.strategy === 'bridge_required', 'many-to-many needs bridge');
      const expected = {
        same_snapshot: ['source:snapshot', 'target:snapshot'],
        event_order: ['source:event', 'target:event'],
        validity_window: ['source:event', 'target:valid_from', 'target:valid_to'],
        no_temporal_constraint: []
      }[d.temporal];
      req(d.temporal === 'event_order' === Boolean(d.event_order), 'event order direction required only for event_order');
      req(canonical(d.temporal_properties.map(p => p.side + ':' + p.role).sort()) === canonical(expected.sort()), 'temporal properties missing');
      d.temporal_properties.forEach(p => {
        const candidate = (p.side === 'source' ? s : t).definition;
        req(candidate.properties.some(x => x.id === p.property && /^(date|timestamp)/.test(normalizeType(x.data_type))), 'invalid temporal type');
      });
    }
  }
  return r;
}
export function loadRegistry() {
  return verifyRegistry(JSON.parse(readFileSync(new URL('./registry.json', import.meta.url), 'utf8')));
}
