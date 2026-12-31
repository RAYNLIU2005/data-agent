const receiptPattern = /^[a-f0-9]{32}$/u;
const maxResults = 32;
export function wantsAnalysisCsv(text) {
  return /(?:导出|下载|发我|给我).{0,24}(?:分析结果|分析数据|聚合结果|聚合数据|汇总结果|汇总表|统计结果|统计表|图表数据|查询结果)/u.test(text) || /(?:分析结果|分析数据|聚合结果|聚合数据|汇总结果|汇总表|统计结果|统计表|图表数据|查询结果).{0,24}(?:导出|下载|CSV|附件)/iu.test(text) || /(?:分析|聚合|统计|汇总)[\s\S]*(?:导出|发我|给我)[^。！？]*(?:CSV|附件)/iu.test(text);
}

// Older Gateway versions return an unknown shape. Inspect the outer query's
// grouping or projection after masking quoted text and comments.
function aggregateQuery(sql) {
  const tokens = sql.matchAll(/--[^\r\n]*|\/\*[\s\S]*?\*\/|(?<tag>\$[a-z_][a-z_0-9]*\$|\$\$)[\s\S]*?\k<tag>|'(?:''|[^'])*'|"(?:""|[^"])*"|[A-Za-z_][\w$]*|[().,]/giu);
  let depth = 0,
    projection = false,
    group = false,
    aggregate = false,
    previous = '';
  let nestedQuery;
  for (const [value] of tokens) {
    const token = value.toUpperCase();
    if (token === 'SELECT') {
      if (depth === 0) projection = true;else if (projection) nestedQuery ??= depth;
    }
    if (depth === 0 && token === 'FROM') projection = false;
    if (depth === 0 && previous === 'GROUP' && token === 'BY') group = true;
    if (projection && nestedQuery === undefined && token === '(' && /^(?:COUNT|SUM|AVG|MIN|MAX)$/u.test(previous)) aggregate = true;
    if (token === '(') depth++;
    if (token === ')') {
      if (depth === nestedQuery) nestedQuery = undefined;
      depth--;
    }
    previous = token;
  }
  return group || aggregate;
}
export function rememberAnalysisResult(results, args, result) {
  if (!results || results.size >= maxResults || result?.ok !== true || result.business_sql_executed !== true || !['success', 'empty', 'partial_success'].includes(result.status) || !receiptPattern.test(result.request_id ?? '') || !['grouped', 'unknown', 'rows'].includes(result.result_shape) || result.result_shape !== 'grouped' && !aggregateQuery(args.sql)) return;
  results.set(result.request_id, result);
}
export function createAnalysisCsvTool({
  contextFor
}) {
  return {
    name: 'export_analysis_csv',
    host: 'independent',
    description: '用户要求导出分析结果时，使用本轮 query_sql 成功返回的聚合查询 request_id 准备 CSV 附件。分析卡片确认发送后，宿主发送准备好的文件。可选 columns 只能选原结果中的列。不会重新查表。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['request_id'],
      properties: {
        request_id: {
          type: 'string',
          pattern: '^[a-f0-9]{32}$'
        },
        title: {
          type: 'string',
          description: '简短文件标题，例如月度订单量'
        },
        columns: {
          type: 'array',
          minItems: 1,
          maxItems: 24,
          uniqueItems: true,
          items: {
            type: 'string'
          }
        }
      }
    },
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
        facts,
        signal
      } = contextFor(exec);
      const unavailable = (code, detail) => JSON.stringify({
        status: 'unavailable',
        code,
        detail
      });
      const requestId = input?.request_id;
      const result = facts.analysisResults?.get(requestId);
      if (!result) return unavailable('ANALYSIS_RESULT_NOT_FOUND', '请使用当前消息中已实际执行的聚合查询回执。');
      if (!Array.isArray(result.truncated_cells) || result.truncated_cells.length > 0) {
        return unavailable('ANALYSIS_CELLS_TRUNCATED', '结果有单元格被截断。请返回必要的列或按明确范围执行聚合后再导出。');
      }
      const columns = input.columns ?? result.columns;
      if (!Array.isArray(columns) || !columns.length || new Set(columns).size !== columns.length || !columns.every(column => result.columns.includes(column))) {
        return unavailable('ANALYSIS_COLUMNS_INVALID', '只可选择该聚合回执中实际返回的列。');
      }
      const pending = facts.pendingAnalysisCsv;
      if (!pending || signal.aborted) return unavailable('ANALYSIS_EXPORT_NOT_ACTIVE', '本轮导出已经结束。');
      // One attachment per receipt, even if the model calls the tool twice.
      if (!pending.has(requestId)) {
        const indexes = columns.map(column => result.columns.indexOf(column));
        const rows = result.rows.map(row => indexes.map(index => row[index]));
        const partial = result.truncated !== false || result.status === 'partial_success';
        const title = typeof input.title === 'string' ? input.title.trim().replace(/[^\p{L}\p{N}_ -]/gu, '').slice(0, 48) : '';
        const filename = `${title || `analysis-${requestId.slice(0, 8)}`}${partial ? '-部分结果' : ''}.csv`;
        pending.set(requestId, {
          requestId,
          columns: [...columns],
          rows,
          filename,
          partial
        });
      }
      const prepared = pending.get(requestId);
      return JSON.stringify({
        status: 'queued',
        request_id: prepared.requestId,
        filename: prepared.filename,
        rows: prepared.rows.length,
        partial_result: prepared.partial,
        detail: 'CSV 已准备。分析卡片确认发送后会单独发送文件。'
      });
    }
  };
}
export async function deliverAnalysisCsv({
  report,
  request,
  exportCsv,
  signal,
  onResult
}) {
  const pending = request?.pendingAnalysisCsv;
  if (!pending?.size) return;
  const jobs = [...pending.values()];
  pending.clear();
  if (report?.status !== 'confirmed' || signal.aborted) {
    for (const job of jobs) onResult(job, 'skipped');
    return;
  }
  for (const queryResult of jobs) {
    try {
      const sent = await exportCsv(request.csvEvent, request, {
        queryResult
      }, signal);
      onResult(queryResult, sent?.status ?? 'aborted');
    } catch {
      onResult(queryResult, 'failed');
    }
  }
}
