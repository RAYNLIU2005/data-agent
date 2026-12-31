import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { server } from './ontology.js';
await server().connect(new StdioServerTransport());
