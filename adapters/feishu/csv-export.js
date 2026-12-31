import { createHash } from 'node:crypto';
import { appendFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appId } from '../dsh/profile.js';
import { boundReplyChat, enclosingChat, isGroupChat } from './topics.js';
const boundBot = `lark:${appId}`;
const maxExportColumns = 24;
const maxGatewayPageRows = 100;
const maxAttachmentBytes = 25 * 1024 * 1024;
const usage = '用法：/csv schema.table 默认导出当前可访问的全部行和列。也可以用 /csv schema.table 列1,列2 500 指定列和行数。发送 /csv-test 可测试合成附件。';
const name = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/u;
const messageId = /^om_[A-Za-z0-9_-]{1,128}$/u;
const rowCount = /^[1-9][0-9]*$/u;
const gatewayId = /^[a-f0-9]{32}$/iu;
const csvIntent = /(?:导出|下载|发送|发我|给我|生成)[^。！？!?]*\bcsv\b|\bcsv\b[^。！？!?]*(?:导出|下载|发送|发我|给我|生成)/iu;
const attachmentIntent = /(?:导出|下载|发送|发我|给我|生成)[^。！？!?]*(?:附件|文件)|(?:附件|文件)[^。！？!?]*(?:导出|下载|发我)/u;
const naturalExport = /^(?:请|帮我|请帮我)?\s*导出\s*([a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*)\s*(?:的\s*)?(?:其中\s*)?(\d+)\s*(?:条|行)[，,]\s*(?:列名|列)\s*[:：]\s*([a-z_][a-z0-9_]*(?:\s*[,，]\s*[a-z_][a-z0-9_]*)*)[，,]\s*(?:发我|给我|生成|发送)(?:一个|一份)?\s*csv(?:\s*(?:文件|附件))?[。！]?$/iu;
const fullExport = /^(?:请|帮我|请帮我)?\s*(?:全量\s*)?导出\s*([a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*)(?:\s*(?:的)?(?:全部|所有)(?:行|记录|数据)?)?[。！!]?$/iu;
const defaultExport = [/^(?:请|帮我|请帮我)?\s*导出\s*([a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*)\s*(?:的\s*)?(?:其中\s*)?(\d+)\s*(?:条|行)\s*(?:记录|数据)?[。！!]?$/iu, /^(?:请|帮我|请帮我)?\s*(?:把|将)\s*([a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*)\s*(?:的\s*)?(?:其中\s*)?(\d+)\s*(?:条|行)\s*(?:记录|数据)?\s*导出(?:为|成)\s*csv(?:\s*(?:文件|附件))?[。！!]?$/iu, /^(?:请|帮我|请帮我)?\s*导出\s*([a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*)\s*(?:的\s*)?(?:其中\s*)?(\d+)\s*(?:条|行)[，,]\s*(?:(?:全部列|所有列|全部字段|所有字段)[，,]\s*)?(?:发我|给我|生成|发送)(?:一个|一份)?\s*csv(?:\s*(?:文件|附件))?[。！]?$/iu, /^(?:请|帮我|请帮我)?\s*(?:把|将)\s*([a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*)\s*(?:的\s*)?(?:其中\s*)?(\d+)\s*(?:条|行)\s*导出\s*(?:并|，|,)?\s*(?:发我|给我|生成|发送)(?:一个|一份)?\s*csv(?:\s*(?:文件|附件))?[。！]?$/iu];
const databaseColumn = value => typeof value === 'string' && value.length > 0 && !value.includes('\0') && Buffer.byteLength(value) <= 63;
export function parseCsvCommand(text) {
  if (text === '/csv-test') return {
    sample: true
  };
  if (!/^\/csv(?:\s|$)/u.test(text)) return null;
  const [, object, ...parts] = text.split(/\s+/u);
  const [schema, table, ...extraName] = object?.split('.') ?? [];
  const omitted = parts.length === 0 || /^\d+$/u.test(parts[0]);
  const [count, sortList, ...extra] = omitted ? parts : parts.slice(1);
  const limit = count === undefined ? undefined : Number(count);
  const columns = omitted ? undefined : parts[0]?.split(',');
  const order_by = sortList?.split(',') ?? [];
  if (extra.length || extraName.length || !schema || !table || !name.test(schema) || !name.test(table) || !omitted && (!columns?.length || columns.length > maxExportColumns || !columns.every(column => name.test(column)) || new Set(columns).size !== columns.length) || count !== undefined && (!rowCount.test(count) || !Number.isSafeInteger(limit)) || order_by.length > 8 || !order_by.every(column => name.test(column)) || new Set(order_by).size !== order_by.length) return {
    help: true
  };
  return {
    args: {
      schema,
      table,
      ...(columns ? {
        columns
      } : {}),
      ...(limit === undefined ? {} : {
        limit
      }),
      order_by
    }
  };
}
export function parseCsvRequest(text) {
  const command = parseCsvCommand(text);
  if (command) return command;
  const full = fullExport.exec(text);
  if (full) return parseCsvCommand(`/csv ${full[1]}`);
  const match = naturalExport.exec(text);
  if (match) {
    const [, object, count, columns] = match;
    return parseCsvCommand(`/csv ${object} ${columns.split(/[,，]/u).map(column => column.trim()).join(',')} ${count}`);
  }
  for (const pattern of defaultExport) {
    const omitted = pattern.exec(text);
    if (omitted) return parseCsvCommand(`/csv ${omitted[1]} ${omitted[2]}`);
  }
  const startsExport = /^(?:请|帮我|请帮我)?\s*导出/u.test(text);
  return startsExport || csvIntent.test(text) || attachmentIntent.test(text) ? {
    help: true,
    natural: true
  } : null;
}
function csvCell(value) {
  if (value === null) return '';
  if (typeof value !== 'string' || value.includes('\0')) throw Error('INVALID_CSV_CELL');
  // Neutralize formula-like strings, while preserving plain signed decimal numbers.
  const formula = /^[\s\u0000-\u001f\u007f\ufeff]*[=+\-@＝＋－＠]/u.test(value) || /^[\t\r\n]/u.test(value);
  const decimal = /^[+-](?:\d+(?:\.\d+)?|\.\d+)$/u.test(value);
  const safe = formula && !decimal ? "'" + value : value;
  return '"' + safe.replaceAll('"', '""') + '"';
}
function encodeCsv(columns, rows, validColumn) {
  if (!Array.isArray(columns) || !columns.length || columns.some(column => !validColumn(column)) || !Array.isArray(rows) || rows.length > 100 || rows.some(row => !Array.isArray(row) || row.length !== columns.length)) {
    throw Error('INVALID_CSV_RESULT');
  }
  const lines = [columns, ...rows].map(row => row.map(csvCell).join(','));
  const file = Buffer.from('\ufeff' + lines.join('\r\n') + '\r\n', 'utf8');
  if (file.length > 256 * 1024) throw Error('CSV_PAYLOAD_TOO_LARGE');
  return file;
}
export function formatCsv(columns, rows) {
  return encodeCsv(columns, rows, databaseColumn);
}
function formatAnalysisCsv(columns, rows) {
  const stringify = value => value === null || typeof value === 'string' ? value : String(value);
  return encodeCsv(columns, rows.map(row => row.map(stringify)), column => typeof column === 'string' && column.trim() && column.length <= 128 && !column.includes('\0'));
}
function csvReplyChat(event, facts) {
  const {
    addressed,
    chat,
    referrer,
    sender
  } = event.message ?? {};
  const group = facts.scope === 'group' && addressed === true && isGroupChat(chat?.ref);
  const direct = facts.scope === 'dm' && chat?.ref?.type === 'direct';
  if (!(group || direct) || event.bot?.id !== boundBot || chat?.bot !== boundBot || enclosingChat(chat.ref)?.id !== facts.chat
    || sender?.id !== facts.sender || referrer?.chatId !== facts.chat || referrer?.messageId !== facts.id || !messageId.test(facts.id)) return;
  return boundReplyChat(event.message, event.destination ?? chat);
}
const quoteIdentifier = value => '"' + value.replaceAll('"', '""') + '"';
async function stagePagedCsv({
  directory,
  args,
  facts,
  lookup,
  signal,
  recordReceipt
}) {
  const {
    columns,
    limit,
    order_by,
    schema,
    table
  } = args;
  const aliases = columns.map((_, index) => `csv_col_${index}`);
  const select = columns.map((column, index) => `CAST(r.${quoteIdentifier(column)} AS pg_catalog.text) AS ${aliases[index]}`).join(', ');
  // The full projected row breaks sort ties. Identical projected rows are interchangeable in the CSV.
  const order = [...order_by.map(column => `r.${quoteIdentifier(column)} ASC`), ...aliases.map(alias => `${alias} ASC`)].join(', ');
  const query = `SELECT ${select} FROM ${quoteIdentifier(schema)}.${quoteIdentifier(table)} AS r ORDER BY ${order}`;
  const header = Buffer.from('\ufeff' + columns.map(csvCell).join(',') + '\r\n');
  const paths = [];
  let count = 0;
  let lastRow;
  let fileBytes = 0;
  let path;
  do {
    signal.throwIfAborted();
    const overlap = count ? 1 : 0;
    const take = Math.min(maxGatewayPageRows - 2, limit === undefined ? Infinity : limit - count);
    const pageSize = take + overlap + 1;
    const offset = count - overlap;
    const page = await lookup(facts, signal, 'query_sql', {
      sql: `${query} LIMIT $1 OFFSET $2`,
      parameters: [pageSize, offset]
    });
    const receipt = recordReceipt(page);
    if (page?.ok !== true || !receipt) throw Error('EXPORT_QUERY_FAILED');
    if (JSON.stringify(page.columns) !== JSON.stringify(aliases) || !Array.isArray(page.rows) || page.rows.length > pageSize || typeof page.truncated !== 'boolean' || !Array.isArray(page.truncated_cells) || page.truncated_cells.some(cell => !Array.isArray(cell) || !Number.isInteger(cell[0]) || cell[0] < overlap + take)) {
      throw Error('EXPORT_RESULT_INCOMPLETE');
    }
    if (overlap && JSON.stringify(page.rows[0]) !== JSON.stringify(lastRow)) throw Error('EXPORT_PAGE_BOUNDARY_CHANGED');
    const rows = page.rows.slice(overlap, overlap + take);
    const more = page.truncated || page.rows.length > overlap + take;
    if (!rows.length && more) throw Error('EXPORT_RESULT_INCOMPLETE');
    let batch = [];
    for (const row of rows) {
      if (!Array.isArray(row) || row.length !== columns.length) throw Error('EXPORT_RESULT_INCOMPLETE');
      const line = Buffer.from(row.map(csvCell).join(',') + '\r\n');
      if (line.length + header.length > maxAttachmentBytes) throw Error('CSV_PAYLOAD_TOO_LARGE');
      if (!path || fileBytes + line.length > maxAttachmentBytes) {
        if (batch.length) await appendFile(path, Buffer.concat(batch));
        batch = [];
        path = join(directory, `${paths.length + 1}.csv`);
        await writeFile(path, header, {
          mode: 0o600,
          flag: 'wx'
        });
        paths.push(path);
        fileBytes = header.length;
      }
      batch.push(line);
      fileBytes += line.length;
    }
    if (batch.length) await appendFile(path, Buffer.concat(batch));
    count += rows.length;
    lastRow = rows.at(-1);
    if (!more || count === limit) break;
    if (!Number.isSafeInteger(count)) throw Error('EXPORT_RESULT_INCOMPLETE');
  } while (true);
  if (!paths.length) {
    const empty = join(directory, '1.csv');
    await writeFile(empty, header, {
      mode: 0o600,
      flag: 'wx'
    });
    paths.push(empty);
  }
  return {
    paths,
    rows: count
  };
}
export function createCsvExport({
  lookup,
  mark,
  signal: lifetime
}) {
  return async function exportCsv(event, facts, command, turnSignal) {
    if (event.bot?.id !== boundBot) return;
    const reply = (text, status = 'failed') => turnSignal ? {
      status,
      detail: text
    } : event.reply(text, {
      operationId: `csv-export:${facts.id}`
    });
    const {
      queryResult
    } = command;
    const remaining = facts.expires - Date.now();
    // Analysis results are already authorized under the live turn's lease.
    if (!csvReplyChat(event, facts) || lifetime.aborted || turnSignal?.aborted || (queryResult ? !turnSignal : !Number.isFinite(remaining) || remaining <= 0)) return;
    if (command.help) {
      if (command.natural) return reply('请指定表。省略行数或列名时，默认导出当前可访问的全部行或列。' + usage);
      return reply(usage);
    }
    if (typeof event.bot.api?.uploadFile !== 'function' || typeof event.bot.sendPayload !== 'function') {
      mark('csv-export', {
        status: 'transport_unavailable',
        scope: facts.scope
      });
      return reply('当前飞书连接不提供附件发送能力。');
    }

    // Freshness is checked at admission. The verified request owns this job until completion or cancellation.
    const signal = AbortSignal.any([lifetime, turnSignal ?? lifetime, AbortSignal.timeout(20 * 60_000)]);
    let stage = 'query';
    let receipt;
    let directory;
    const attachments = [];
    const recordReceipt = result => {
      const id = gatewayId.test(result?.request_id ?? '') ? result.request_id : undefined;
      if (id) receipt = id;
      return id;
    };
    try {
      let content, filename, paths, rows;
      signal.throwIfAborted();
      if (queryResult) {
        stage = 'format';
        receipt = queryResult.requestId;
        filename = queryResult.filename;
        rows = queryResult.rows.length;
        content = formatAnalysisCsv(queryResult.columns, queryResult.rows);
      } else if (command.sample) {
        filename = 'csv-export-test.csv';
        rows = 2;
        content = formatCsv(['sample_id', 'example_text'], [['1', 'CSV 附件测试，含逗号'], ['2', '双引号 "测试"']]);
      } else {
        const args = command.args;
        if (!args?.columns?.length) return reply('未能核实要导出的列，请重发导出请求。');
        filename = `${args.schema}.${args.table}.csv`;
        if (args.limit === undefined || args.limit > maxGatewayPageRows) {
          directory = await mkdtemp(join(tmpdir(), 'dsh-csv-export-'));
          ({
            paths,
            rows
          } = await stagePagedCsv({
            directory,
            args,
            facts,
            lookup,
            signal,
            recordReceipt
          }));
        } else {
          const result = await lookup(facts, signal, 'read_rows', args);
          const queryReceipt = recordReceipt(result);
          if (result?.ok !== true || !queryReceipt) throw Error('EXPORT_QUERY_FAILED');
          if (result.schema !== args.schema || result.table !== args.table || JSON.stringify(result.columns) !== JSON.stringify(args.columns) || !Array.isArray(result.rows) || result.rows.length > args.limit || !Array.isArray(result.truncated_cells) || result.truncated_cells.length || result.next_offset !== null && result.rows.length < args.limit) {
            throw Error('EXPORT_RESULT_INCOMPLETE');
          }
          stage = 'format';
          rows = result.rows.length;
          content = formatCsv(result.columns, result.rows);
        }
      }
      const files = paths?.length ?? 1;
      for (let index = 0; index < files; index++) {
        const target = csvReplyChat(event, facts);
        if (!target) throw Error('EXPORT_TARGET_CHANGED');
        signal.throwIfAborted();
        const partName = files === 1 ? filename : `${filename.slice(0, -4)}.part-${index + 1}-of-${files}.csv`;
        const bytes = paths ? await readFile(paths[index], {
          signal
        }) : content;
        stage = 'upload';
        const fileKey = await event.bot.api.uploadFile(bytes, partName, 'stream', signal);
        if (typeof fileKey !== 'string' || !fileKey.trim()) throw Error('EXPORT_FILE_KEY_MISSING');
        signal.throwIfAborted();
        stage = 'reply';
        const idempotencyKey = createHash('sha256').update(`${boundBot}|${facts.id}|${queryResult ? `analysis-csv-v1:${receipt}` : 'csv-v1'}${index ? `:${index}` : ''}`).digest('hex');
        const part = await event.bot.sendPayload({
          msg_type: 'file',
          content: {
            file_key: fileKey
          }
        }, {
          chat: target.ref,
          referrer: event.message.referrer
        }, {
          index: 0,
          previous: [],
          quote: facts.id,
          options: {
            idempotencyKey,
            signal
          }
        });
        if (!messageId.test(part?.id ?? '')) throw Error('EXPORT_REPLY_UNCONFIRMED');
        attachments.push(part.id);
      }
      mark('csv-export', {
        status: 'confirmed',
        scope: facts.scope,
        sample: !!command.sample,
        rows,
        files,
        request_id: receipt,
        attachment_id: attachments[0]
      });
      return {
        status: 'confirmed',
        filename,
        rows,
        ...(files > 1 ? {
          files
        } : {}),
        ...(queryResult ? {
          partial_result: queryResult.partial
        } : {}),
        request_id: receipt,
        attachment_id: attachments[0]
      };
    } catch (error) {
      const status = attachments.length ? 'partial' : 'failed';
      mark('csv-export', {
        status,
        scope: facts.scope,
        stage,
        files_sent: attachments.length,
        sample: !!command.sample,
        request_id: receipt
      });
      if (lifetime.aborted || turnSignal?.aborted) return;
      const detail = signal.aborted ? '导出超时。' : stage === 'reply' ? '飞书附件回执未确认，请先检查消息下是否已有附件。' : stage === 'upload' ? '飞书附件上传未确认。' : error?.message === 'EXPORT_PAGE_BOUNDARY_CHANGED' ? '分页期间记录发生变化，未发送不完整的 CSV。请重试。' : error?.message === 'EXPORT_RESULT_INCOMPLETE' ? '网关返回的结果不完整，未发送 CSV。请缩小范围或减少列。' : 'CSV 导出未完成。请核对网关权限、列名和请求范围。';
      const progress = attachments.length ? `已确认发送 ${attachments.length} 份分卷，完整导出未交付。` : '';
      return reply(progress + detail + (receipt ? ` 网关请求 ID：${receipt}` : ''), status);
    } finally {
      if (directory) {
        await rm(directory, {
          recursive: true,
          force: true
        }).catch(() => {
          mark('csv-export-cleanup', {
            status: 'failed',
            scope: facts.scope,
            request_id: receipt
          });
        });
      }
    }
  };
}
const identifier = {
  type: 'string',
  pattern: '^[A-Za-z_][A-Za-z0-9_]{0,62}$'
};
const exportParameters = {
  type: 'object',
  additionalProperties: false,
  required: ['schema', 'table'],
  properties: {
    schema: identifier,
    table: identifier,
    columns: {
      type: 'array',
      minItems: 1,
      maxItems: maxExportColumns,
      uniqueItems: true,
      items: identifier
    },
    limit: {
      type: 'integer',
      minimum: 1,
      maximum: Number.MAX_SAFE_INTEGER
    },
    order_by: {
      type: 'array',
      maxItems: 8,
      uniqueItems: true,
      items: identifier
    }
  }
};
function validateToolArgs(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !Object.hasOwn(exportParameters.properties, key))) return;
  const {
    schema,
    table,
    columns,
    limit,
    order_by = []
  } = input;
  const validName = value => typeof value === 'string' && name.test(value);
  if (!validName(schema) || !validName(table) || !Array.isArray(order_by) || columns !== undefined && (!Array.isArray(columns) || !columns.length || !columns.every(validName)) || order_by.length > 8 || !order_by.every(validName) || new Set(order_by).size !== order_by.length || limit !== undefined && (!Number.isSafeInteger(limit) || limit <= 0)) return;
  const parsed = parseCsvCommand(['/csv', `${schema}.${table}`, columns?.join(','), limit].filter(value => value !== undefined).join(' ')).args;
  return parsed ? {
    ...parsed,
    order_by
  } : undefined;
}
const denied = {
  status: 'blocked',
  detail: '当前消息没有可用的已验证飞书会话，无法发送附件。'
};
export function createCsvAgent({
  exportCsv,
  lookup,
  mark,
  signal: lifetime,
  contextFor
}) {
  const used = new WeakSet();
  const prompt = '按 csv-export Skill 判断导出对象。表明细用 export_csv。分析结果用 export_analysis_csv，引用本轮 query_sql 聚合结果的 request_id。附件直接回复当前会话。';
  async function prepare(event, facts, args, signal = lifetime) {
    const remaining = facts.expires - Date.now();
    if (!csvReplyChat(event, facts) || signal.aborted || lifetime.aborted || !Number.isFinite(remaining) || remaining <= 0) return denied;
    if (args.columns) return {
      args
    };
    const {
      schema,
      table,
      order_by
    } = args;
    const stop = AbortSignal.any([signal, lifetime, AbortSignal.timeout(Math.min(40_000, remaining))]);
    const columns = new Set();
    let previousPosition = 0;
    let receipt;
    let reason = '没有核实完整的列清单。请核对该表在当前会话的网关权限。';
    try {
      let offset = 0;
      for (;;) {
        stop.throwIfAborted();
        const limit = maxExportColumns + 1 - columns.size;
        const page = await lookup(facts, stop, 'describe_table', {
          schema,
          table,
          limit,
          offset,
          sample_rows: 0
        });
        receipt = gatewayId.test(page?.request_id ?? '') ? page.request_id : undefined;
        if (!receipt || page.ok !== true || page.schema !== schema || page.table !== table || !Array.isArray(page.items) || page.items.length > limit) break;
        let malformed = false;
        for (const column of page.items) {
          if (!databaseColumn(column?.name) || columns.has(column.name) || !Number.isInteger(column.ordinal_position) || column.ordinal_position <= previousPosition) {
            malformed = true;
            break;
          }
          columns.add(column.name);
          previousPosition = column.ordinal_position;
        }
        if (malformed) break;
        if (columns.size > maxExportColumns || columns.size === maxExportColumns && page.next_offset !== null) {
          reason = `当前导出一次最多支持 ${maxExportColumns} 列。该表无法在一次导出中核验完整列范围，请显式指定要导出的列。`;
          break;
        }
        if (page.next_offset === null) {
          if (!columns.size) break;
          if (order_by.some(column => !columns.has(column))) {
            reason = '排序列不在已核验的列清单中，请检查列名和权限。';
            break;
          }
          return {
            args: {
              ...args,
              columns: [...columns]
            }
          };
        }
        if (!page.items.length || page.next_offset !== offset + page.items.length) break;
        offset = page.next_offset;
      }
    } catch {
      if (signal.aborted || lifetime.aborted) return {
        status: 'aborted'
      };
    }
    mark('csv-export', {
      status: 'column_discovery_failed',
      scope: facts.scope,
      request_id: receipt
    });
    return {
      status: 'failed',
      detail: reason + (receipt ? ` 网关请求 ID：${receipt}` : '')
    };
  }
  const tool = {
    name: 'export_csv',
    host: 'independent',
    parameters: exportParameters,
    description: '判断用户想导出 CSV 或下载数据时调用。按当前飞书身份从生产 Gateway 导出并直接在原消息下发送附件。未指定列时省略 columns，默认使用全部可访问列；未指定行数时省略 limit，默认导出全部记录。指定行数时按该上限导出。支持单表和升序排序。相关工作流见 csv-export Skill。',
    output: {
      schema: {
        type: 'string'
      },
      render: (_args, text) => [{
        type: 'text',
        text
      }]
    },
    async execute(input, exec) {
      const {
        facts: originalFacts,
        signal,
        deadline
      } = contextFor(exec);
      // The relay was already admitted. Scoped export work ends with the verified turn.
      const facts = {...originalFacts, expires:deadline};
      const event = facts.csvEvent;
      if (!event || !csvReplyChat(event, facts) || signal.aborted || lifetime.aborted || !Number.isFinite(facts.expires) || facts.expires <= Date.now()) {
        mark('csv-export', {
          status: 'entry_rejected',
          scope: facts.scope,
          trace_id: facts.requestId
        });
        return JSON.stringify(denied);
      }
      const args = validateToolArgs(input);
      if (!args) return JSON.stringify({
        status: 'invalid_request',
        detail: usage
      });
      const stated = parseCsvRequest(facts.rawQuestion)?.args;
      if (stated && JSON.stringify(stated) !== JSON.stringify(args)) {
        return JSON.stringify({
          status: 'invalid_request',
          detail: '请使用用户指定的表、列、行数和排序。'
        });
      }
      if (used.has(event)) return JSON.stringify({
        status: 'already_requested',
        detail: '本条消息已发起导出，请等待回执。'
      });
      used.add(event);
      const prepared = await prepare(event, facts, args, signal);
      if (!prepared.args) return JSON.stringify(prepared);
      const result = await exportCsv(event, facts, {
        args: prepared.args
      }, signal);
      return JSON.stringify(result ?? {
        status: 'aborted'
      });
    }
  };
  async function dispatch(event, facts, command) {
    if (!command.args) return exportCsv(event, facts, command);
    const prepared = await prepare(event, facts, command.args);
    if (!prepared.args) {
      if (prepared.detail) await event.reply(prepared.detail, {
        operationId: `csv-columns:${facts.id}`
      });
      return;
    }
    return exportCsv(event, facts, {
      args: prepared.args
    });
  }
  return {
    tool,
    dispatch,
    prompt
  };
}
