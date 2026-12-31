import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { def, query } from '../../packages/knowledge/ontology-core.js';
import { model } from '../../packages/knowledge/ontology-model.js';
export { def, query };
// Policy is a trusted server-side adapter callback, not a tool argument; default hides physical bindings.
export function server(policy = {}) {
  const s = new Server({
    name: 'business-ontology',
    version: model.version
  }, {
    capabilities: {
      tools: {}
    }
  });
  s.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [def]
  }));
  s.setRequestHandler(CallToolRequestSchema, async ({
    params
  }) => {
    if (params.name !== def.name) throw Error('UNKNOWN_TOOL');
    try {
      return {
        content: [{
          type: 'text',
          text: JSON.stringify(query(params.arguments, policy))
        }]
      };
    } catch (e) {
      if (!/^(INVALID_ONTOLOGY_QUERY|INVALID_PAGE|PATH_TARGET_REQUIRED)\b/.test(e.message)) throw e;
      return {
        isError: true,
        content: [{
          type: 'text',
          text: e.message
        }]
      };
    }
  });
  return s;
}
export async function ontologyCall(args, signal, policy = {}) {
  signal?.throwIfAborted();
  const s = server(policy),
    c = new Client({
      name: 'test-feishu-ontology',
      version: '1.0.0'
    }),
    [a, b] = InMemoryTransport.createLinkedPair();
  try {
    await s.connect(b);
    await c.connect(a);
    const r = await c.callTool({
      name: def.name,
      arguments: args
    }, undefined, {
      signal,
      timeout: 3000
    });
    if (r.isError) throw Error(r.content[0]?.text ?? 'INVALID_ONTOLOGY_QUERY');
    return JSON.parse(r.content[0].text);
  } finally {
    await Promise.allSettled([c.close(), s.close()]);
  }
}
