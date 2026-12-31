// Only safe, successful same-turn submissions can become user-visible evidence. The original audit is unchanged.
const sensitive = /api[_-]?key|password|secret|credential|token|authorization|email|phone|手机号|邮箱|身份证|\b(?:ssn|address)\b/i;
const date = /^\d{4}-\d{2}(?:-\d{2})?(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?%?$/;
const safeParam = x => x === null || typeof x === 'boolean' || typeof x === 'number' && Number.isFinite(x) || typeof x === 'string' && (x === '' || date.test(x) || /^(?:Asia\/Shanghai|UTC)$/.test(x));
export function disclosableQueryArgs(args, result) {
  if (result?.ok !== true || result.status !== 'success' || result.business_sql_executed !== true || typeof args?.sql !== 'string' || args.sql.length > 12000 || sensitive.test(args.sql) || /--|\/\*|\$[A-Za-z_]*\$/u.test(args.sql)) return {};
  // Nonempty SQL literals could embed user data; withhold instead of guessing. Bound values stay positional.
  if ([...args.sql.matchAll(/'(?:''|[^'])*'/g)].some(m => m[0] !== "''" && !/^'\d{4}-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01]))?'$/.test(m[0]))) return {};
  const parameters = Array.isArray(args.parameters) ? args.parameters : [];
  if (parameters.length > 32) return {};
  return {
    sql: args.sql,
    parameters: parameters.map(x => safeParam(x) ? x : '[REDACTED]')
  };
}
