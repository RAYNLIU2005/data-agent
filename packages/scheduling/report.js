import { readFileSync, constants, openSync, fstatSync, closeSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { metricText } from '../analysis-model/metric-display.js';
import { local } from './calendar.js';

// The trusted upstream publisher must authorize this exact recipient and occurrence.
// This is a bounded aggregate handoff, never an IM credential or executable SQL.
export function binding(task, slot) {
  return createHash('sha256').update(JSON.stringify([task.scope,task.destination,task.id,task.version,slot])).digest('hex');
}
const label = s => typeof s==='string' && /^[\p{L}\p{N} %（）()._/-]{1,48}$/u.test(s);
export function report(state, task, slot, now) {
  const key = binding(task,slot);
  const file = join(state,'approved-reports',key+'.json');
  let fd, data;
  try {
    fd = openSync(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    const info = fstatSync(fd);
    if (!info.isFile() || info.size > 16384 || info.uid !== process.getuid() || info.mode & 0o077) return {status:'DENIED'};
    data = JSON.parse(readFileSync(fd,'utf8'));
  } catch (e) {
    return {status:e.code==='ENOENT'?'WAITING':'INVALID'};
  } finally { if (fd != null) closeSync(fd); }
  if (data?.binding!==key || data.authorized!==true || !Number.isSafeInteger(data.expires) ||
      data.expires<=now || data.expires>slot+3600000) return {status:'DENIED'};
  if (data.complete!==true || !label(data.source) || !label(data.period) ||
      !Array.isArray(data.metrics) || !data.metrics.length || data.metrics.length>12 ||
      !data.metrics.every(m=>label(m?.name) && label(m.unit) && Number.isFinite(m.value) && Math.abs(m.value)<=1e12)) return {status:'INVALID'};
  const rule = task.rule;
  if (rule) {
    const matches = data.metrics.filter(m=>m.name===rule.name && m.unit===rule.unit);
    if (matches.length!==1) return {status:'INVALID'};
    const v = matches[0].value;
    if (!(rule.op==='>' ? v>rule.value : v<rule.value)) return {status:'QUIET'};
  }
  const lines = data.metrics.map(m=>m.name+' '+metricText(m.value)+m.unit);
  return {text:[(rule?'指标预警':'定时报告')+' #'+task.id,local(slot)+' 北京时间',data.period,...lines,'来源 '+data.source].join('\n')};
}
