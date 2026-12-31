// Actual bundled Gateway parser profile. Remote capability is confirmed only by
// an authenticated Gateway response; an absent or unknown header is not a promise.
export const profileId = 'postgres17-mvp-6';
const supported = ['SELECT', 'schema-qualified tables/views', 'JOIN ON/USING (not NATURAL)', 'nonrecursive SELECT CTE', 'SELECT subquery / EXISTS / IN', 'GROUP BY / HAVING', 'DISTINCT', 'COUNT / SUM / AVG / MIN / MAX', 'aggregate FILTER', 'CASE / COALESCE / NULLIF', 'allowlisted casts and scalar functions', 'ORDER BY / LIMIT / OFFSET'];
const unsupported = ['window functions / OVER', 'recursive CTE', 'UNION / INTERSECT / EXCEPT', 'EXPLAIN', 'GROUPING SETS / ROLLUP / CUBE', 'date_trunc / extract', 'COUNT(DISTINCT (a,b)) row expression', 'DDL / DML', 'arbitrary functions / system schemas'];
export function sqlCapability(headers) {
  const advertised = headers?.get?.('x-gateway-sql-profile');
  return {
    id: advertised === profileId ? profileId : null,
    status: advertised === profileId ? 'remote_advertised' : 'remote_unconfirmed',
    reference_profile: profileId,
    supported: [...supported],
    unsupported: [...unsupported],
    note: '参考源码只读子集，不是权限或任意语句执行保证；远端未确认时不得声称支持。复合键用 SELECT DISTINCT 子查询再 COUNT。窗口、期间对比可在支持时用预聚合/自关联/条件聚合。'
  };
}
export function resultShape(headers) {
  if (headers?.get?.('x-gateway-sql-profile') !== profileId) return 'unknown';
  const shape = headers.get('x-gateway-result-shape');
  return ['grouped', 'rows', 'metadata', 'mixed'].includes(shape) ? shape : 'unknown';
}
