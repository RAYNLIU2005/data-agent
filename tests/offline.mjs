// Link the plugin graph offline. Never simulate a successful MCP call or platform delivery.
import { registerHooks } from 'node:module';
const names={
  '@modelcontextprotocol/sdk/client/index.js':['Client'],
  '@modelcontextprotocol/sdk/server/index.js':['Server'],
  '@modelcontextprotocol/sdk/inMemory.js':['InMemoryTransport'],
  '@modelcontextprotocol/sdk/client/streamableHttp.js':['StreamableHTTPClientTransport'],
  '@modelcontextprotocol/sdk/types.js':['CallToolRequestSchema','ListToolsRequestSchema'],
  '@deepseek-ai/satori-element':['h'],
  'mdast-util-from-markdown':['fromMarkdown'],
  'mdast-util-gfm':['gfmFromMarkdown'],
  'micromark-extension-gfm':['gfm']
};
registerHooks({resolve(name,context,next) {
  if(!Object.hasOwn(names,name)) return next(name,context);
  const source=names[name].map(id=>'export function '+id+'(){'+(id.startsWith('gfm')?'return {}':'throw Error("offline stub: '+id+'")')+'}').join('\n');
  return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(source)};
}});
