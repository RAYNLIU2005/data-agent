import { readFileSync, writeFileSync } from 'node:fs';
import { schemas, VERSION } from './contracts.js';
for (const [type, schema] of Object.entries(schemas)) {
  const dest = new URL(type + '.schema.json', import.meta.url);
  const data = JSON.stringify({
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: type + ' ' + VERSION,
    ...schema
  }, null, 2) + '\n';
  if (process.argv.includes('--check')) {
    if (readFileSync(dest, 'utf8') !== data) throw Error('MODEL_SCHEMA_DRIFT:' + type);
  } else writeFileSync(dest, data);
}
