// Only input from a verified turn reaches this layer. The gateway authenticates/adjudicates every SQL request again.
import { readFileSync } from 'node:fs';
import { requestId, WarehouseError } from './warehouse-outcome.js';
const definitions = JSON.parse(readFileSync(new URL('./warehouse-tools.json', import.meta.url), 'utf8'));
export const inspector = definitions.map(d => ({
  ...d,
  inputSchema: {
    ...d.inputSchema,
    additionalProperties: false
  }
}));
const bad = s => {
  throw Error(s);
};
const id = x => typeof x === 'string' && x.length > 0 && !x.includes('\0') && Buffer.byteLength(x) <= 63;
const quote = x => id(x) ? '"' + x.replaceAll('"', '""') + '"' : bad('INVALID_NAME');
const integer = (x, a, b) => Number.isSafeInteger(x) && x >= a && x <= b;
const plain = x => x !== null && typeof x === 'object' && !Array.isArray(x) && [null, Object.prototype].includes(Object.getPrototypeOf(x));
const size = x => [...x].length;
const MAX_COLUMNS = 24;
const MAX_CELL_CHARS = 512;
const MAX_PREVIEW_CHARS = 64000;
const identifiers = ['schema', 'table'];
const scalar = value => value === null || typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value) && (!Number.isInteger(value) || Number.isSafeInteger(value)) || typeof value === 'string' && !value.includes('\0') && size(value) <= 2048;
export function argumentsFor(name, args) {
  const tool = inspector.find(item => item.name === name);
  if (!tool || !plain(args)) bad('INVALID_ARGUMENTS');
  const properties = tool.inputSchema.properties;
  if (Object.keys(args).some(key => !Object.hasOwn(properties, key))) bad('INVALID_ARGUMENTS');
  const resolved = Object.fromEntries(Object.entries(properties).map(([key, description]) => [key, Object.hasOwn(args, key) ? args[key] : description.default]));
  if (identifiers.some(key => Object.hasOwn(resolved, key) && !id(resolved[key]))) bad('INVALID_ARGUMENTS');
  for (const [key, rule] of Object.entries(properties)) {
    if (rule.type === 'integer' && !integer(resolved[key], rule.minimum, rule.maximum)) bad('INVALID_ARGUMENTS');
  }
  if (Object.hasOwn(resolved, 'search') && (typeof resolved.search !== 'string' || resolved.search.includes('\0') || size(resolved.search) > properties.search.maxLength)) {
    bad('INVALID_ARGUMENTS');
  }
  if (name !== 'read_rows') return resolved;
  const {
    columns,
    order_by,
    filters
  } = resolved;
  for (const [value, min, max] of [[columns, 1, MAX_COLUMNS], [order_by, 0, 8]]) {
    if (value !== null && (!Array.isArray(value) || !integer(value.length, min, max) || !value.every(id))) {
      bad('INVALID_COLUMNS');
    }
  }
  if (columns && new Set(columns).size !== columns.length) bad('DUPLICATE_COLUMNS');
  if (filters !== null && (!plain(filters) || Object.keys(filters).length > 12 || Object.entries(filters).some(([key, value]) => !id(key) || !scalar(value)))) bad('INVALID_FILTERS');
  return resolved;
}
const cols = ['column_name', 'ordinal_position', 'data_type', 'not_null', 'comment'];
const legacyCatalog = 'information_schema.warehouse_columns';
const standardCatalog = 'information_schema.columns';
const standardCols = ['column_name', 'ordinal_position', 'data_type', 'is_nullable'];
const nullability = new Map([['YES', false], ['NO', true]]);
async function metadataPage(a, sql, limit, offset, source) {
  const standard = source === standardCatalog;
  const fields = standard ? standardCols : cols;
  const result = await sql(`SELECT ${fields.join(', ')} FROM ${source} WHERE table_schema = $1 AND table_name = $2 ORDER BY ordinal_position LIMIT ${limit} OFFSET ${offset}`, [a.schema, a.table], 'metadata');
  if (JSON.stringify(result.columns) !== JSON.stringify(fields) || !Array.isArray(result.rows) || result.rows.length > limit || !result.rows.length && result.truncated) {
    throw new WarehouseError('GATEWAY_METADATA_INCOMPLETE', {
      stage: 'metadata'
    });
  }
  const rows = result.rows.map(row => {
    if (!Array.isArray(row) || row.length !== fields.length) {
      throw new WarehouseError('GATEWAY_METADATA_INCOMPLETE', {
        stage: 'metadata'
      });
    }
    const [name, ordinal, type, nullable, rawComment] = row;
    const position = typeof ordinal === 'string' && /^[1-9]\d*$/.test(ordinal) ? Number(ordinal) : ordinal;
    const not_null = standard ? nullability.get(nullable) : nullable;
    const comment = standard ? null : rawComment;
    if (!id(name) || !Number.isSafeInteger(position) || position <= 0 || typeof type !== 'string' || !type || typeof not_null !== 'boolean' || !(comment === null || typeof comment === 'string')) {
      throw new WarehouseError('GATEWAY_METADATA_INCOMPLETE', {
        stage: 'metadata'
      });
    }
    return {
      name,
      ordinal_position: position,
      data_type: type,
      not_null,
      comment
    };
  });
  if (rows.some((column, index) => index && column.ordinal_position <= rows[index - 1].ordinal_position) || new Set(rows.map(column => column.name)).size !== rows.length) {
    throw new WarehouseError('GATEWAY_METADATA_INCOMPLETE', {
      stage: 'metadata'
    });
  }
  return {
    rows,
    more: result.truncated === true,
    source
  };
}
async function metadata(a, sql, limit, offset, source) {
  if (source) return metadataPage(a, sql, limit, offset, source);
  if (offset) {
    // Select the same source as page one and keep the actual page receipt last.
    const first = await metadataPage(a, sql, 1, 0, legacyCatalog);
    return metadataPage(a, sql, limit, offset, first.rows.length || first.more ? legacyCatalog : standardCatalog);
  }
  const legacy = await metadataPage(a, sql, limit, 0, legacyCatalog);
  return legacy.rows.length || legacy.more ? legacy : metadataPage(a, sql, limit, 0, standardCatalog);
}
export function requireDiscoverable(table, objects, authorizationTruncated) {
  if (!Array.isArray(objects)) throw new WarehouseError('AUTHORIZATION_DISCOVERY_FAILED', {
    stage: 'discovery'
  });
  if (!objects.some(item => item.schema === table.schema && item.object_name === table.table)) {
    if (authorizationTruncated) {
      throw new WarehouseError('AUTHORIZATION_CATALOG_INCOMPLETE', {
        stage: 'discovery',
        status: 'not_verified'
      });
    }
    throw new WarehouseError('OBJECT_NOT_GRANTED', {
      stage: 'discovery',
      status: 'not_visible'
    });
  }
}
export async function verifiedColumns(table, required, {
  sql,
  objects,
  authorizationTruncated
}, minimum = required.length) {
  requireDiscoverable(table, objects, authorizationTruncated);
  const columns = new Map();
  let offset = 0;
  let source;
  for (;;) {
    const page = await metadata(table, sql, 100, offset, source);
    source = page.source;
    for (const column of page.rows) {
      if (columns.has(column.name)) throw new WarehouseError('GATEWAY_METADATA_INCOMPLETE', {
        stage: 'metadata'
      });
      columns.set(column.name, column);
    }
    if (columns.size >= minimum && required.every(name => columns.has(name))) return columns;
    if (!page.more && page.rows.length < 100) break;
    if (!page.rows.length || offset + page.rows.length > 1600) {
      throw new WarehouseError('GATEWAY_METADATA_INCOMPLETE', {
        stage: 'metadata'
      });
    }
    offset += page.rows.length;
  }
  const unverified = [...new Set(required)].filter(name => !columns.has(name));
  if (unverified.length) {
    throw new WarehouseError('COLUMN_NOT_READABLE', {
      stage: 'metadata',
      unverified_columns: unverified,
      preflight_reason: columns.size ? 'requested_columns_unverified' : 'no_visible_column_metadata'
    });
  }
  if (!columns.size) throw new WarehouseError('NO_READABLE_COLUMNS', {
    stage: 'metadata'
  });
  return columns;
}
export function sampleQuery(a, fields, period) {
  if (!fields.length || fields.some(x => !id(x))) bad('NO_READABLE_COLUMNS');
  const params = [],
    conditions = [];
  if (period) {
    params.push(period.start_date, period.end_date);
    conditions.push('r."date" >= $1', 'r."date" <= $2');
  }
  for (const [key, value] of Object.entries(a.filters ?? {})) {
    const column = 'r.' + quote(key);
    if (value === null) conditions.push(column + ' IS NULL');else {
      params.push(typeof value === 'boolean' ? value ? 'True' : 'False' : String(value));
      conditions.push(`${column} = $${params.length}`);
    }
  }
  const fieldsSql = fields.map((f, i) => `pg_catalog.left(CAST(r.${quote(f)} AS pg_catalog.text), 513) AS "c${i}"`).join(', ');
  const where = conditions.length ? ' WHERE ' + conditions.join(' AND ') : '';
  const order = a.order_by?.length ? ' ORDER BY ' + a.order_by.map(k => 'r.' + quote(k) + ' ASC').join(', ') : '';
  return {
    sql: `SELECT ${fieldsSql} FROM ${quote(a.schema)}.${quote(a.table)} AS r${where}${order} LIMIT ${period ? a.limit : a.limit + 1} OFFSET ${a.offset}`,
    params
  };
}
async function preview(args, fields, sql, period) {
  const query = sampleQuery(args, fields, period);
  const result = await sql(query.sql, query.params, 'read_rows');
  if (JSON.stringify(result.columns) !== JSON.stringify(fields.map((_, i) => 'c' + i)) || !Array.isArray(result.rows) || !result.rows.length && result.truncated || result.rows.length > (period ? args.limit : args.limit + 1)) {
    throw new WarehouseError('GATEWAY_RESULT_LIMIT', {
      stage: 'read_rows'
    });
  }
  const rows = [],
    truncated_cells = [];
  let used = 0;
  for (const row of result.rows.slice(0, args.limit)) {
    if (!Array.isArray(row) || row.length !== fields.length || row.some(cell => cell !== null && typeof cell !== 'string')) {
      throw new WarehouseError('GATEWAY_ROW_FORMAT', {
        stage: 'read_rows'
      });
    }
    const clipped = row.map(cell => cell === null ? null : [...cell].slice(0, MAX_CELL_CHARS).join(''));
    const units = clipped.reduce((total, cell) => total + (cell === null ? 0 : size(cell)), 0);
    if (rows.length && used + units > MAX_PREVIEW_CHARS) break;
    row.forEach((cell, i) => {
      if (cell !== null && cell !== clipped[i]) truncated_cells.push([rows.length, i]);
    });
    used += units;
    rows.push(clipped);
  }
  return {
    schema: args.schema,
    table: args.table,
    columns: fields,
    order_by: args.order_by ?? [],
    rows,
    truncated_cells,
    next_offset: result.truncated || rows.length < result.rows.length ? args.offset + rows.length : null
  };
}
function tabular(result, keys, limit) {
  if (!Array.isArray(result?.rows) || JSON.stringify(result.columns) !== JSON.stringify(keys) || result.rows.length > limit || result.rows.some(row => !Array.isArray(row) || row.length !== keys.length) || !result.rows.length && result.truncated) bad('GATEWAY_RESULT_INCOMPLETE');
  return result.rows.map(row => Object.fromEntries(keys.map((key, index) => [key, row[index]])));
}
async function connectionInfo(sql) {
  const keys = ['database', 'username', 'transaction_read_only', 'tls'];
  const result = await sql('SELECT database, username, transaction_read_only, tls FROM information_schema.warehouse_connection', []);
  const [info] = tabular(result, keys, 1);
  if (!info || result.truncated || info.transaction_read_only !== true || !id(info.database) || !id(info.username) || !(info.tls === null || typeof info.tls === 'boolean')) {
    bad('GATEWAY_DB_DIAGNOSTICS_UNAVAILABLE');
  }
  return {
    ...info,
    default_schema: 'ods'
  };
}
const tableKinds = new Set(['table', 'partitioned table', 'view', 'materialized view', 'foreign table']);
async function listPage(a, sql, query, params, keys, validRow) {
  const result = await sql(`${query} LIMIT ${a.limit + 1} OFFSET ${a.offset}`, params);
  const rows = tabular(result, keys, a.limit + 1);
  if (!rows.every(validRow) || new Set(rows.map(row => row[keys[0]])).size !== rows.length) {
    bad('GATEWAY_RESULT_INCOMPLETE');
  }
  const items = rows.slice(0, a.limit);
  return {
    items,
    next_offset: result.truncated || rows.length > items.length ? a.offset + items.length : null
  };
}
async function listSchemas(a, sql, gatewayCapabilities) {
  const validRow = row => id(row.schema);
  if (gatewayCapabilities?.has('warehouse_schemas')) {
    try {
      const result = await listPage(a, sql, 'SELECT schema FROM information_schema.warehouse_schemas ORDER BY schema', [], ['schema'], validRow);
      return {
        ...result,
        schema_scope: 'authorized_schema_usage'
      };
    } catch (error) {
      // Allow older peers only on a confirmed unsupported response. Other errors retain their receipt.
      if (!(error instanceof WarehouseError) || error.code !== 'unsupported_sql' || error.details.http_status !== 422 || !requestId(error.details.request_id)) throw error;
    }
  }
  const result = await listPage(a, sql, 'SELECT DISTINCT table_schema AS schema FROM information_schema.warehouse_tables ORDER BY table_schema', [], ['schema'], validRow);
  return {
    ...result,
    schema_scope: 'readable_table_schemas'
  };
}
async function listTables(a, sql) {
  const params = [a.schema];
  let query = 'SELECT table_name AS name, kind FROM information_schema.warehouse_tables WHERE table_schema = $1';
  if (a.search) {
    params.push('%' + a.search.replace(/[\\_%]/g, value => '\\' + value) + '%');
    query += ' AND table_name ILIKE $2';
  }
  const result = await listPage(a, sql, query + ' ORDER BY table_name', params, ['name', 'kind'], row => id(row.name) && tableKinds.has(row.kind));
  return {
    schema: a.schema,
    ...result
  };
}
export async function inspect(n, input, access) {
  const {
    objects,
    sql,
    gatewayCapabilities,
    authorizationTruncated
  } = access;
  const a = argumentsFor(n, input);
  if (!Array.isArray(objects)) bad('AUTHORIZATION_DISCOVERY_FAILED');
  if (n === 'connection_info') return connectionInfo(sql);
  if (n === 'list_schemas') return listSchemas(a, sql, gatewayCapabilities);
  if (n === 'list_tables') return listTables(a, sql);
  if (n === 'describe_table') {
    requireDiscoverable(a, objects, authorizationTruncated);
    const page = await metadata(a, sql, a.limit + 1, a.offset);
    const items = page.rows.slice(0, a.limit);
    if (!items.length && page.more) throw new WarehouseError('GATEWAY_METADATA_INCOMPLETE', {
      stage: 'metadata'
    });
    const next = page.more || page.rows.length > a.limit ? a.offset + items.length : null;
    const result = {
      schema: a.schema,
      table: a.table,
      items,
      next_offset: next,
      status: items.length ? next === null ? 'success' : 'partial_success' : a.offset > 0 ? 'empty' : 'metadata_unavailable'
    };
    if (result.status === 'metadata_unavailable') {
      result.preflight_reason = 'authorized_entry_without_visible_columns';
      result.business_sql_executed = false;
    }
    if (page.source === standardCatalog) result.metadata_source = standardCatalog;
    if (a.sample_rows && items.length) {
      const fields = items.slice(0, MAX_COLUMNS);
      const sample = await preview({
        ...a,
        limit: a.sample_rows,
        offset: 0
      }, fields.map(field => field.name), sql);
      result.sample_row_count = sample.rows.length;
      if (sample.rows.length < a.sample_rows && sample.next_offset !== null) result.sample_truncated = true;
      fields.forEach((field, i) => {
        field.sample_values = sample.rows.map(row => row[i]);
        const affected = sample.truncated_cells.filter(position => position[1] === i).map(position => position[0]);
        if (affected.length) field.truncated_sample_indices = affected;
      });
    }
    return result;
  }
  const required = [...(a.columns ?? []), ...Object.keys(a.filters ?? {}), ...(a.order_by ?? [])];
  const names = await verifiedColumns(a, required, access, a.columns ? 0 : MAX_COLUMNS);
  return preview(a, a.columns ?? [...names.keys()].slice(0, MAX_COLUMNS), sql);
}
export async function readScopedSample(period, fields, access) {
  const table = {
    schema: 'dws',
    table: 'dws_ads_daily',
    limit: 1,
    offset: 0,
    order_by: ['date', 'channel']
  };
  const columns = await verifiedColumns(table, fields, access);
  if (columns.get('date')?.data_type.toLowerCase() !== 'date') {
    throw new WarehouseError('FIELD_MAPPING_UNVERIFIED', {
      stage: 'metadata',
      unverified_columns: ['date']
    });
  }
  const result = await preview(table, fields, access.sql, period);
  if (result.rows.some(row => !/^\d{4}-\d{2}-\d{2}$/.test(row[0] ?? '') || row[0] < period.start_date || row[0] > period.end_date)) {
    throw new WarehouseError('GATEWAY_RESULT_SCOPE_MISMATCH', {
      stage: 'read_rows'
    });
  }
  return {
    ...result,
    ...period,
    sample_limit: 1
  };
}
