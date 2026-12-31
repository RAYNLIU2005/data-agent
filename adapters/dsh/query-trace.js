import { appendFileSync, constants, lstatSync, renameSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
const idPattern = /^[a-f0-9]{32}$/;
const wordPattern = /^[A-Za-z0-9_-]{1,70}$/;
const resourcePattern = /^[A-Za-z_][A-Za-z0-9_]{0,62}\.[A-Za-z_][A-Za-z0-9_]{0,62}$/;
const maxSize = 2 * 1024 * 1024;
export function traceId(bot, event) {
  return createHash('sha256').update(JSON.stringify([bot, event.scope, event.chat, event.sender, event.id])).digest('hex').slice(0, 32);
}
export function queryTrace(state, mark) {
  const path = join(state, 'query-trace.jsonl');
  let warned = false;
  return (requestId, event) => {
    if (!idPattern.test(requestId ?? '') || !wordPattern.test(event.stage ?? '')) return;
    const started = Number.isFinite(event.started) ? event.started : Date.now();
    const end = Date.now();
    const record = {
      trace_id: requestId,
      stage: event.stage,
      started_at: new Date(started).toISOString(),
      ended_at: new Date(end).toISOString(),
      duration_ms: Math.max(0, end - started)
    };
    for (const key of ['task_id', 'tool_name', 'status', 'code']) {
      const value = event[key];
      if (typeof value === 'string' && wordPattern.test(value)) record[key] = value;
    }
    if (idPattern.test(event.request_id ?? '')) record.request_id = event.request_id;
    if (resourcePattern.test(event.resource ?? '')) record.resource = event.resource;
    if (Number.isInteger(event.turn) && event.turn >= 0) record.turn = event.turn;
    if (Number.isInteger(event.http_status) && event.http_status >= 100 && event.http_status <= 599) record.http_status = event.http_status;
    if (Number.isInteger(event.retry) && event.retry >= 0) record.retry = event.retry;
    try {
      let stat;
      try {
        stat = lstatSync(path);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      if (stat && !stat.isFile()) throw Error('INVALID_TRACE_FILE');
      if (stat?.size >= maxSize) renameSync(path, path + '.1');
      appendFileSync(path, JSON.stringify(record) + '\n', {
        mode: 0o600,
        flag: constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | constants.O_NOFOLLOW
      });
    } catch {
      if (!warned) {
        warned = true;
        mark('query-trace-health', {
          status: 'write-failed'
        });
      }
    }
  };
}
