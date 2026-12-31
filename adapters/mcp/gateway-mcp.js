import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { authorizationArgs, discoveryTool } from '../../packages/connectors/gateway/authorization-catalog.js';
import { argumentsFor, inspector } from '../../packages/connectors/gateway/inspection.js';
import { querySqlArgs, querySqlDef } from '../../packages/connectors/gateway/query-sql.js';
export const tool = 'list_authorized_objects';
export const warehouseCatalog = [...inspector, querySqlDef];
// These two additional tools remain part of the desktop agent's existing tool set.
export const catalog = [discoveryTool, ...warehouseCatalog];
export function validate(name, args) {
  if (name === querySqlDef.name) {
    querySqlArgs(args);
    return;
  }
  if (name === tool) {
    authorizationArgs(args);
    return;
  }
  argumentsFor(name, args);
}
function toolServer(definitions, execute, signal) {
  if (typeof execute !== 'function' || !(signal instanceof AbortSignal)) throw Error('VERIFIED_MCP_CONTEXT_REQUIRED');
  const allowed = new Set(definitions.map(entry => entry.name));
  const server = new Server({
    name: 'sql-gateway-warehouse',
    version: '0.3.25'
  }, {
    capabilities: {
      tools: {}
    }
  });
  server.setRequestHandler(ListToolsRequestSchema, async (_request, extra) => {
    signal.throwIfAborted();
    extra.signal.throwIfAborted();
    return {
      tools: definitions
    };
  });
  server.setRequestHandler(CallToolRequestSchema, async ({
    params
  }, extra) => {
    const requestSignal = AbortSignal.any([signal, extra.signal]);
    requestSignal.throwIfAborted();
    const {
      name,
      arguments: args = {}
    } = params;
    if (!allowed.has(name)) throw Error('INVALID_TOOL');
    validate(name, args);
    const result = await execute(name, args, requestSignal);
    requestSignal.throwIfAborted();
    if (!result || typeof result !== 'object' || Array.isArray(result)) throw Error('INVALID_GATEWAY_RESULT');
    return {
      content: [{
        type: 'text',
        text: JSON.stringify(result)
      }],
      structuredContent: result,
      ...(result.ok === false ? {
        isError: true
      } : {})
    };
  });
  return server;
}

/** The host supplies a dispatcher already bound to an authenticated caller and lease. */
export function createGatewayMcpServer({
  execute,
  signal
} = {}) {
  return toolServer(warehouseCatalog, execute, signal);
}
export async function mcpCall(name, args, lookup, signal) {
  validate(name, args);
  const warehouseTool = warehouseCatalog.some(definition => definition.name === name);
  const options = {
    execute: (selected, input, requestSignal) => {
      if (selected !== name) throw Error('INVALID_TOOL');
      return lookup(selected, input, requestSignal);
    },
    signal
  };
  const server = warehouseTool ? createGatewayMcpServer(options) : toolServer(catalog, options.execute, signal);
  const client = new Client({
    name: 'desktop-feishu',
    version: '0.3.25'
  });
  const [a, b] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(b);
    await client.connect(a);
    const response = await client.callTool({
      name,
      arguments: args
    }, undefined, {
      signal,
      timeout: 40000
    });
    if (response.structuredContent) return response.structuredContent;
    throw Error('MCP_CALL_FAILED');
  } finally {
    await Promise.allSettled([client.close(), server.close()]);
  }
}
