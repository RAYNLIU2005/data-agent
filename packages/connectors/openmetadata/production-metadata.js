import { catalogArgs, fail } from './metadata-query-core.js';
import { createOpenMetadataLookup, directoryOperation } from './openmetadata-client.js';
const objectKey = (schema, table) => JSON.stringify([schema, table]);
const pageCap = 10;
const gateFailure = result => ({
  ...fail(result.status === 'denied' || result.status === 'not_visible' ? 'denied' : 'not_verified', result.code ?? 'OPENMETADATA_GATEWAY_SCOPE_UNVERIFIED'),
  ...(result.request_id ? {
    gateway_request_id: result.request_id
  } : {})
});
export function createProductionMetadataLookup({
  lookup,
  getToken,
  readCatalog = createOpenMetadataLookup
}) {
  return async (facts, signal, operation, input) => {
    signal.throwIfAborted();
    if (facts.scope !== 'dm') return fail('denied', 'OPENMETADATA_PRIVATE_SCOPE_REQUIRED');
    const action = directoryOperation(operation);
    let args;
    try {
      args = catalogArgs(action, input);
    } catch {
      return fail('invalid_request', 'OPENMETADATA_INVALID_ARGUMENTS');
    }
    const describe = action === 'describe_table';
    const criteria = describe ? {
      schema: args.schema,
      table: args.table
    } : {
      ...(args.schema ? {
        schema: args.schema
      } : {}),
      ...(args.search ? {
        search: args.search.trim()
      } : {}),
      limit: 100
    };
    const approved = new Set();
    let offset = 0,
      complete = false,
      gatewayRequestId;
    for (let page = 0; page < pageCap; page++) {
      const grants = await lookup(facts, signal, 'list_authorized_objects', {
        ...criteria,
        offset
      });
      if (!grants.ok || !Array.isArray(grants.items)) return gateFailure(grants);
      gatewayRequestId = grants.request_id;
      for (const item of grants.items) approved.add(objectKey(item.schema, item.object_name));
      if (grants.next_offset == null) {
        complete = grants.upstream_truncated !== true;
        break;
      }
      if (!Number.isSafeInteger(grants.next_offset) || grants.next_offset <= offset) return gateFailure(grants);
      offset = grants.next_offset;
    }
    if (!approved.size || describe && !approved.has(objectKey(args.schema, args.table))) {
      return {
        ...fail(complete ? 'denied' : 'not_verified', complete ? 'OPENMETADATA_OBJECT_NOT_GRANTED' : 'OPENMETADATA_GATEWAY_SCOPE_UNVERIFIED'),
        gateway_request_id: gatewayRequestId
      };
    }
    const readable = new Set();
    if (describe) {
      let offset = 0;
      for (let page = 0; page < pageCap; page++) {
        const fields = await lookup(facts, signal, 'describe_table', {
          ...criteria,
          offset,
          limit: 100,
          sample_rows: 0
        });
        if (!fields.ok || !['success', 'partial_success', 'empty'].includes(fields.status) || !Array.isArray(fields.items)) return gateFailure(fields);
        for (const field of fields.items) readable.add(field.name);
        if (fields.next_offset == null) break;
        if (!Number.isSafeInteger(fields.next_offset) || fields.next_offset <= offset) return gateFailure(fields);
        offset = fields.next_offset;
      }
      if (!readable.size) return fail('not_verified', 'OPENMETADATA_READABLE_FIELDS_UNVERIFIED');
    }
    // Model input never supplies the identity. The verified production turn owns the lease.
    const read = readCatalog({
      chat: facts.chat,
      user: facts.sender,
      getToken
    });
    const result = await read(facts, signal, operation, input);
    signal.throwIfAborted();
    if (!result.ok) return result;
    const items = result.items.filter(item => describe ? readable.has(item.name) : approved.has(objectKey(item.schema, item.name)));
    const {
      description,
      ...safe
    } = result;
    return {
      ...safe,
      items,
      gateway_request_id: gatewayRequestId,
      gateway_scope_filtered: true,
      status: !complete || result.next_offset != null ? 'partial_success' : items.length ? 'success' : 'empty'
    };
  };
}
