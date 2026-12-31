function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  }
  return value;
}

// One verified Feishu turn owns one ledger. Repeated reads reuse its observation.
export class QueryLedger {
  calls = new Map();
  run(name, args, perform, {
    canRetry
  } = {}) {
    const key = JSON.stringify([name, stable(args)]);
    const previous = this.calls.get(key);
    if (previous && (!previous.retryable || previous.retry >= 1)) return {
      result: previous.result,
      reused: true,
      retry: previous.retry
    };
    const retry = previous ? previous.retry + 1 : 0;
    const entry = {
      retry,
      retryable: false
    };
    entry.result = Promise.resolve().then(() => perform(retry)).then(result => {
      entry.retryable = canRetry?.(result) === true;
      return result;
    });
    this.calls.set(key, entry);
    return {
      result: entry.result,
      reused: false
    };
  }
}
export function retryableGatewayResult(result) {
  return result?.ok === false && (result.status === 'timeout' || result.status === 'unavailable' && [502, 503, 504].includes(result.http_status));
}
