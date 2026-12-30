import { verifiedColumns } from './inspection.js';
import { WarehouseError } from './warehouse-outcome.js';

const str={type:'string',minLength:1,maxLength:64};export const adsDef={name:'summarize_ads_daily',description:'汇总 dws.dws_ads_daily：直接按日期范围筛选并在库内加总曝光、点击、花费，按渠道、区域、原币种分组，可选逐日。未指定渠道或区域时省略对应过滤字段。仅返回汇总，优先用于月报，不要分页读取明细累加。日期为账户当地自然日，起止均包含。',inputSchema:{type:'object',additionalProperties:false,required:['start_date','end_date'],properties:{start_date:{type:'string',description:'YYYY-MM-DD，含首日'},end_date:{type:'string',description:'YYYY-MM-DD，含末日，最多93天'},channel:{...str,description:'仅在用户明确指定渠道时设置，此处按字面值匹配；按渠道汇总时省略。'},source_region:{type:'string',maxLength:64,description:'未指定区域时省略此字段，即查询所有已授权区域；不要用 (not set) 代替省略。用户明确指定区域值时才传入，按字面值匹配。'},grain:{type:'string',enum:['day','period']}}}};
function day(s){if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))return NaN;const n=Date.parse(s+'T00:00:00Z');return Number.isFinite(n)&&new Date(n).toISOString().slice(0,10)===s?n:NaN}
export function adsArgs(a){if(!a||typeof a!=='object'||Array.isArray(a)||Object.keys(a).some(k=>!Object.hasOwn(adsDef.inputSchema.properties,k)))throw Error('INVALID_ARGUMENTS');const span=day(a.end_date)-day(a.start_date);if(!Number.isFinite(span)||span<0||span>92*86400000)throw Error('INVALID_DATE_WINDOW');if(a.grain!==undefined&&!['day','period'].includes(a.grain))throw Error('INVALID_GRAIN');a={...a};if(typeof a.source_region==='string'&&a.source_region.length<=64){const v=a.source_region.trim();if(v)a.source_region=v;else delete a.source_region}for(const k of ['channel','source_region'])if(a[k]!==undefined&&(typeof a[k]!=='string'||!a[k].trim()||a[k].length>64))throw Error('INVALID_FILTER');return a}
export async function summarizeAds(a,{objects,sql}){a=adsArgs(a);if(!objects.some(o=>o.schema==='dws'&&o.object_name==='dws_ads_daily'))throw Error('OBJECT_NOT_GRANTED');const dims=[...(a.grain==='day'?['date']:[]),'channel','source_region','currency_raw'];const params=[a.start_date,a.end_date],where=['"date" >= $1','"date" <= $2'];for(const k of ['channel','source_region'])if(a[k]!==undefined){params.push(a[k]);where.push(`"${k}" = $${params.length}`)}const keys=dims.map(k=>'"'+k+'"').join(', ');const columns=[...dims,'source_rows','impressions','clicks','cost_raw','impressions_nonnull','clicks_nonnull','cost_nonnull'];const result=await sql(`SELECT ${keys}, COUNT(*) AS source_rows, SUM(impressions) AS impressions, SUM(clicks) AS clicks, SUM(cost_raw) AS cost_raw, COUNT(impressions) AS impressions_nonnull, COUNT(clicks) AS clicks_nonnull, COUNT(cost_raw) AS cost_nonnull FROM dws.dws_ads_daily WHERE ${where.join(' AND ')} GROUP BY ${keys} ORDER BY ${keys} LIMIT 501`,params);if(JSON.stringify(result.columns)!==JSON.stringify(columns)||!Array.isArray(result.rows)||result.rows.some(r=>!Array.isArray(r)||r.length!==columns.length))throw Error('GATEWAY_RESULT_INCOMPLETE');if(result.truncated||result.rows.length>500)throw Error('NARROW_DATE_OR_CHANNEL');return {ok:true,start_date:a.start_date,end_date:a.end_date,grain:a.grain??'period',columns,rows:result.rows,note:'按原币种分开汇总；空值不补零。非空计数小于 source_rows 表示该指标存在缺失；账户当地日期可能跨时区。'}}

export const adsTable = Object.freeze({ schema: 'dws', table: 'dws_ads_daily' });
export const adsCountFields = Object.freeze(['date', 'channel', 'impressions', 'clicks']);
export const adsLegacyFields = Object.freeze([...adsCountFields, 'source_region', 'currency_raw', 'cost_raw']);

// The Feishu ingress planner selects this projection. The public MCP arguments
// cannot select it or set its window independent of the trusted plan.
export function adsPeriod(scope) {
  if (scope?.schema !== adsTable.schema || scope.table !== adsTable.table
    || JSON.stringify(scope.fields) !== JSON.stringify(adsCountFields)) {
    throw new WarehouseError('INVALID_TRUSTED_QUERY_SCOPE', { stage: 'validation', status: 'invalid_request' });
  }
  const { start_date, end_date } = adsArgs({ start_date: scope.start_date, end_date: scope.end_date });
  return { start_date, end_date };
}

const totalColumns = ['channel', 'source_rows', 'impressions', 'clicks', 'impressions_nonnull', 'clicks_nonnull'];

function asExactInteger(input) {
  if (typeof input !== 'number' && (typeof input !== 'string' || !/^-?\d+(?:\.0+)?$/.test(input))) {
    throw new WarehouseError('GATEWAY_INVALID_AGGREGATE', { stage: 'aggregation' });
  }
  const number = Number(input);
  if (!Number.isSafeInteger(number)) throw new WarehouseError('GATEWAY_INVALID_AGGREGATE', { stage: 'aggregation' });
  return number;
}

export async function summarizeAdsByChannel(period, access) {
  const fields = await verifiedColumns(adsTable, adsCountFields, access);
  if (fields.get('date')?.data_type.toLowerCase() !== 'date') {
    throw new WarehouseError('FIELD_MAPPING_UNVERIFIED', { stage: 'metadata', unverified_columns: ['date'] });
  }
  const result = await access.sql(
    'SELECT "channel", COUNT(*) AS source_rows, SUM(impressions) AS impressions, '
      + 'SUM(clicks) AS clicks, COUNT(impressions) AS impressions_nonnull, '
      + 'COUNT(clicks) AS clicks_nonnull FROM dws.dws_ads_daily '
      + 'WHERE "date" >= $1 AND "date" <= $2 GROUP BY "channel" ORDER BY "channel" LIMIT 501',
    [period.start_date, period.end_date],
    'aggregation',
  );
  if (JSON.stringify(result.columns) !== JSON.stringify(totalColumns) || !Array.isArray(result.rows)) {
    throw new WarehouseError('GATEWAY_RESULT_INCOMPLETE', { stage: 'aggregation' });
  }
  if (result.truncated || result.rows.length > 500) {
    throw new WarehouseError('NARROW_DATE_OR_CHANNEL', { stage: 'aggregation', status: 'blocked' });
  }
  const channels = new Set();
  let missing = false;
  const rows = result.rows.map(row => {
    if (!Array.isArray(row) || row.length !== totalColumns.length) {
      throw new WarehouseError('GATEWAY_INVALID_AGGREGATE', { stage: 'aggregation' });
    }
    const [channel, source, impressions, clicks, nonNullImpressions, nonNullClicks] = row;
    if ((channel !== null && typeof channel !== 'string') || channels.has(channel)) {
      throw new WarehouseError('GATEWAY_INVALID_AGGREGATE', { stage: 'aggregation' });
    }
    channels.add(channel);
    const count = asExactInteger(source);
    const iCount = asExactInteger(nonNullImpressions);
    const cCount = asExactInteger(nonNullClicks);
    if (count < 1 || [iCount, cCount].some(value => value < 0 || value > count)
      || (impressions === null) !== (iCount === 0) || (clicks === null) !== (cCount === 0)) {
      throw new WarehouseError('GATEWAY_INVALID_AGGREGATE', { stage: 'aggregation' });
    }
    missing ||= iCount < count || cCount < count;
    return [channel, count, impressions === null ? null : asExactInteger(impressions),
      clicks === null ? null : asExactInteger(clicks), iCount, cCount];
  });
  return {
    ok: true,
    projection: 'channel_totals',
    ...period,
    grain: 'period',
    columns: totalColumns,
    rows,
    status: !rows.length ? 'empty' : missing ? 'partial_success' : 'success',
    coverage: { result_complete: true, source_period_complete: null, missing_metric_values: missing },
  };
}
