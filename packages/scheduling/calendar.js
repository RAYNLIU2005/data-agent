// China business calendar, independent of the Desktop machine's local zone.
const offset = 8 * 3600000;
const day = 86400000;
const week = '日一二三四五六';
export const local = ms => new Date(ms + offset).toISOString().slice(0,16).replace('T',' ');
export function nextSlot(spec, after) {
  const midnight = Math.floor((after + offset) / day) * day - offset;
  for (let n=0; n<=62; n++) {
    const time = midnight + n * day + spec.minute * 60000;
    const date = new Date(time + offset);
    if (time <= after || spec.weekday != null && date.getUTCDay() !== spec.weekday ||
        spec.monthday != null && date.getUTCDate() !== spec.monthday) continue;
    return time;
  }
  throw Error('INVALID_SCHEDULE');
}
export function latestSlot(spec, now) {
  // Never enumerate the entire backlog after a long shutdown.
  let last = nextSlot(spec, now - 63 * day);
  for (;;) {
    const next = nextSlot(spec, last);
    if (next > now) return last;
    last = next;
  }
}
export function parseSpec(text) {
  const match = text.trim().match(/^(每天|每日|每周[一二三四五六日天]|每月\d{1,2}[日号])\s*(上午|早上|下午|晚上)?\s*(\d{1,2})(?:[:：](\d{2})|点(?:(\d{1,2})分?)?)\s*[,，：:]?\s*(.+)$/u);
  if (!match) return;
  const [,cycle,period,h,mm,m,body] = match;
  let hour = Number(h);
  const minute = Number(mm ?? m ?? 0);
  if (/^[:：0-9]/.test(body) || minute>59 || hour>23 || period && (hour<1 || hour>12)) return;
  if (period) hour = hour%12 + (/下午|晚上/.test(period) ? 12 : 0);
  const weekday = cycle.startsWith('每周') ? week.indexOf(cycle[2].replace('天','日')) : null;
  const monthday = cycle.startsWith('每月') ? Number(cycle.slice(2,-1)) : null;
  if (monthday !== null && (monthday<1 || monthday>31)) return;
  const analyze = /^自动分析\s+/u.test(body);
  const auto = body.startsWith('自动报告 ');
  const question = body.replace(/^(自动分析\s+|自动报告 |提醒我|帮我)/u,'').trim();
  if (!question || question.length>320 || /^(?:[/]|确认|删除|暂停|恢复|修改)|[\p{Cc}]|(?:password|token|密钥|密码)\s*[:=：]/iu.test(question)) return;
  let rule;
  const condition = question.match(/^(.+?) *(本次仅当|仅当) *([^ <>]+) *([<>]) *(-?\d+(?:[.]\d+)?) *([^ <>]+) *告警$/u);
  if (condition) {
    if (!auto || !Number.isFinite(Number(condition[5]))) return;
    rule = {name:condition[3],op:condition[4],value:Number(condition[5]),unit:condition[6]};
  } else if (/[<>]|仅当/u.test(question)) return;
  const clock = [hour,minute].map(n=>String(n).padStart(2,'0')).join(':');
  return {cycle,weekday,monthday,minute:hour*60+minute,clock,question,auto,rule,...(analyze?{analyze:true}:{})};
}
