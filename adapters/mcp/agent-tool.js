import { def } from './ontology.js';
import { invoke } from '../dsh/runtime-binding.js';
import { catalog } from './gateway-mcp.js';
import { metadataTools } from '../../packages/connectors/openmetadata/openmetadata-client.js';
export const name = 'test-gateway-inspection-tools',
  inject = ['tools'];
export function definitions() {
  return [...catalog, ...metadataTools, def].map(({
    name,
    description,
    inputSchema
  }) => ({
    name,
    description,
    parameters: inputSchema,
    host: 'independent',
    output: {
      schema: {
        type: 'string'
      },
      render: (_args, text) => [{
        type: 'text',
        text
      }]
    },
    execute: async (args, exec) => JSON.stringify(await invoke(name, args, exec))
  }));
}
export function apply(ctx) {
  for (const def of definitions()) ctx.tools.register(def);
}
