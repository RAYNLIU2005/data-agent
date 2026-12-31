// Only explicit read requests qualify; never derive grants or table names from model output.
export function plan(text) {
  if (typeof text !== 'string' || /不要|不需要查|不查|禁止|别查|无需|不用查|仅.*(?:示例|SQL)|假设|不要实际|不要调用|do not|don't/i.test(text)) return;
  const ids = [...text.matchAll(/(?<![\w.])([a-z_][a-z0-9_]{0,62})\.([a-z_][a-z0-9_]{0,62})(?![\w.])/gi)];
  if (ids.length === 1 && /(?:分析|查询|查看|读取|检查|描述|字段|结构)/.test(text)) return {
    name: 'describe_table',
    args: {
      schema: ids[0][1],
      table: ids[0][2],
      limit: 24,
      sample_rows: 0
    }
  };
  if (!ids.length && /(?:权限|授权|mcp|网关)/i.test(text) && /(?:读取|查询|核验|检查|再查)/.test(text)) return {
    name: 'list_authorized_objects',
    args: {}
  };
}
const cell = s => String(s ?? '—').replace(/[\r\n\t]+/g, ' ').replace(/[\\|`*_<>\[\]]/g, '\\$&').slice(0, 180);
export function summary(p, r) {
  const rid = /^[a-f0-9]{32}$/.test(r?.request_id) ? '\n\n请求 ID：' + r.request_id : '';
  if (r?.status === 'metadata_unavailable' || p.name === 'describe_table' && Array.isArray(r?.items) && !r.items.length) {
    return `本轮网关未返回 \`${p.args.schema ?? '目标'}.${p.args.table ?? '表'}\` 的可读字段。字段和物理映射待核验。` + rid;
  }
  if (r?.status === 'authentication_failed') return '本轮查询的飞书身份未通过验证，数据查询未执行。' + rid;
  if (r?.status === 'not_visible') return '本轮授权目录未返回指定对象，字段与数据访问状态待核验。' + rid;
  if (r?.status === 'timeout') return '本轮网关核验超时，未取得可确认结果。' + rid;
  if (!r || r.ok === false || !rid) return '本轮已尝试通过数仓网关核验，但没有取得可确认的结果。' + (r?.code === 'OBJECT_NOT_GRANTED' ? '网关未授予当前主体访问该表的权限。' : '不能据此判定无权限或表中无数据。') + rid;
  if (p.name === 'list_authorized_objects') return `本轮已实际调用数仓网关，当前会话可见 ${r.object_count} 个授权对象。这不是对某张表的单独授权确认。请指定要读的表（schema.table），即可核验字段。` + rid;
  if (!Array.isArray(r.items)) return '网关未返回可确认的字段清单。' + rid;
  return `已通过本轮网关核验 \`${p.args.schema}.${p.args.table}\`，返回 ${r.items.length} 个字段${r.next_offset != null ? '（仅本页）' : ''}。\n\n| 字段 | 类型 | 字段注释 |\n|---|---|---|\n` + r.items.map(c => `| ${cell(c.name)} | ${cell(c.data_type)} | ${cell(c.comment)} |`).join('\n') + '\n\n本次只读取结构，没有读取业务行；精确总行数和实际下游用途尚未核实。' + rid;
}
// Resolve only the immediately preceding human request, in this exact DM. History
// contributes an object name, never identity, permissions, data or a reusable grant.
export function scopedPlan(text, scope, m, history, inCurrentSession) {
  const p = plan(text);
  if (scope !== 'dm' || p?.name !== 'list_authorized_objects' || !/(?:再|继续|读取|已.*权限)/.test(text)) return p;
  try {
    const [prior] = history.before(m.chat.key, m.seq, 1, x => x.via === 'platform' && !x.sender?.self && x.sender?.id === m.sender.id && x.chat.key === m.chat.key && x.thread?.id === m.thread?.id);
    const old = prior && inCurrentSession(prior.key) ? plan(prior.text) : undefined;
    if (old?.name === 'describe_table') return old;
  } catch {}
  return p;
}
