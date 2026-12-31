// Physical mappings verified against warehouse column comments. A SELECT literal
// cannot establish currency. Extend this registry only with verified mappings.
const domesticSalesMeasures = {
  cny: {
    unit: 'CNY',
    semantic_type: 'money',
    period_field: 'business_date'
  },
  usd: {
    unit: 'USD',
    semantic_type: 'money',
    period_field: 'business_date'
  },
  quantity: {
    unit: '件',
    semantic_type: 'quantity',
    period_field: 'business_date'
  }
};
const measures = {
  'ads.ads_ecom_3w_sales_reports_day': domesticSalesMeasures,
  // Confirmed by the current authorized describe_table receipt in the week replay.
  'dws.dws_ecom_3w_sales_day': domesticSalesMeasures,
  'dws.dws_mkt_ad_performance_metrics_day': {
    cost_raw: {
      currency_column: 'currency_raw',
      semantic_type: 'money'
    }
  }
};

// Recognize a bounded subset of already executed SQL. Unknown lineage fails
// closed. In particular, do not infer lineage through joins, CTEs or subqueries.
function splitProjection(text) {
  const fields = [];
  let start = 0,
    depth = 0;
  for (const match of text.matchAll(/'(?:''|[^'])*'|[(),]/g)) {
    if (match[0] === '(') depth++;
    if (match[0] === ')') depth--;
    if (match[0] === ',' && depth === 0) {
      fields.push(text.slice(start, match.index).trim());
      start = match.index + 1;
    }
  }
  fields.push(text.slice(start).trim());
  return fields;
}
const identifier = '[a-z_][a-z0-9_]*';
const sum = `SUM\\s*\\(\\s*(${identifier})\\s*\\)`;
const conditional = `SUM\\s*\\(\\s*CASE WHEN (${identifier}) >= \\$(\\d+) AND \\1 <= \\$(\\d+) THEN (${identifier}) ELSE 0 END\\s*\\)`;
const conditionalSum = new RegExp(`^${conditional}$`, 'i');
function expressionOf(expression, parameters) {
  const simple = new RegExp(`^(?:${sum}|ROUND\\s*\\(\\s*${sum}\\s*,\\s*[0-6]\\s*\\))$`, 'i').exec(expression);
  if (simple) return {
    column: (simple[1] ?? simple[2]).toLowerCase(),
    aggregation: 'sum'
  };
  const parts = expression.split(/\s+-\s+/);
  if (parts.length > 2) return;
  const operands = parts.map(part => conditionalSum.exec(part));
  if (operands.some(match => !match)) return;
  const [, periodField,,, column] = operands[0];
  const windows = operands.map(([, field, start, end, measure]) => {
    const bounds = [parameters[Number(start) - 1], parameters[Number(end) - 1]];
    if (field.toLowerCase() !== periodField.toLowerCase() || measure.toLowerCase() !== column.toLowerCase() || !bounds.every(v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) || bounds[0] > bounds[1]) return null;
    return bounds;
  });
  if (windows.some(window => !window)) return;
  if (windows.length === 2 && windows[0][0] <= windows[1][1] && windows[1][0] <= windows[0][1]) return;
  return {
    column: column.toLowerCase(),
    period_field: periodField.toLowerCase(),
    aggregation: windows.length === 2 ? 'difference' : 'conditional_sum',
    windows
  };
}
export function verifiedMeasures(args, result) {
  let sql = args?.sql;
  if (typeof sql !== 'string' || /--|\/\*|[";]|\b(?:select[\s\S]+select|join|union|intersect|except|having|offset|fetch|rollup|cube|grouping|lateral)\b/i.test(sql)) return new Map();
  const cap = /\s+LIMIT\s+(\d+)\s*$/i.exec(sql);
  if (cap) {
    // A bound that did not fill cannot have dropped any of the grouped rows.
    if (result.rows.length >= Number(cap[1])) return new Map();
    sql = sql.slice(0, cap.index);
  }
  if (/\bLIMIT\b|^\s*SELECT\s+DISTINCT\b/i.test(sql)) return new Map();
  const shape = sql.replace(/'(?:''|[^'])*'/g, literal => ' '.repeat(literal.length));
  const query = /^\s*SELECT\s+([\s\S]+?)\s+FROM\s+([a-z_][\w]*\.[a-z_][\w]*)\s+(?:WHERE\s+[\s\S]+?\s+)?GROUP\s+BY\s+([a-z_][\w]*(?:\s*,\s*[a-z_][\w]*)*)(?:\s+ORDER\s+BY\s+[\s\S]+)?\s*$/id.exec(shape);
  if (!query) return new Map();
  const resource = query[2].toLowerCase(),
    registry = measures[resource];
  if (!registry) return new Map();
  const group = query[3].toLowerCase().split(/\s*,\s*/);
  const projection = splitProjection(sql.slice(...query.indices[1]));
  const groupColumns = projection.flatMap(field => {
    const match = /^([a-z_][\w]*)(?:\s+AS\s+([a-z_][\w]*))?$/i.exec(field);
    if (!match || !group.includes(match[1].toLowerCase())) return [];
    return [(match[2] ?? match[1]).toLowerCase()];
  });
  const verified = new Map();
  for (const field of projection) {
    const alias = /^(.*?)\s+AS\s+([a-z_][a-z0-9_]*)$/i.exec(field.replace(/\s+/g, ' '));
    if (!alias || !result.columns.includes(alias[2].toLowerCase())) continue;
    const lineage = expressionOf(alias[1], args.parameters ?? []);
    const definition = lineage && registry[lineage.column];
    if (!definition || lineage.period_field && lineage.period_field !== definition.period_field) continue;
    let unit = definition.unit;
    if (definition.currency_column) {
      const physical = definition.currency_column;
      if (!group.includes(physical)) continue;
      const projected = projection.find(item => new RegExp(`^${physical}(?:\\s+AS\\s+${identifier})?$`, 'i').test(item));
      const currencyAlias = projected?.split(/\s+/).at(-1).toLowerCase();
      const index = result.columns.indexOf(currencyAlias);
      unit = result.rows[0]?.[index];
      if (!/^[A-Z]{3}$/.test(unit ?? '') || !result.rows.every(row => row[index] === unit)) continue;
    }
    verified.set(alias[2].toLowerCase(), {
      ...lineage,
      unit,
      resource,
      group_columns: groupColumns,
      semantic_type: definition.semantic_type
    });
  }
  return verified;
}
