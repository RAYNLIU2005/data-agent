import { sqlTokens } from './sql-tokens.js';
// Per admitted turn only. This is an advisory audit, not a gate, authorization or business plan.
const ident = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/;
const rid = /^[a-f0-9]{32}$/;
const fqn = (s, t) => ident.test(s ?? '') && ident.test(t ?? '') ? `${s}.${t}` : null;
const status = x => typeof x === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(x) ? x : 'unknown';
export const wideQuestion = s => /(所有|全部|各(?:个)?(?:平台|站点|渠道|店铺)|全(?:平台|渠道|店铺|站点|部来源)|跨渠道|全站|全公司|整体|多资产|跨站|跨平台)/u.test(s);
export class QueryCoveragePlan {
  #assets = new Map();
  #attempts = [];
  #truncated = false;
  #limited = false;
  constructor(enabled) {
    this.enabled = enabled === true;
  }
  #record(resource, next, tool, result) {
    if (!resource) return;
    const previous = this.#assets.get(resource);
    if (!previous && this.#assets.size >= 24) {
      this.#truncated = true;
      return;
    }
    const evidence = {
      tool,
      state: next,
      status: status(result?.status),
      ...(rid.test(result?.request_id ?? '') ? {
        request_id: result.request_id
      } : {})
    };
    const asset = previous ?? {
      resource,
      state: 'NOT_ATTEMPTED',
      observations: []
    };
    if (asset.observations.length < 8) asset.observations.push(evidence);else this.#truncated = true;
    if (next === 'EXECUTED' || next === 'VERIFIED' && asset.state !== 'EXECUTED' || next === 'DISCOVERED' && asset.state === 'NOT_ATTEMPTED' || next === 'BLOCKED' && asset.state !== 'EXECUTED') asset.state = next;
    this.#assets.set(resource, asset);
  }
  observe(tool, args, result) {
    if (!this.enabled) return;
    const exact = fqn(args?.schema, args?.table);
    if (this.#attempts.length < 24) this.#attempts.push({
      tool,
      status: status(result?.status),
      ...(exact ? {
        resource: exact
      } : {}),
      ...(rid.test(result?.request_id ?? '') ? {
        request_id: result.request_id
      } : {}),
      ...(tool === 'query_sql' ? {
        business_sql_executed: result?.business_sql_executed === true
      } : {}),
      ...(result?.code ? {
        code: status(result.code)
      } : {})
    });else this.#truncated = true;
    if (tool === 'list_authorized_objects' && result?.ok === true) {
      for (const item of result.items ?? []) this.#record(fqn(item.schema, item.object_name), 'DISCOVERED', tool, result);
    }
    if (tool === 'describe_table' && exact) {
      if (result?.ok === true && Array.isArray(result.items) && result.items.length) this.#record(exact, 'VERIFIED', tool, result);else if (['denied', 'blocked'].includes(result?.status)) this.#record(exact, 'BLOCKED', tool, result);
    }
    // SQL text is not authorization. Only associate simple, qualified, previously observed names; unknown or quoted forms remain unassociated.
    if (tool === 'query_sql' && result?.ok === true && result.business_sql_executed === true && typeof args?.sql === 'string') {
      if (result.truncated || result.truncated_cells?.length) this.#limited = true;
      let tokens;
      try { tokens = sqlTokens(args.sql); } catch { this.#truncated = true; return; }
      for (let i = 0; i < tokens.length; i++) {
        if (!/^(FROM|JOIN)$/i.test(tokens[i]) || tokens[i + 2] !== '.') continue;
        const name = fqn(tokens[i + 1]?.toLowerCase(), tokens[i + 3]?.toLowerCase());
        if (this.#assets.has(name)) this.#record(name, 'EXECUTED', tool, result);
      }
    }
  }
  snapshot() {
    return {
      kind: 'QueryCoveragePlan',
      scope: 'current_turn_physical_observations_only',
      assets: [...this.#assets.values()].map(a => ({
        ...a,
        observations: a.observations.slice()
      })),
      attempts: this.#attempts.slice(),
      truncated: this.#truncated,
      coverage: 'not_verified',
      review: {
        expected_business_sources: null,
        observed_sql_resources: [...this.#assets.values()].filter(a => a.state === 'EXECUTED').map(a => a.resource),
        limited_result_seen: this.#limited,
        time_completeness: 'unknown',
        cross_source_identity: 'unverified',
        guidance: '按业务清单逐项对照。截断结果仅作局部证据，补查完整聚合。独立核实时间、口径及身份后才能报告整体。'
      },
      note: '候选物理资产不是业务范围；DISCOVERED/VERIFIED 不代表业务已计算，EXECUTED 不等于正式口径或完整覆盖，空搜索不等于不存在。未尝试的相关分支应在权限内独立推进或说明为什么不相关。'
    };
  }
}
