import { WarehouseError } from './warehouse-outcome.js';

// Only the trusted planner may provide the four-column sample and its date window.
function day(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return NaN;
  const n = Date.parse(s + 'T00:00:00Z');
  return Number.isFinite(n) && new Date(n).toISOString().slice(0, 10) === s ? n : NaN;
}
export const adsTable = Object.freeze({
  schema: 'dws',
  table: 'dws_ads_daily'
});
export const adsCountFields = Object.freeze(['date', 'channel', 'impressions', 'clicks']);
export function adsPeriod(scope) {
  if (scope?.schema !== adsTable.schema || scope.table !== adsTable.table || JSON.stringify(scope.fields) !== JSON.stringify(adsCountFields)) {
    throw new WarehouseError('INVALID_TRUSTED_QUERY_SCOPE', {
      stage: 'validation',
      status: 'invalid_request'
    });
  }
  const {start_date,end_date}=scope;
  const span=day(end_date)-day(start_date);
  if (!Number.isFinite(span) || span < 0 || span > 92 * 86400000) throw Error('INVALID_DATE_WINDOW');
  return {start_date,end_date};
}
