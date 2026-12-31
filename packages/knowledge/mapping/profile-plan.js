import { contains, normalizeType, digest } from './contracts.js';
// Offline SQL candidate builder, no database connection. Identifiers only from validated binding.
const ident = x => {
  if (typeof x !== 'string' || !/^[A-Za-z_][A-Za-z0-9_$]{0,62}$/.test(x)) throw Error('PROFILE_INVALID_IDENTIFIER');
  return '"' + x + '"';
};
function localMidnight(instant, day, zone) {
  if (typeof instant !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(Z|[+-]\d{2}:\d{2})$/.test(instant) || !Number.isFinite(Date.parse(instant))) return false;
  const f = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  });
  const p = Object.fromEntries(f.formatToParts(Date.parse(instant)).map(x => [x.type, x.value]));
  return p.year + '-' + p.month + '-' + p.day === day && p.hour === '00' && p.minute === '00' && p.second === '00';
}
export function objectProfilePlan(d, {
  period,
  time_id,
  start_instant,
  end_instant
}) {
  if (!contains(d.effective_period, period)) throw Error('PROFILE_PERIOD_OUTSIDE_DECLARATION');
  const t = d.times.find(x => x.id === time_id),
    p = d.properties.find(x => x.id === t?.property);
  if (!p) throw Error('PROFILE_TIME_REQUIRED');
  const type = normalizeType(p.data_type);
  let bounds, cast;
  if (type === 'date') {
    bounds = [period.start, period.end_exclusive];
    cast = 'pg_catalog.date';
  } else if (type === 'timestamp with time zone') {
    if (!localMidnight(start_instant, period.start, t.zone) || !localMidnight(end_instant, period.end_exclusive, t.zone) || Date.parse(start_instant) >= Date.parse(end_instant)) throw Error('PROFILE_BOUNDARY_MISMATCH');
    bounds = [start_instant, end_instant];
    cast = 'pg_catalog.timestamptz';
  } else throw Error('PROFILE_NAIVE_TIME_REQUIRES_EXPLICIT_ADAPTER');
  const column = id => ident(d.properties.find(x => x.id === id)?.column);
  const table = ident(d.asset.schema) + '.' + ident(d.asset.table),
    time = ident(p.column),
    keys = d.identity.properties.map(column),
    notNull = keys.map(k => k + ' IS NOT NULL').join(' AND ');
  const where = time + ' >= CAST($1 AS ' + cast + ') AND ' + time + ' < CAST($2 AS ' + cast + ')';
  const queries = [{
    id: 'row_count',
    sql: 'SELECT COUNT(*) AS n FROM ' + table + ' WHERE ' + where,
    parameters: bounds
  }, {
    id: 'nonnull_key_rows',
    sql: 'SELECT COUNT(*) AS n FROM ' + table + ' WHERE ' + where + ' AND ' + notNull,
    parameters: bounds
  }, {
    id: 'distinct_nonnull_keys',
    sql: 'SELECT COUNT(*) AS n FROM (SELECT DISTINCT ' + keys.join(', ') + ' FROM ' + table + ' WHERE ' + where + ' AND ' + notNull + ') AS q',
    parameters: bounds
  }, ...d.values.map(v => ({
    id: 'value:' + v.id,
    sql: 'SELECT COUNT(*) AS n FROM ' + table + ' WHERE ' + where + ' AND ' + column(v.property) + ' = $3',
    parameters: [...bounds, v.physical_value]
  }))];
  return {
    definition_digest: digest(d),
    period,
    time_id,
    queries,
    status: 'candidate_sql_requires_gateway_authorization_and_profile',
    requires_separate_evidence: ['coverage', 'value_business_confirmation', 'time_semantics', 'grain', 'metric_reconciliation']
  };
}
