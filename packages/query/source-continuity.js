const MAX_SESSIONS = 128;
const MAX_OBJECTS = 8;
const EXPIRY_MS = 60 * 60 * 1000;
const keyFor = (session, facts) => JSON.stringify([session, facts.scope, facts.chat, facts.sender]);

// Historical observations guide exploration only. Every fresh invocation still passes through Gateway.
export class SourceContinuity {
  #sessions = new Map();
  observe(session, facts, tool, args, result, now = Date.now()) {
    if (tool !== 'describe_table' || (args.offset ?? 0) !== 0) return;
    const key = keyFor(session, facts);
    const objects = this.#sessions.get(key) ?? new Map();
    const resource = JSON.stringify([args.schema, args.table]);
    if (result.status === 'metadata_unavailable' && typeof args.schema === 'string' && typeof args.table === 'string') {
      objects.delete(resource);
      objects.set(resource, {
        schema: args.schema,
        table: args.table,
        at: now
      });
      if (objects.size > MAX_OBJECTS) objects.delete(objects.keys().next().value);
      this.#sessions.delete(key);
      this.#sessions.set(key, objects);
      if (this.#sessions.size > MAX_SESSIONS) this.#sessions.delete(this.#sessions.keys().next().value);
    } else if (result.status === 'success' || result.status === 'partial_success') {
      if (Array.isArray(result.items) && result.items.length) objects.delete(resource);
    }
  }
  hints(session, facts, now = Date.now()) {
    const objects = this.#sessions.get(keyFor(session, facts));
    if (!objects) return [];
    return [...objects.values()].filter(item => now - item.at <= EXPIRY_MS).map(({
      schema,
      table
    }) => [schema, table]);
  }
}
export function sourceInstruction(historicalGaps) {
  const instructions = ['本轮用户问题优先。用户改日期就重算起止日期并重新查询；改指标或场景就重新核对语义、粒度和选源。只沿用仍适用的业务定义及字段映射线索。用当前 Gateway 回执确认当前会话授权和查询结果。', '选源核对业务事实、指标定义、记录粒度、必需字段、时间覆盖和有效授权，优先选择能表达业务语义的模型。需要补充语义或选源时按需用业务本体、OpenMetadata 或授权目录，无需固定调用顺序。已知关键词但未知 schema 时先搜索授权目录；仅测试私聊的 OpenMetadata 增强接口支持省略 schema 的关键词跨层检索，不可据目录扩大权限。需确认候选范围时可用 list_authorized_objects 的 schema+table 精确核验；名称未知时用 search 或 schema 缩小并按 next_offset 有限翻页。一个对象受阻时，按信息增益选择能补齐缺口的不同候选，不重复无效请求。ODS 原始 ID 缺业务分类映射时，除非取得可核验的关联键与映射，停止重复查询该分支。', '区分授权登记、元数据可见和实际 SQL 执行。upstream_truncated 或 not_verified 表示未核实。授权目录中有记录而列元数据不可用时，记录证据缺口。list_tables 空结果仅说明本次没有匹配的可见对象。只有明确的网关拒绝或不存在回执才能作对应判断；执行异常保留错误码和请求 ID。', '从会话中识别已失败的对象、字段、SQL 和分类映射分支。只有用户明确要求重查，或本轮出现新的授权、目录、数据源、字段、查询修正等相关证据时才重检；单纯修改日期不会解决元数据或映射缺口。日期决定的覆盖和统计结果须重查。'];
  if (historicalGaps.length) {
    instructions.push('同一会话近期曾无法读取以下对象的列元数据（历史对象名，仅供定位）：' + JSON.stringify(historicalGaps));
  }
  return instructions.join('\n');
}
