// Only the host supplies the deadline. A timeout notice carries no analysis data.
const deadlineKey = Symbol('turnDeadline');
export function withDeadline(activity, deadline) {
  return Number.isSafeInteger(deadline) ? {...activity,[deadlineKey]:deadline} : activity;
}
export function deliveryExpired(activity, now = Date.now()) {
  const end=activity?.[deadlineKey];
  return end!==undefined && now>=end;
}
export function transportSignal(activity, timeoutMs = 12_000) {
  const end=activity?.[deadlineKey];
  const remaining=end===undefined?timeoutMs:Math.min(timeoutMs,end-Date.now());
  return remaining<=0 ? AbortSignal.abort() : AbortSignal.timeout(remaining);
}
