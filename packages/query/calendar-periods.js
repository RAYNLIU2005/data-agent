const DAY = 86400000,
  iso = t => new Date(t).toISOString().slice(0, 10),
  range = (a, b) => `${iso(a)} 至 ${iso(b)}`;
const cnMonths = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二'];
export function periodNotes(text, today) {
  const date = new Date(today),
    y = date.getUTCFullYear(),
    m = date.getUTCMonth(),
    yesterday = today - DAY;
  const month = offset => Date.UTC(y, m + offset, 1),
    notes = [];
  const fmtYearAgo = t => {
    const dt = new Date(t),
      yr = dt.getUTCFullYear() - 1,
      mo = dt.getUTCMonth();
    return Math.min(Date.UTC(yr, mo, dt.getUTCDate()), Date.UTC(yr, mo + 1, 0));
  };
  const emit = (label, prevLabel, start, next, prev) => {
    notes.push(`${label}完整日历范围：${range(start, next - DAY)}；${prevLabel}整期：${range(prev, start - DAY)}。`);
    if (today === start) {
      notes.push(`${label}暂无已完整自然日；不能按零报告，也不要自动换期。`);
      return;
    }
    notes.push(`${label}截至昨日：${range(start, yesterday)}；去年同期（对应日历日期，闰日封顶到月末）：${range(fmtYearAgo(start), fmtYearAgo(yesterday))}。`);
    if (label !== '今年') {
      const n = Math.min(today - start, start - prev);
      notes.push(`${label}与${prevLabel}做同天数环比：${range(start, start + n - DAY)} 对 ${range(prev, prev + n - DAY)}。${n < today - start ? '上期较短，本期比较窗口已缩短；注明口径，勿将未比较日期计入环比。' : ''}`);
    }
  };
  if (/本月|这个?月|当月|今月|月初至今|月度至今|月环比|上个?月|month.to.date|this month|last month|\bMTD\b/i.test(text)) emit('本月', '上月', month(0), month(1), month(-1));
  if (/季[度末初]|本季|上季|这季|quarter|\bQTD\b/i.test(text)) {
    const off = -(m % 3);
    emit('本季度', '上季度', month(off), month(off + 3), month(off - 3));
  }
  if (/今年|本年|本年度|年初至今|去年|上年|this year|last year|year.to.date|\bYTD\b/i.test(text)) emit('今年', '去年', Date.UTC(y, 0, 1), Date.UTC(y + 1, 0, 1), Date.UTC(y - 1, 0, 1));
  if (/今天|今日|昨天|昨日|前天|前日/.test(text)) notes.push(`今日 ${iso(today)}（未结束）；昨日 ${iso(yesterday)}；前日 ${iso(today - 2 * DAY)}。明确问今天则查已有数据，注明截至时间。`);
  for (const n of new Set([...text.matchAll(/(?:最近|过去|近)\s*(\d{1,3})\s*(?:个自然)?天/g)].map(x => Number(x[1])).filter(n => n > 0))) {
    notes.push(`近${n}天默认取最近${n}个完整自然日：${range(today - n * DAY, yesterday)}；前一等长窗口：${range(today - 2 * n * DAY, today - (n + 1) * DAY)}。`);
  }
  const namedMonths = /(?<![\d一二三四五六七八九十])(?:(?<year>\d{4})\s*年\s*)?(?<month>1[0-2]|0?[1-9]|十二|十一|[一二三四五六七八九十])\s*月(?!\s*(?:\d+\s*[日号]|末|底|中|上旬|中旬|下旬))(?<toDate>\s*(?:截至今天|到今天|至今天|到目前|至目前|到现在|至现在|到今日|至今日|截至今日|到今|至今))?/gu;
  const monthMentions = [...text.matchAll(namedMonths)];
  for (const match of monthMentions) {
    const {
      year,
      month: monthName,
      toDate
    } = match.groups;
    const mo = Number(monthName) || cnMonths.indexOf(monthName) + 1;
    const relativeYear = text.slice(0, match.index).match(/(今年|本年|去年|上年|前年|明年)\s*$/u)?.[1];
    const explicitYear = year ? Number(year) : relativeYear ? y + {
      今年: 0,
      本年: 0,
      去年: -1,
      上年: -1,
      前年: -2,
      明年: 1
    }[relativeYear] : undefined;
    const bare = explicitYear === undefined;
    const current = mo === m + 1 && (explicitYear === y || bare && monthMentions.length === 1 && !/\d{4}\s*年|去年|前年|明年|上年/u.test(text));
    if (current && bare && !toDate) {
      notes.push('当前月份按本年截至今天查询。仅在用户明确指定其他年份或前文明确限定且仍适用时，按对应年份重算。');
    }
    if (toDate || current) {
      if (bare && /去年|前年|明年|上年/u.test(text)) continue;
      const yy = explicitYear ?? (mo <= m + 1 ? y : y - 1);
      const start = Date.UTC(yy, mo - 1, 1);
      if (start <= today) notes.push(`本轮“${match[0]}”按截至今天统计（含今天）：${range(start, today)}；日期或时间戳用左闭右开时，上界为 ${iso(today + DAY)} 00:00。今天可能尚未收齐；用户指定截至时刻或完整自然日时按其要求。`);
      continue;
    }
    if (monthMentions.length > 1) continue;
    if (bare && /\d{4}\s*年|去年|前年|今年|明年|本年|上年/u.test(text)) continue;
    const yy = explicitYear ?? (mo <= m + 1 ? y : y - 1);
    const label = bare ? '默认查询范围（明确年份优先）' : '指定自然月';
    notes.push(`本轮“${match[0]}”${label}：${range(Date.UTC(yy, mo - 1, 1), Date.UTC(yy, mo, 0))}。`);
  }
  return notes;
}
