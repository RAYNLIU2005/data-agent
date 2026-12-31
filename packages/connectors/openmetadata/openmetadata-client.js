import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { database, metadataSource, fail, safeText, catalogArgs, searchFilter, projectSearch } from './metadata-query-core.js';
const endpoint = new URL('https://openmetadata.gl-inet.net/mcp');
const tableFqn = ({
  schema,
  table
}) => `${database}.${schema}.${table}`;
const limitBytes = 1024 * 1024;
export { metadataTools } from './metadata-query-core.js';
export function directoryOperation(name) {
  if (name === 'openmetadata_search_tables') return 'list_tables';
  if (name === 'openmetadata_describe_table') return 'describe_table';
}
function readResult(result) {
  if (result.isError || result.content?.some(item => item.type !== 'text')) throw Error('OPENMETADATA_RESULT_INVALID');
  if (result.structuredContent && typeof result.structuredContent === 'object' && !Array.isArray(result.structuredContent)) return result.structuredContent;
  const content = result.content;
  if (content?.length !== 1 || typeof content[0].text !== 'string') throw Error('OPENMETADATA_RESULT_INVALID');
  const parsed = JSON.parse(content[0].text);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw Error('OPENMETADATA_RESULT_INVALID');
  return parsed;
}
async function callCatalog(token, tool, args, signal, send) {
  const client = new Client({
    name: 'desktop-feishu-openmetadata',
    version: '0.3.25'
  });
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(9000)]);
  let httpStatus;
  const fetchCatalog = async (url, init) => {
    deadline.throwIfAborted();
    if (String(url) !== endpoint.href) throw Error('OPENMETADATA_ENDPOINT_MISMATCH');
    const headers = new Headers(init?.headers);
    headers.set('Authorization', 'Bearer ' + token);
    const stop = init?.signal ? AbortSignal.any([init.signal, deadline]) : deadline;
    const response = await send(url, {
      ...init,
      headers,
      signal: stop,
      redirect: 'error'
    });
    if (response.status === 401 || response.status === 403 || response.status >= 500) httpStatus = response.status;
    if (Number(response.headers.get('content-length')) > limitBytes) {
      await response.body?.cancel();
      throw Error('OPENMETADATA_RESULT_INVALID');
    }
    if (!response.body) return response;
    let bytes = 0;
    const body = response.body.pipeThrough(new TransformStream({
      transform(chunk, controller) {
        bytes += chunk.byteLength;
        if (bytes > limitBytes) throw Error('OPENMETADATA_RESULT_INVALID');
        controller.enqueue(chunk);
      }
    }));
    return new Response(body, {
      status: response.status,
      headers: response.headers
    });
  };
  try {
    await client.connect(new StreamableHTTPClientTransport(endpoint, {
      fetch: fetchCatalog
    }), {
      signal: deadline
    });
    let cursor;
    for (let page = 0; page < 5; page++) {
      const list = await client.listTools(cursor ? {
        cursor
      } : {}, {
        signal: deadline
      });
      const found = list.tools.find(item => item.name === tool);
      if (found) {
        if (found.annotations?.destructiveHint === true || found.annotations?.readOnlyHint === false) {
          return fail('unavailable', 'OPENMETADATA_TOOL_NOT_READ_ONLY');
        }
        const result = await client.callTool({
          name: tool,
          arguments: args
        }, undefined, {
          signal: deadline
        });
        return readResult(result);
      }
      if (!list.nextCursor || list.nextCursor === cursor) break;
      cursor = list.nextCursor;
    }
    return fail('unavailable', 'OPENMETADATA_TOOL_UNAVAILABLE');
  } catch {
    signal.throwIfAborted();
    if (httpStatus === 401) return fail('auth_failed', 'OPENMETADATA_AUTH_REQUIRED');
    if (httpStatus === 403) return fail('denied', 'OPENMETADATA_ACCESS_DENIED');
    if (deadline.aborted) return fail('timeout', 'OPENMETADATA_TIMEOUT');
    return fail('unavailable', 'OPENMETADATA_REQUEST_FAILED');
  } finally {
    await client.close();
  }
}
function projectDetails(raw, args) {
  if (raw.fullyQualifiedName !== tableFqn(args) || raw.deleted !== false || !Array.isArray(raw.columns)) {
    return fail('metadata_unavailable', 'OPENMETADATA_ENTITY_UNVERIFIED');
  }
  const items = raw.columns.slice(0, args.limit).flatMap(column => {
    const name = safeText(column?.name, 63);
    const data_type = safeText(column?.dataTypeDisplay ?? column?.dataType, 150);
    if (!name || !data_type) return [];
    const comment = safeText(column.description, 512);
    const result = {
      name,
      data_type,
      ...(comment ? {
        comment
      } : {})
    };
    if (column.constraint === 'NOT_NULL' || column.constraint === 'NULL') result.not_null = column.constraint === 'NOT_NULL';
    return [result];
  });
  if (items.length !== Math.min(raw.columns.length, args.limit) || new Set(items.map(column => column.name)).size !== items.length) {
    return fail('metadata_unavailable', 'OPENMETADATA_COLUMN_PAGE_INVALID');
  }
  const next_offset = raw.hasMoreColumns === true || raw.columns.length > args.limit ? args.offset + items.length : null;
  if (!items.length && (next_offset !== null || !args.offset)) return fail('metadata_unavailable', 'OPENMETADATA_COLUMNS_UNAVAILABLE');
  return {
    ...metadataSource,
    ok: true,
    status: next_offset !== null ? 'partial_success' : items.length ? 'success' : 'empty',
    schema: args.schema,
    table: args.table,
    fully_qualified_name: raw.fullyQualifiedName,
    items,
    next_offset,
    description: safeText(raw.description, 512)
  };
}
export function createOpenMetadataLookup({
  chat,
  user,
  getToken,
  send = fetch
}) {
  return async (facts, signal, operation, input) => {
    signal.throwIfAborted();
    if (facts.scope !== 'dm' || facts.chat !== chat || facts.sender !== user) {
      return fail('denied', 'OPENMETADATA_PRIVATE_SCOPE_REQUIRED');
    }
    const name = directoryOperation(operation);
    let args;
    try {
      args = catalogArgs(name, input);
    } catch {
      return fail('invalid_request', 'OPENMETADATA_INVALID_ARGUMENTS');
    }
    let token;
    try {
      token = getToken();
    } catch {
      return fail('auth_failed', 'OPENMETADATA_AUTH_REQUIRED');
    }
    if (typeof token !== 'string' || !/^[A-Za-z0-9._~+/=-]{1,8192}$/.test(token)) {
      return fail('auth_failed', 'OPENMETADATA_AUTH_REQUIRED');
    }
    if (name === 'describe_table') {
      const raw = await callCatalog(token, 'get_entity_details', {
        entityType: 'table',
        fqn: tableFqn(args),
        columnLimit: args.limit,
        columnOffset: args.offset
      }, signal, send);
      return raw.ok === false ? raw : projectDetails(raw, args);
    }
    const filter = searchFilter(args);
    const raw = await callCatalog(token, 'search_metadata', {
      query: '*',
      entityType: 'table',
      size: args.limit,
      from: args.offset,
      queryFilter: JSON.stringify(filter),
      fields: 'fullyQualifiedName,entityType,name,tableType,deleted'
    }, signal, send);
    if (raw.ok === false) return raw;
    return projectSearch(raw, args);
  };
}
