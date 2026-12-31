import { adsCountFields, adsPeriod, adsTable } from './sample-scope.js';
import { authorizationArgs, authorizationPage } from './authorization-catalog.js';
import { argumentsFor, inspect, readScopedSample } from './inspection.js';
import { failure, requestId, safeCode, WarehouseError } from './warehouse-outcome.js';
import { querySqlArgs, querySqlDef, sqlObservation } from './query-sql.js';
import { sqlCapability, resultShape } from './sql-capabilities.js';
import { gatewayOrigin } from './endpoint.js';
async function post(route, body, token, send, signal, stage, timeout) {
  signal?.throwIfAborted();
  const deadline = AbortSignal.timeout(timeout);
  const abort = signal ? AbortSignal.any([signal, deadline]) : deadline;
  let res;
  try {
    res = await send(gatewayOrigin + route, {
      method: 'POST',
      redirect: 'error',
      signal: abort,
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body)
    });
    abort.throwIfAborted();
    const json = await res.json();
    abort.throwIfAborted();
    return {
      res,
      json
    };
  } catch (error) {
    signal?.throwIfAborted();
    const details = {
      stage,
      http_status: res?.status ?? null,
      request_id: requestId(res?.headers?.get('x-request-id'))
    };
    if (deadline.aborted || error?.name === 'TimeoutError') throw new WarehouseError('GATEWAY_TIMEOUT', details);
    if (!res) throw new WarehouseError('GATEWAY_UNAVAILABLE', details);
    throw new WarehouseError('GATEWAY_INVALID_RESPONSE', details);
  }
}

// The gateway contract scopes discovery by the trusted Feishu context.
export async function discover(context, tenant, token, send = fetch, signal, onReceipt = () => {}) {
  // The current Gateway verifies and persists private Feishu identities during
  // SQL admission. Object discovery is already scoped by the supplied trusted
  // Feishu context, so there is no separate subject-sync endpoint to call.
  void tenant;
  const discoveryStart = Date.now();
  const discovery = await post('/api/sql-authorized-objects', {
    feishu_context: context
  }, token, send, signal, 'discovery', 9000);
  const result = {
    ...discovery,
    stage: 'discovery',
    verified: true
  };
  onReceipt(render(result).receipt, discoveryStart);
  return result;
}
export function render({
  res,
  json,
  stage,
  verified
}) {
  const rid = requestId(json?.request_id ?? json?.error?.request_id);
  const code = safeCode(json?.error?.code);
  const ok = Boolean(verified && res.ok && rid && Array.isArray(json?.items) && (json.truncated === undefined || typeof json.truncated === 'boolean') && json.items.every(item => typeof item?.schema === 'string' && typeof item.object_name === 'string'));
  const receipt = {
    stage,
    status: res.status,
    code,
    request_id: rid,
    ok,
    ...(ok ? {
      object_count: json.items.length
    } : {})
  };
  const reply = ok ? `桌面版已连到网关。当前私聊获授权对象 ${json.items.length} 个。请求 ID：${rid}` : `桌面版收到消息，${stage === 'sync' ? '主体登记' : '授权发现'}未通过（HTTP ${res.status}，请求 ID：${rid ?? '无'}）。`;
  return {
    receipt,
    reply
  };
}
function feishuBinding(app, facts) {
  // Use the verified confirmation as provenance, never a synthetic scheduled message ID.
  const origin=facts?.scheduled ? facts.confirmation : facts?.id;
  if (!['dm', 'group'].includes(facts?.scope) || !/^cli_[\w-]{1,124}$/.test(app) || !/^ou_[\w-]{1,125}$/.test(facts.sender) || !/^oc_[\w-]{1,125}$/.test(facts.chat) || !/^om_[\w-]{1,125}$/.test(origin)) {
    throw new WarehouseError('INVALID_TRUSTED_FEISHU_CONTEXT', {
      stage: 'identity',
      status: 'authentication_failed'
    });
  }
  return {
    chat_type: facts.scope === 'group' ? 'group' : 'p2p',
    app_id: app,
    sender_open_id: facts.sender,
    chat_id: facts.chat,
    message_id: origin
  };
}
function checkSampleArgs(args) {
  const a = argumentsFor('read_rows', args);
  if (a.schema === adsTable.schema && a.table === adsTable.table && a.limit === 1 && a.offset === 0 && JSON.stringify(a.columns) === JSON.stringify(adsCountFields) && a.filters === null && a.order_by === null) return;
  throw new WarehouseError('QUERY_SCOPE_MISMATCH', {
    stage: 'validation',
    status: 'invalid_request'
  });
}
function resultStatus(result) {
  if (result.status) return result.status;
  if (result.truncated || result.next_offset != null || result.truncated_cells?.length) return 'partial_success';
  const data = result.rows ?? result.items;
  return Array.isArray(data) && !data.length ? 'empty' : 'success';
}
export function createWarehouseLookup({
  app,
  tenant,
  getToken,
  mark = () => {},
  send = fetch
}) {
  return async (facts, signal, operation, args) => {
    const started = Date.now();
    const trace = safeCode(facts?.requestId) ?? requestId(facts?.requestId);
    const audit = value => ({
      scope: facts?.scope,
      operation,
      ...(trace ? {
        trace_id: trace
      } : {}),
      ...value
    });
    const resource = [args?.schema, args?.table].every(value => typeof value === 'string' && /^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(value)) ? args.schema + '.' + args.table : undefined;
    const emit = (stage, start, value) => facts?.trace?.({
      stage,
      started: start,
      tool_name: operation,
      task_id: operation,
      resource,
      retry: 0,
      status: value.status,
      code: value.code,
      http_status: value.http_status,
      request_id: value.request_id
    });
    let previous = {};
    let capabilities;
    let phase = 'identity';
    const readReceipts = {};
    try {
      signal?.throwIfAborted();
      const context = feishuBinding(app, facts);
      const scope = facts.taskScope;
      const usesQuerySql = operation === querySqlDef.name;
      let statement;
      if (usesQuerySql) {
        phase = 'validation';
        if (scope) throw new WarehouseError('BUSINESS_SCOPE_MISMATCH', {
          stage: phase,
          status: 'blocked'
        });
        statement = querySqlArgs(args);
      }
      const scopedDetail = scope?.sample === true && operation === 'read_rows';
      let period;
      if (scopedDetail) {
        phase = 'validation';
        period = adsPeriod(scope);
        checkSampleArgs(args);
      }
      phase = 'discovery';
      let token;
      try {
        token = getToken();
      } catch {
        throw new WarehouseError('GATEWAY_EXECUTION_CREDENTIAL_UNAVAILABLE', {
          stage: 'identity',
          status: 'authentication_failed'
        });
      }
      if (typeof token !== 'string' || !token.trim()) {
        throw new WarehouseError('GATEWAY_EXECUTION_CREDENTIAL_UNAVAILABLE', {
          stage: 'identity',
          status: 'authentication_failed'
        });
      }
      const discovered = await discover(context, tenant, token, send, signal, (receipt, stageStart) => {
        mark('gateway', audit(receipt));
        const details = {
          http_status: receipt.status,
          request_id: receipt.request_id
        };
        const value = receipt.ok ? {
          ...details,
          status: 'success'
        } : failure(new WarehouseError(receipt.code ?? 'GATEWAY_INVALID_RESPONSE', details));
        emit('gateway_' + receipt.stage, stageStart, value);
      });
      const {
        receipt
      } = render(discovered);
      if (!receipt.ok) throw new WarehouseError(receipt.code ?? (receipt.stage === 'sync' && discovered.res.ok ? 'GATEWAY_SUBJECT_MISMATCH' : 'GATEWAY_INVALID_RESPONSE'), {
        stage: receipt.stage,
        http_status: receipt.status,
        request_id: receipt.request_id
      });
      capabilities = sqlCapability(discovered.res.headers);
      const objects = discovered.json.items;
      const authorizationTruncated = discovered.json.truncated === true;
      if (facts.scheduled) facts.checkScope(objects,authorizationTruncated);
      previous = {
        stage: 'discovery',
        http_status: receipt.status,
        request_id: receipt.request_id
      };
      if (operation === 'list_authorized_objects') {
        authorizationArgs(args);
        if (scope) {
          if (Object.keys(args).length) {
            throw new WarehouseError('QUERY_SCOPE_MISMATCH', {
              stage: 'validation',
              status: 'invalid_request'
            });
          }
          // A named-table turn can observe its own catalog entry without opening the rest of the catalog.
          const {
            schema,
            table
          } = scope;
          if (schema !== adsTable.schema || table !== adsTable.table) {
            throw new WarehouseError('INVALID_TRUSTED_QUERY_SCOPE', {
              stage: 'validation',
              status: 'invalid_request'
            });
          }
          const found = objects.some(object => object?.schema === schema && object?.object_name === table);
          const truncated = authorizationTruncated && !found;
          const items = found ? [{
            schema,
            object_name: table
          }] : [];
          const value = {
            ok: true,
            status: found ? 'success' : truncated ? 'partial_success' : 'not_visible',
            ...previous,
            object_count: items.length,
            items,
            truncated,
            discovery_scope: 'requested_object',
            resource: schema + '.' + table
          };
          emit('gateway_lookup', started, value);
          return value;
        }
        const value = {
          ok: true,
          ...previous,
          ...authorizationPage(args, objects, authorizationTruncated),
          sql_profile: capabilities
        };
        emit('gateway_lookup', started, value);
        return value;
      }
      const sql = async (statement, parameters, stage = operation) => {
        const sqlStart = Date.now();
        phase = stage;
        previous = {
          stage
        };
        const {
          res,
          json
        } = await post('/api/sql-executions', {
          feishu_context: context,
          sql: statement,
          parameters
        }, token, send, signal, stage, usesQuerySql ? 20000 : 12000);
        const id = requestId(json?.request_id ?? json?.error?.request_id);
        const code = safeCode(json?.error?.code);
        previous = {
          stage,
          http_status: res.status,
          request_id: id
        };
        if (id && (operation === 'describe_table' || operation === 'read_rows')) {
          if (stage === 'metadata') readReceipts.metadata_request_id = id;
          if (stage === 'read_rows' && operation === 'describe_table') readReceipts.sample_request_id = id;
        }
        mark('inspection', audit({
          stage,
          status: res.status,
          code,
          request_id: id
        }));
        if (!res.ok || !id || json?.error != null || !Array.isArray(json?.columns) || !Array.isArray(json?.rows) || json.truncated !== undefined && typeof json.truncated !== 'boolean' || json.row_count !== undefined && json.row_count !== json.rows.length) {
          const error = new WarehouseError(code ?? 'GATEWAY_INVALID_RESPONSE', previous);
          emit('gateway_sql', sqlStart, failure(error));
          throw error;
        }
        emit('gateway_sql', sqlStart, {
          ...previous,
          status: 'success'
        });
        return usesQuerySql ? {
          ...json,
          result_shape: resultShape(res.headers)
        } : json;
      };
      const capabilityHeader = discovered.res.headers?.get('x-gateway-capabilities');
      const gatewayCapabilities = new Set(capabilityHeader?.split(',').map(value => value.trim()));
      const access = {
        objects,
        sql,
        gatewayCapabilities,
        authorizationTruncated
      };
      let result;
      if (usesQuerySql) result = sqlObservation(await sql(statement.sql, statement.parameters));
      else if (scopedDetail) result = await readScopedSample(period, adsCountFields, access);
      else result = await inspect(operation, args, access);
      signal?.throwIfAborted();
      const status = resultStatus(result);
      if (!scope && operation === 'list_tables' && status === 'empty' && args.search && !args.offset) {
        // The physical search and the registration check address different questions.
        // Surface both observations without another Gateway call or a wider grant.
        const matching = authorizationPage({
          schema: args.schema,
          search: args.search,
          limit: 10
        }, objects, authorizationTruncated);
        result.authorization_matches = {
          items: matching.items,
          matched_count: matching.matched_count,
          counts_complete: matching.counts_complete,
          upstream_truncated: matching.upstream_truncated,
          next_offset: matching.next_offset,
          request_id: receipt.request_id
        };
      }
      const value = {
        ...result,
        ok: true,
        ...previous,
        ...readReceipts,
        status,
        ...(['connection_info', 'query_sql'].includes(operation) ? {
          sql_profile: capabilities
        } : {})
      };
      if (facts.scheduled && usesQuerySql && value.business_sql_executed===true && value.request_id)
        facts.scheduled.receipts.add(value.request_id);
      emit('gateway_lookup', started, value);
      return value;
    } catch (error) {
      signal?.throwIfAborted();
      const result = {
        ...failure(error, {
          stage: phase,
          ...previous
        }),
        ...readReceipts,
        ...(operation === 'query_sql' && capabilities ? {
          sql_profile: capabilities
        } : {})
      };
      if (facts?.scheduled && ['denied','authentication_failed'].includes(result.status))
        facts.scheduled.denied=true;
      const isGateway = ['sync', 'discovery', 'identity'].includes(result.stage);
      mark(isGateway ? 'gateway' : 'inspection', audit({
        ...result,
        result_status: result.status,
        status: result.http_status
      }));
      emit('gateway_lookup', started, result);
      return result;
    }
  };
}
