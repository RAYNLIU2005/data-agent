import { periodNotes } from './calendar-periods.js';
// Calendar arithmetic on civil-day labels, not on the server's local clock.
const zone = 'Asia/Shanghai',
  day = 86400000;
const civil = new Intl.DateTimeFormat('en-CA', {
  timeZone: zone,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
});
const iso = t => new Date(t).toISOString().slice(0, 10);
export function calendarContext(text, createdAt) {
  const parts = Object.fromEntries(civil.formatToParts(createdAt).map(({
    type,
    value
  }) => [type, value]));
  const y = Number(parts.year),
    m = Number(parts.month),
    d = Number(parts.day),
    today = Date.UTC(y, m - 1, d),
    elapsed = (new Date(today).getUTCDay() + 6) % 7,
    mon = today - elapsed * day;
  const notes = [`本条飞书消息的业务日期：${iso(today)}（${zone}，周${'一二三四五六日'[elapsed]}）。以下是日历口径，不是数据已入库的证明。当前消息明确的年月日、时区、财务周及实时口径优先；仅在本轮没改相关时间约束时沿用会话里的年份等口径。`];
  if (/周|星期|礼拜|week/i.test(text)) notes.push(`自然周从周一开始。本周 ${iso(mon)} 至 ${iso(mon + 6 * day)}；上周整周 ${iso(mon - 7 * day)} 至 ${iso(mon - day)}。` + (elapsed ? `“本周较上周”默认比较已完整自然日（含首尾）：本周 ${iso(mon)} 至 ${iso(today - day)}，上周同期 ${iso(mon - 7 * day)} 至 ${iso(today - 8 * day)}。` : '今天是周一，本周暂无完整自然日；请说明，不报零，也不擅自换成上周。可提供最近两个完整周或实时同期口径作为选项。'));
  notes.push(...periodNotes(text, today));
  notes.push('相对日期可由上述日历确定时直接查数并写明日期，不要反问本周从哪天开始。不要从样本最大日期倒推今天。核验数据覆盖；若存在延迟，注明缺失，不能把缺报当零或据此断言涨跌。');
  return notes.join('\n');
}
