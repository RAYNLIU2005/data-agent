import { normalizeType } from './contracts.js';
// Pure adapters for actual exported dbt manifest nodes and normalized OpenMetadata describe output.
// Inputs are operator-controlled exports, not current authorization.
const normal = s => String(s ?? '').normalize('NFKC').toLowerCase().replace(/[\s_\-.]+/g, '');
const str = x => typeof x === 'string' && x.trim();
export function fromDbtManifest(manifest, environment) {
  if (!manifest || !manifest.nodes || typeof manifest.nodes !== 'object' || !str(environment)) throw Error('INVALID_DBT_EXPORT');
  return Object.values(manifest.nodes).filter(n => ['model', 'seed', 'snapshot'].includes(n.resource_type) && n.config?.materialized !== 'ephemeral' && str(n.schema) && str(n.alias ?? n.name) && str(n.database)).map(n => ({
    environment,
    database: n.database,
    schema: n.schema,
    table: n.alias ?? n.name,
    description: n.description ?? '',
    source: 'dbt_manifest',
    ref: n.unique_id,
    dependencies: n.depends_on?.nodes ?? [],
    columns: Object.values(n.columns ?? {}).filter(c => str(c.name)).map(c => ({
      name: c.name,
      data_type: c.data_type ?? null,
      comment: c.description ?? ''
    }))
  }));
}
export function fromMetadataDescribe(result, environment, ref) {
  if (result?.ok !== true || !['success', 'partial_success'].includes(result.status) || !str(result.schema) || !str(result.table) || !Array.isArray(result.items) || !str(environment) || !str(ref)) throw Error('INVALID_CATALOG_EXPORT');
  return {
    environment,
    schema: result.schema,
    table: result.table,
    source: 'openmetadata',
    ref,
    partial: result.next_offset !== null || result.status !== 'success',
    columns: result.items.filter(c => str(c.name)).map(c => ({
      name: c.name,
      data_type: c.data_type ?? null,
      comment: c.comment ?? ''
    }))
  };
}
export function discoverCandidates(request, assets) {
  if (!Array.isArray(assets) || assets.length > 20000 || !str(request?.environment) || !Array.isArray(request.properties) || !Array.isArray(request.asset_terms) || request.properties.length > 100 || !request.asset_terms.length) throw Error('INVALID_DISCOVERY_INPUT');
  const results = [];
  for (const a of assets) {
    if (a.environment !== request.environment || !Array.isArray(a.columns)) continue;
    const termHits = request.asset_terms.filter(t => str(t) && normal(a.table).includes(normal(t)));
    if (!termHits.length) continue;
    const properties = request.properties.map(p => {
      const aliases = new Set([p.id, ...(p.aliases ?? [])].filter(str).map(normal));
      const matches = a.columns.filter(c => aliases.has(normal(c.name))).map(c => ({
        column: c.name,
        data_type: c.data_type ?? null,
        type_status: p.data_type && c.data_type ? normalizeType(p.data_type) === normalizeType(c.data_type) ? 'matches_declared_type' : 'type_conflict' : 'type_unknown'
      }));
      return {
        property: p.id,
        status: matches.length === 1 ? 'candidate' : matches.length ? 'ambiguous' : 'missing',
        matches
      };
    });
    results.push({
      asset: {
        environment: a.environment,
        database: a.database ?? null,
        schema: a.schema,
        table: a.table
      },
      source: a.source,
      evidence_ref: a.ref,
      partial: a.partial ?? false,
      properties,
      score: termHits.length * 10 + properties.filter(p => p.matches.length === 1 && p.matches[0].type_status !== 'type_conflict').length,
      status: 'candidate_only',
      missing: properties.filter(p => p.status !== 'candidate' || p.matches[0].type_status !== 'matches_declared_type').map(p => p.property)
    });
  }
  return results.sort((a, b) => b.score - a.score || JSON.stringify(a.asset).localeCompare(JSON.stringify(b.asset))).slice(0, 50);
}
