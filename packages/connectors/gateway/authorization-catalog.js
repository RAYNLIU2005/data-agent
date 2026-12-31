const nameRule = {
  type: 'string',
  maxLength: 63
};
export const authorizationSchema = {
  type: 'object',
  properties: {
    schema: {
      ...nameRule,
      description: '精确 schema，保留大小写；空字符串表示不限'
    },
    table: {
      ...nameRule,
      description: '精确对象名，须同时传 schema；名称未知请传空字符串或省略'
    },
    search: {
      type: 'string',
      maxLength: 128,
      description: '只在未填写精确 table 时按对象名模糊匹配；空字符串表示不限'
    },
    limit: {
      type: 'integer',
      minimum: 1,
      maximum: 100,
      default: 100
    },
    offset: {
      type: 'integer',
      minimum: 0,
      maximum: Number.MAX_SAFE_INTEGER,
      default: 0
    }
  },
  additionalProperties: false
};
const identifier = value => typeof value === 'string' && value.length > 0 && !value.includes('\0') && Buffer.byteLength(value) <= 63;
export function authorizationArgs(input) {
  const properties = authorizationSchema.properties;
  if (!input || ![null, Object.prototype].includes(Object.getPrototypeOf(input)) || Object.keys(input).some(key => !Object.hasOwn(properties, key))) throw Error('INVALID_ARGUMENTS');
  const {
    schema = '',
    table = '',
    search = '',
    limit = 100,
    offset = 0
  } = input;
  if (schema !== '' && !identifier(schema) || table !== '' && (!identifier(table) || !schema) || typeof search !== 'string' || search.includes('\0') || [...search].length > 128 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger(offset) || offset < 0) throw Error('INVALID_ARGUMENTS');
  return {
    schema,
    table,
    search: table ? '' : search.trim(),
    limit,
    offset
  };
}
export function authorizationPage(input, objects, upstreamTruncated) {
  const {
    schema,
    table,
    search,
    limit,
    offset
  } = authorizationArgs(input);
  const term = search?.toLowerCase();
  const matches = objects.filter(item => (!schema || item.schema === schema) && (!table || item.object_name === table) && (!term || item.object_name.toLowerCase().includes(term)));
  // The same catalog can arrive in a different order on a later request.
  const key = item => item.schema + '\0' + item.object_name;
  matches.sort((a, b) => key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0);
  const items = matches.slice(offset, offset + limit);
  const next_offset = offset + items.length < matches.length ? offset + items.length : null;
  const exactFound = Boolean(table && matches.length);
  const truncated = next_offset !== null || upstreamTruncated && !exactFound;
  return {
    status: truncated ? 'partial_success' : items.length ? 'success' : table && !exactFound ? 'not_visible' : 'empty',
    object_count: objects.length,
    matched_count: matches.length,
    counts_complete: !upstreamTruncated,
    items,
    next_offset,
    truncated,
    upstream_truncated: upstreamTruncated
  };
}
export const discoveryTool = {
  name: 'list_authorized_objects',
  description: '查询本轮飞书个人或群的 Gateway 授权登记，不读取业务行。优先以 schema+table 精确核验或用 search 缩小候选，过滤后可按 next_offset 分页。upstream_truncated 为 true 时，未命中不表示缺权；授权登记不保证物理对象或字段可读。',
  inputSchema: authorizationSchema
};
