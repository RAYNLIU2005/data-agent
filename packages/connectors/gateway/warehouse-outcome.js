const codePattern = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const idPattern = /^[a-f0-9]{32}$/;
export const safeCode = value => typeof value === 'string' && codePattern.test(value) ? value : null;
export const requestId = value => typeof value === 'string' && idPattern.test(value) ? value : null;
export class WarehouseError extends Error {
  constructor(code, details = {}) {
    super(code);
    this.code = code;
    this.details = details;
  }
}
function classify(code, httpStatus) {
  const normalized = code.toLowerCase();
  if (httpStatus === 401 || ['invalid_execution_token', 'source_scope_mismatch'].includes(normalized)) return 'authentication_failed';
  if (httpStatus === 403 || ['object_not_granted', 'column_not_granted', 'permission_denied', 'access_denied'].includes(normalized)) return 'denied';
  if (['object_not_found', 'table_not_found', 'resource_not_found', 'column_not_found'].includes(normalized)) return 'not_found';
  if (httpStatus === 504 || /(?:timeout|timed_out)$/.test(normalized)) return 'timeout';
  if (httpStatus === 499 || normalized === 'request_cancelled') return 'cancelled';
  if (httpStatus === 429 || httpStatus >= 500 || /unavailable$/.test(normalized)) return 'unavailable';
  if (httpStatus === 400 || ['unsupported_sql', 'invalid_arguments'].includes(normalized)) return 'invalid_request';
  if (normalized === 'query_failed') return 'failed';
  if (['gateway_metadata_incomplete', 'column_not_readable', 'no_readable_columns', 'field_mapping_unverified'].includes(normalized)) {
    return 'metadata_unavailable';
  }
  return 'failed';
}
export function failure(error, receipt = {}) {
  const known = error instanceof WarehouseError ? error.details : {};
  const code = safeCode(error?.code) ?? (/^[A-Z_]{2,64}$/.test(error?.message ?? '') ? error.message : null) ?? 'GATEWAY_INSPECTION_FAILED';
  const httpStatus = known.http_status ?? receipt.http_status ?? null;
  return {
    ok: false,
    status: known.status ?? classify(code, httpStatus),
    code,
    stage: known.stage ?? receipt.stage ?? 'inspection',
    http_status: httpStatus,
    request_id: requestId(known.request_id ?? receipt.request_id),
    ...(known.unverified_columns ? {
      unverified_columns: known.unverified_columns
    } : {}),
    ...(String(code).toLowerCase() === 'unsupported_sql' ? {
      business_sql_executed: false,
      preflight_reason: 'gateway_sql_policy',
      retryable: false
    } : {}),
    ...(known.preflight_reason ? {
      preflight_reason: known.preflight_reason,
      business_sql_executed: false
    } : {})
  };
}
