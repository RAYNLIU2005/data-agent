import { checkBindings } from '../../query/sql-tokens.js';
import { WarehouseError } from './warehouse-outcome.js';
export const querySqlDef = {
  name: 'query_sql',
  description: '由模型组织一条参数化的 PostgreSQL 只读 SELECT，通过本轮飞书身份提交 Gateway。当前源码支持非递归 CTE、JOIN、子查询、分组、条件聚合、去重；不支持窗口函数、UNION、EXPLAIN、date_trunc 及复合行表达式。远端能力以 sql_profile 和实际回执为准。复合去重使用 DISTINCT 子查询。业务表使用 schema.table，过滤值使用 $1、$2 等参数；参数从 $1 连续编号，可重复引用，按编号逐一传值。先核对授权、字段和口径。统计总量应在数据库聚合，响应的 row_count 仅是返回结果行数。',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['sql'],
    properties: {
      sql: {
        type: 'string',
        minLength: 1,
        maxLength: 16384
      },
      parameters: {
        type: 'array',
        maxItems: 32,
        default: [],
        items: {
          anyOf: [{
            type: 'string',
            maxLength: 8192
          }, {
            type: 'number'
          }, {
            type: 'boolean'
          }, {
            type: 'null'
          }]
        }
      }
    }
  }
};
function validParameter(value) {
  if (value === null || typeof value === 'boolean') return true;
  if (typeof value === 'string') return value.length <= 8192 && !value.includes('\0');
  return typeof value === 'number' && Number.isFinite(value) && (!Number.isInteger(value) || Number.isSafeInteger(value));
}
export function querySqlArgs(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !['sql', 'parameters'].includes(key))) {
    throw Error('INVALID_ARGUMENTS');
  }
  const {
    sql,
    parameters = []
  } = input;
  if (typeof sql !== 'string' || !sql.trim() || sql.length > 16384 || sql.includes('\0') || !Array.isArray(parameters) || parameters.length > 32 || !parameters.every(validParameter)) {
    throw Error('INVALID_ARGUMENTS');
  }
  checkBindings(sql, parameters.length);
  return {
    sql,
    parameters
  };
}
export function sqlObservation(result) {
  const {
    columns
  } = result;
  const shape = ['grouped', 'rows', 'metadata', 'mixed'].includes(result.result_shape) ? result.result_shape : 'unknown';
  if (!columns.length || columns.length > 24 || new Set(columns).size !== columns.length || columns.some(column => typeof column !== 'string' || !column.trim() || column.length > 128) || result.rows.some(row => !Array.isArray(row) || row.length !== columns.length)) {
    throw new WarehouseError('GATEWAY_SQL_RESULT_INVALID', {
      stage: 'query_sql'
    });
  }
  const rows = [],
    truncated_cells = [];
  let size = 0;
  for (const row of result.rows.slice(0, 100)) {
    const clipped = [];
    const affected = [];
    for (const [index, value] of row.entries()) {
      if (typeof value === 'number' && (!Number.isFinite(value) || Number.isInteger(value) && !Number.isSafeInteger(value))) {
        throw new WarehouseError('GATEWAY_UNSAFE_NUMERIC_RESULT', {
          stage: 'query_sql'
        });
      }
      const text = typeof value === 'object' && value !== null ? JSON.stringify(value) : value;
      if (typeof text !== 'string') {
        clipped.push(text);
        continue;
      }
      const points = [...text];
      clipped.push(points.slice(0, 512).join(''));
      if (points.length > 512) affected.push([rows.length, index]);
    }
    size += Buffer.byteLength(JSON.stringify(clipped));
    if (size > 64000 && rows.length) break;
    rows.push(clipped);
    truncated_cells.push(...affected);
  }
  return {
    columns,
    rows,
    row_count: rows.length,
    truncated_cells,
    truncated: result.truncated === true || rows.length !== result.rows.length,
    result_shape: shape,
    business_sql_executed: shape !== 'metadata'
  };
}
