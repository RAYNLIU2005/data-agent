import { argumentsFor } from '../gateway/inspection.js';
export const database = 'local-postgres.data';
export const identifier = /^[a-z_][a-z0-9_$]{0,62}$/i;
export const metadataSource = {
  metadata_provider: 'openmetadata',
  business_sql_executed: false
};
export const fail = (status, code) => ({
  ...metadataSource,
  ok: false,
  status,
  code
});
export const safeText = (value, max) => typeof value === 'string' ? value.replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim().slice(0, max) || undefined : undefined;
export function catalogArgs(name, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.hasOwn(input, 'sample_rows')) throw Error('INVALID_ARGUMENTS');
  if (name === 'describe_table') {
    if (!identifier.test(input.schema) || typeof input.schema !== 'string' || typeof input.table !== 'string' || !identifier.test(input.table)) throw Error('INVALID_ARGUMENTS');
    return argumentsFor(name, input);
  }
  if (name !== 'list_tables') throw Error('INVALID_ARGUMENTS');
  if (Object.hasOwn(input, 'schema') && (typeof input.schema !== 'string' || !identifier.test(input.schema))) throw Error('INVALID_ARGUMENTS');
  const args = argumentsFor(name, {
    ...input,
    schema: input.schema ?? 'ods'
  });
  if (!Object.hasOwn(input, 'schema')) {
    if ([...args.search.trim()].length < 2) throw Error('CROSS_SCHEMA_SEARCH_TERM_REQUIRED');
    return {
      ...args,
      schema: null,
      search: args.search.trim()
    };
  }
  return args;
}
export function searchFilter(args) {
  const prefix = args.schema ? database + '.' + args.schema + '.' : database + '.';
  const search = args.search.replace(/[\\*?]/g, '\\$&');
  return search ? {
    wildcard: {
      fullyQualifiedName: {
        value: prefix + '*' + search + '*',
        case_insensitive: true
      }
    }
  } : {
    prefix: {
      fullyQualifiedName: prefix
    }
  };
}
export function projectSearch(raw, args) {
  if (!Array.isArray(raw.results) || raw.results.length > args.limit || !Number.isSafeInteger(raw.total) || raw.total < 0) return fail('unavailable', 'OPENMETADATA_RESULT_INVALID');
  const end = args.offset + raw.results.length;
  if (end > raw.total && raw.results.length || !raw.results.length && end < raw.total) return fail('unavailable', 'OPENMETADATA_RESULT_INVALID');
  const prefix = database + '.',
    term = args.search.toLowerCase();
  const items = [];
  for (const row of raw.results) {
    if (row?.entityType !== 'table' || row.deleted !== false || typeof row.fullyQualifiedName !== 'string' || !row.fullyQualifiedName.startsWith(prefix)) continue;
    const parts = row.fullyQualifiedName.slice(prefix.length).split('.');
    if (parts.length !== 2 || !parts.every(x => identifier.test(x))) continue;
    const [schema, name] = parts;
    if (args.schema && schema !== args.schema || !name.toLowerCase().includes(term)) continue;
    items.push({
      schema,
      name,
      fully_qualified_name: row.fullyQualifiedName,
      table_type: safeText(row.tableType, 64)
    });
  }
  if (new Set(items.map(x => x.fully_qualified_name)).size !== items.length) return fail('unavailable', 'OPENMETADATA_RESULT_INVALID');
  const next_offset = end < raw.total ? end : null;
  return {
    ...metadataSource,
    ok: true,
    status: next_offset !== null ? 'partial_success' : items.length ? 'success' : 'empty',
    schema: args.schema,
    items,
    next_offset,
    catalog_scope: args.schema ? 'one_schema' : 'configured_database',
    raw_page_filtered: raw.results.length !== items.length
  };
}
export const metadataTools = [{
  name: 'openmetadata_search_tables',
  description: '仅测试私聊：按指定 Schema 和表名找表；省略 schema 时必须提供至少2字符 search，在配置数据库内跨 Schema 找候选（可返回 DWD/DWS/ADS 等）。目录不是授权，取数前仍由 Gateway 核验。按 next_offset 翻页。',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      schema: {
        type: 'string',
        minLength: 1,
        maxLength: 63,
        description: '省略时仅允许有关键词的跨 schema 搜索'
      },
      search: {
        type: 'string',
        maxLength: 128,
        description: '表名子串；跨 schema 必填至少2字符'
      },
      limit: {
        type: 'integer',
        minimum: 1,
        maximum: 100
      },
      offset: {
        type: 'integer',
        minimum: 0,
        maximum: 1000000
      }
    }
  }
}, {
  name: 'openmetadata_describe_table',
  description: '从 OpenMetadata 读取指定表的字段名称、类型、注释和列可空性（若目录有声明）。结果是目录元数据。需要样本时使用 Gateway read_rows。',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['schema', 'table'],
    properties: {
      schema: {
        type: 'string',
        minLength: 1,
        maxLength: 63
      },
      table: {
        type: 'string',
        minLength: 1,
        maxLength: 63
      },
      limit: {
        type: 'integer',
        minimum: 1,
        maximum: 100
      },
      offset: {
        type: 'integer',
        minimum: 0,
        maximum: 1000000
      }
    }
  }
}];
