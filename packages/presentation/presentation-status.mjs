const requestPattern = /^[0-9a-f]{32}$/;
const tracePattern = /^(?:[0-9a-f]{24}|[0-9a-f]{32})$/;
const identifierPattern = /^[A-Za-z_][A-Za-z0-9_$]{0,62}$/;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const codePattern = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/i;
const observationPattern = /^o(?:[1-9]|1\d|20)$/;
const failureStates = new Set(['denied', 'auth_failed', 'authentication_failed', 'not_found', 'not_visible', 'not_verified', 'metadata_unavailable', 'invalid_request', 'unavailable', 'blocked', 'skipped', 'failed', 'timeout', 'cancelled']);
export const explorationLabels = Object.freeze({
  inferred: '推断',
  assumed: '暂定假设',
  unknown: '待核验',
  conflicted: '证据冲突'
});
export const explorationNotesSchema = {
  type: 'array',
  maxItems: 4,
  items: {
    type: 'object',
    additionalProperties: false,
    required: ['status', 'text'],
    properties: {
      status: {
        type: 'string',
        enum: Object.keys(explorationLabels)
      },
      text: {
        type: 'string',
        minLength: 1,
        maxLength: 240
      },
      observation_refs: {
        type: 'array',
        maxItems: 4,
        items: {
          type: 'string',
          pattern: observationPattern.source
        }
      }
    }
  }
};
export function readExplorationNotes(notes, observationIds = new Set(), question = '') {
  if (!Array.isArray(notes) || notes.length > 4) throw Error('INVALID_EXPLORATION_NOTES');
  const original = question.replace(/\s/gu, '').trim();
  return notes.map(note => {
    if (!note || typeof note !== 'object' || Array.isArray(note) || Object.keys(note).some(key => !['status', 'text', 'observation_refs'].includes(key)) || typeof note.status !== 'string' || !Object.hasOwn(explorationLabels, note.status) || typeof note.text !== 'string') throw Error('INVALID_EXPLORATION_NOTES');
    const text = note.text.replace(/\s+/gu, ' ').trim();
    const refs = note.observation_refs === undefined ? [] : note.observation_refs;
    if (!text || [...note.text].length > 240 || /[\p{Cc}\p{Cf}]|```|https?:\/\/|\[[^\]]+\]\(|\bSELECT\b.{0,180}\bFROM\b|\b(?:INSERT|DELETE|UPDATE)\s+(?:INTO|FROM|\w+\s+SET)\b|\bBearer\s+[A-Za-z0-9_-]+|(?:password|secret|token|密钥|密码)\s*[=:：]/iu.test(note.text) || original.length >= 12 && text.replace(/\s/gu, '').includes(original) || !Array.isArray(refs) || refs.length > 4 || refs.some(ref => typeof ref !== 'string' || !observationPattern.test(ref) || !observationIds.has(ref))) throw Error('INVALID_EXPLORATION_NOTES');
    return {
      status: note.status,
      text,
      observation_refs: [...new Set(refs)]
    };
  });
}
export const requestId = value => typeof value === 'string' && requestPattern.test(value) ? value : undefined;
export const traceId = value => typeof value === 'string' && tracePattern.test(value) ? value : undefined;
export const httpStatus = value => Number.isInteger(value) && value >= 100 && value <= 599 ? value : undefined;
const codeToken = value => typeof value === 'string' && value.length <= 64 && codePattern.test(value) ? value : undefined;
const identifier = value => typeof value === 'string' && identifierPattern.test(value) ? value : undefined;
const date = value => typeof value === 'string' && datePattern.test(value) ? value : undefined;
export function safeScope(args = {}) {
  const schema = identifier(args.schema);
  const table = identifier(args.table);
  const start_date = date(args.start_date);
  const end_date = date(args.end_date);
  const scope = {};
  if (schema && table) Object.assign(scope, {
    schema,
    table,
    resource: `${schema}.${table}`
  });
  if (start_date && end_date && start_date <= end_date) Object.assign(scope, {
    start_date,
    end_date
  });
  const fields = args.fields ?? args.columns;
  if (Array.isArray(fields)) scope.fields = [...new Set(fields.map(identifier).filter(Boolean))].slice(0, 24);
  return scope;
}
export function toolEvidence(name, value, error, observedAt) {
  const request_id = requestId(value?.request_id ?? error?.request_id);
  const http_status = httpStatus(value?.http_status ?? error?.http_status);
  const status = value?.status ?? error?.status;
  const code = codeToken(value?.code ?? error?.code ?? value?.error ?? error?.message);
  const common = {
    request_id,
    http_status,
    observed_at: observedAt
  };
  if (value?.metadata_provider === 'openmetadata' && ['list_tables', 'describe_table'].includes(name)) {
    const metadata = {
      observed_at: observedAt,
      provider: 'openmetadata'
    };
    if (value.ok !== true || !Array.isArray(value.items) || !['success', 'partial_success', 'empty'].includes(status)) {
      return {
        ...metadata,
        status: failureStates.has(status) ? status : 'failed',
        code: code ?? 'OPENMETADATA_RESULT_INVALID'
      };
    }
    return {
      ...metadata,
      status
    };
  }
  if (name === 'list_authorized_objects' && status === 'not_visible' && value?.ok === true && !error && !code && request_id) {
    return {
      ...common,
      status: 'not_visible'
    };
  }
  if (failureStates.has(status) || error || value?.ok === false || value?.error || !value) {
    const normalized = code?.toUpperCase();
    let kind = status === 'authentication_failed' ? 'auth_failed' : status;
    if (!failureStates.has(status)) {
      if (['NO_LIVE_VERIFIED_EVENT', 'FEISHU_EVENT_EXPIRED', 'INVALID_FEISHU_CONTEXT', 'AUTHENTICATION_FAILED', 'UNAUTHENTICATED'].includes(normalized) || http_status === 401) kind = 'auth_failed';else if (['UNSUPPORTED_SQL', 'INVALID_ARGUMENTS', 'QUERY_SCOPE_MISMATCH'].includes(normalized) || http_status === 400) kind = 'invalid_request';else if (normalized === 'OBJECT_NOT_GRANTED') kind = 'not_visible';else if (['COLUMN_NOT_GRANTED', 'PERMISSION_DENIED', 'ACCESS_DENIED', 'FORBIDDEN'].includes(normalized) || http_status === 403) kind = 'denied';else if (['OBJECT_NOT_FOUND', 'RESOURCE_NOT_FOUND', 'TABLE_NOT_FOUND'].includes(normalized)) kind = 'not_found';else if (['COLUMN_NOT_READABLE', 'COLUMN_READABILITY_UNVERIFIED', 'NO_READABLE_COLUMNS', 'METADATA_UNAVAILABLE'].includes(normalized)) kind = 'metadata_unavailable';else if (error?.name === 'TimeoutError' || normalized?.endsWith('_TIMEOUT')) kind = 'timeout';else if (error?.name === 'AbortError') kind = 'cancelled';else if (http_status === 429 || (http_status ?? 0) >= 500 || normalized?.endsWith('_UNAVAILABLE')) kind = 'unavailable';else kind = 'failed';
    }
    return {
      ...common,
      status: kind,
      code: code ?? 'QUERY_FAILED'
    };
  }
  if (name !== 'business_ontology' && !request_id) return {
    ...common,
    status: 'failed',
    code: 'GATEWAY_RESULT_UNVERIFIED'
  };
  if (name === 'describe_table' && Array.isArray(value?.items) && !value.items.length && value.next_offset == null) {
    return {
      ...common,
      status: 'metadata_unavailable',
      code: 'METADATA_UNAVAILABLE'
    };
  }
  const empty = status === 'empty' || Array.isArray(value?.rows) && !value.rows.length && !value.truncated && value.next_offset == null;
  return {
    ...common,
    status: empty ? 'empty' : status === 'partial_success' ? 'partial_success' : 'success'
  };
}
export function taskTitle(name, scope = {}) {
  switch (name) {
    case 'describe_table':
      return '字段核验';
    case 'list_authorized_objects':
      return '授权目录可见性';
    case 'list_tables':
      return '数据资产发现';
    case 'read_rows':
      return '明细样例';
    case 'query_sql':
      return 'SQL 查询';
    case 'business_ontology':
      return '业务口径';
    default:
      return '查询';
  }
}
export function taskOutcome(name, state) {
  const status = state?.status;
  if (state?.provider === 'openmetadata') {
    if (status === 'empty') return 'OpenMetadata 目录没有返回匹配项。';
    if (status === 'not_visible') return '目标不在测试私聊的 OpenMetadata 目录范围。';
    if (status === 'auth_failed' || status === 'denied') return 'OpenMetadata 目录身份或访问校验未通过。';
    return 'OpenMetadata 未返回可用的目录结果。';
  }
  if (status === 'metadata_unavailable') {
    if (name === 'describe_table') return '未返回可读字段，物理字段映射待核验。';
    if (name === 'read_rows') return '请求字段未能通过可读性核验，未取得明细。';
    return '未能核验所需的可读字段。';
  }
  if (status === 'blocked' && state.code === 'BUSINESS_SCOPE_MISMATCH') return '调用参数超出本轮核定范围，未提交查询。';
  if (status === 'blocked' || status === 'skipped') return '依赖的字段或范围尚未核验，未执行查询。';
  if (status === 'denied') return '当前会话未获该操作所需权限。';
  if (status === 'auth_failed') return '本轮消息身份核验未通过，查询未完成。';
  if (status === 'not_visible') return '本轮授权目录未返回目标对象，字段和数据访问状态待核验。';
  if (status === 'not_verified') return '授权目录不完整，当前目标可见性待核验；不能判定缺权。';
  if (status === 'not_found') return state.code?.toLowerCase() === 'column_not_found' ? '网关明确报告请求字段不存在。' : '当前接口报告该资源不存在。';
  if (status === 'invalid_request') return '当前查询请求未通过校验，未取得结果。';
  if (status === 'unavailable') return '查询服务暂不可用，结果未确认。';
  if (status === 'timeout') return '查询超时，结果未确认。';
  if (status === 'cancelled') return '查询已取消。';
  if (status === 'failed') return '查询执行失败，未取得结果。';
  if (status === 'empty') return '查询成功，原范围内无匹配记录。';
  return undefined;
}
