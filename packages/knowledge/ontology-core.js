import { loadRegistry } from './mapping/contracts.js';
import { resolveMapping } from './mapping/resolver.js';
import { createHash } from 'node:crypto';
import { model, enrichment, baseHash, architectureRelations } from './ontology-model.js';
import { legacyDef, legacyQuery } from './ontology-legacy-core.js';
const nodes = new Map(model.nodes.map(n => [n.id, n])),
  adj = new Map(model.nodes.map(n => [n.id, []]));
for (const e of model.edges) {
  adj.get(e.src).push(e);
  if (e.dst !== e.src) adj.get(e.dst).push(e);
}
const kinds = ['aggregates', 'behaviors', 'rules', 'scenarios', 'roles', 'flows', 'metrics', 'reports', 'mappings', 'enterprises', 'domains', 'goals', 'capabilities', 'offerings', 'applications', 'value_streams'];
const families = ['object_relation', 'semantic_mapping', 'metric_dependency', 'process_membership', 'scenario_membership', 'behavior_dependency', 'rule_dependency', 'report_membership', 'enterprise_architecture', 'other'];
const newModes = ['discover', 'context', 'typed_path', 'resolve_mapping'];
const directions = ['both', 'out', 'in'];
const prop = {
  ...legacyDef.inputSchema.properties,
  mode: {
    type: 'string',
    enum: ['search', 'relations', 'path', ...newModes]
  },
  kinds: {
    type: 'array',
    items: {
      type: 'string',
      enum: kinds
    },
    minItems: 1,
    maxItems: kinds.length,
    uniqueItems: true,
    description: 'discover/context邻居类别过滤；关系方向按实际边。'
  },
  edge_family: {
    type: 'string',
    enum: families,
    description: 'context关系类型过滤；非object_relation不是JOIN。'
  },
  direction: {
    type: 'string',
    enum: directions,
    description: 'context/typed_path相对当前节点的边方向。'
  },
  max_hops: {
    type: 'integer',
    minimum: 1,
    maximum: 6,
    description: 'typed_path最多跳数。'
  },
  max_paths: {
    type: 'integer',
    minimum: 1,
    maximum: 5,
    description: 'typed_path最多候选数。'
  },
  dimensions: {
    type: 'array',
    items: {
      type: 'string',
      maxLength: 120
    },
    maxItems: 30,
    uniqueItems: true,
    description: 'resolve_mapping：精确业务属性 ID。'
  },
  period: {
    type: 'object',
    additionalProperties: false,
    required: ['start', 'end_exclusive'],
    properties: {
      start: {
        type: 'string',
        pattern: '^\\d{4}-\\d{2}-\\d{2}$'
      },
      end_exclusive: {
        type: 'string',
        pattern: '^\\d{4}-\\d{2}-\\d{2}$'
      }
    }
  },
  timezone: {
    type: 'string',
    maxLength: 100,
    description: 'resolve_mapping：用户当前业务时区。'
  }
};
export const def = {
  ...legacyDef,
  description: legacyDef.description + ' discover 按ID、名称、已登记别名和文本作词法搜索（可筛类型）；context 用精确ID取结构化上下文、关系类型/方向及映射证据状态；typed_path 限对象关系查有界候选路径，不自动生成JOIN。支持企业、价值流、业务域、目标、能力、产品服务及应用节点；企业架构关系不是JOIN。候选证据/审批独立。resolve_mapping 按精确指标/对象/行为/映射 ID（或 query/target 两端对象）返回当轮 Gateway 已核验可披露的映射候选及审批状态，候选口径不是现成SQL。新增模式仅在实际注册Schema支持时使用。物理映射由可信宿主披露策略决定，模型不能在入参开启。',
  inputSchema: {
    ...legacyDef.inputSchema,
    properties: prop
  }
};
const meta = () => ({
  version: model.version,
  extension_revision: enrichment.revision,
  base_sha256: baseHash,
  scope: '业务知识、声明及候选证据；非当前数据库权限、物理JOIN保证或实测数据。'
});
const page = (xs, offset, limit) => ({
  items: xs.slice(offset, offset + limit),
  total: xs.length,
  next_offset: offset + limit < xs.length ? offset + limit : null
});
const specsById = new Map([...enrichment.metric_specs.map(s => [s.metric_id, s]), ...enrichment.process_specs.map(s => [s.flow_id, s]), ...enrichment.scenario_specs.map(s => [s.scenario_id, s]), ...enrichment.rule_specs.map(s => [s.rule_id, s]), ...(enrichment.object_profiles ?? []).map(s => [s.node_id, s])]);
const specMeta = new Map([...specsById].map(([id, spec]) => [id, {
  semantic_spec_sha256: createHash('sha256').update(JSON.stringify(spec)).digest('hex'),
  ...(spec.approval?.status ? {
    approval_status: spec.approval.status
  } : {})
}]));
const short = n => ({
  id: n.id,
  name: n.name,
  kind: n.kind,
  source: n.source,
  ...specMeta.get(n.id),
  ...(n.status ? {
    status: n.status
  } : {}),
  ...(n.evidence ? {
    evidence_status: n.evidence.status,
    evidence_ref: n.evidence.source_ref
  } : {})
});
const norm = s => s.normalize('NFKC').trim().toLowerCase();
const bad = message => {
  throw Error('INVALID_ONTOLOGY_QUERY: ' + message);
};
const int = (x, lo, hi) => Number.isInteger(x) && x >= lo && x <= hi;
const allowed = {
  discover: new Set(['mode', 'query', 'kinds', 'offset', 'limit']),
  context: new Set(['mode', 'query', 'kinds', 'edge_family', 'direction', 'offset', 'limit']),
  typed_path: new Set(['mode', 'query', 'target', 'direction', 'max_hops', 'max_paths'])
};
function validate(a) {
  if (!a || typeof a !== 'object' || Array.isArray(a) || !Object.hasOwn(allowed, a.mode) || typeof a.query !== 'string' || !a.query.trim() || a.query.length > 100) bad('mode/query');
  if (Object.keys(a).some(k => !allowed[a.mode].has(k))) bad('unexpected argument for mode');
  if (a.kinds !== undefined && (!Array.isArray(a.kinds) || !int(a.kinds.length, 1, kinds.length) || new Set(a.kinds).size !== a.kinds.length || a.kinds.some(k => !kinds.includes(k)))) bad('kinds');
  if (a.direction !== undefined && !directions.includes(a.direction)) bad('direction');
  if (a.edge_family !== undefined && !families.includes(a.edge_family)) bad('edge_family');
  for (const [k, lo, hi] of [['offset', 0, 10000], ['limit', 1, 30], ['max_hops', 1, 6], ['max_paths', 1, 5]]) if (a[k] !== undefined && !int(a[k], lo, hi)) bad(k);
  if (a.mode === 'typed_path' && (typeof a.target !== 'string' || !a.target.trim() || a.target.length > 100)) bad('target');
}
function family(e) {
  const a = nodes.get(e.src).kind,
    b = nodes.get(e.dst).kind;
  if (Object.hasOwn(architectureRelations, e.relation)) return 'enterprise_architecture';
  if (a === 'aggregates' && b === 'aggregates' && e.cardinality) return 'object_relation';
  if (a === 'mappings' && e.relation === 'semanticRef') return 'semantic_mapping';
  if (a === 'metrics') return 'metric_dependency';
  if (a === 'flows') return 'process_membership';
  if (a === 'scenarios') return 'scenario_membership';
  if (a === 'behaviors') return 'behavior_dependency';
  if (a === 'rules') return 'rule_dependency';
  if (a === 'reports') return 'report_membership';
  return 'other';
}
const inverse = {
  'ONE_TO_ONE': 'ONE_TO_ONE',
  'ONE_TO_MANY': 'MANY_TO_ONE',
  'MANY_TO_ONE': 'ONE_TO_MANY',
  'MANY_TO_MANY': 'MANY_TO_MANY'
};
function links(id) {
  return adj.get(id).map(e => {
    const dir = e.src === id ? 'out' : 'in',
      next = dir === 'out' ? e.dst : e.src;
    const f = family(e);
    return {
      ...e,
      direction: dir,
      edge_family: f,
      neighbor: short(nodes.get(next)),
      declared_cardinality: e.cardinality ?? null,
      traversal_cardinality: f === 'object_relation' ? dir === 'out' ? e.cardinality : inverse[e.cardinality] ?? null : null,
      join_status: f === 'object_relation' ? 'logical_candidate_not_physical_join' : 'non_join_relationship'
    };
  });
}
export function query(a, policy = {}) {
  if (a?.mode === 'resolve_mapping') return resolveMapping(loadRegistry(), a, policy);
  if (a && ['search', 'relations', 'path'].includes(a.mode)) {
    // Unmodified legacy implementation: same default paging, scores, path and result shape.
    return legacyQuery(a);
  }
  validate(a);
  const off = a.offset ?? 0,
    lim = a.limit ?? 12,
    dir = a.direction ?? 'both';
  const passDirection = x => dir === 'both' || dir === x.direction;
  if (a.mode === 'discover') {
    const q = norm(a.query),
      tokens = q.split(/[\s,，;；、]+/).filter(Boolean);
    const scored = [];
    for (const n of nodes.values()) {
      if (a.kinds && !a.kinds.includes(n.kind)) continue;
      const label = [n.id, n.name].map(norm),
        aliases = enrichment.aliases.filter(x => x.node_id === n.id).flatMap(x => x.terms.map(term => ({
          term: norm(term),
          evidence_status: x.evidence.status
        })));
      const fields = ['description', 'grain', 'scope', 'formula', 'limits', 'before', 'after', 'expression', 'status'].filter(k => typeof n[k] === 'string').map(k => norm(n[k]));
      let score = 0,
        match = null;
      if (label.includes(q)) {
        score = 100;
        match = 'exact_id_or_name';
      } else if (aliases.some(x => x.term === q)) {
        score = 90;
        match = 'registered_alias';
      } else if (label.some(x => x.includes(q))) {
        score = 70;
        match = 'id_or_name_contains';
      } else if (aliases.some(x => x.term.includes(q))) {
        score = 60;
        match = 'alias_contains';
      } else if (aliases.some(x => x.term.length >= 4 && q.includes(x.term))) {
        score = 65 + Math.min(20, Math.max(...aliases.filter(x => x.term.length >= 4 && q.includes(x.term)).map(x => x.term.length)) - 4);
        match = 'registered_alias_in_question';
      } else if (fields.some(x => x.includes(q))) {
        score = 40;
        match = 'text_contains';
      } else if (tokens.length > 1 && tokens.every(t => [...label, ...fields, ...aliases.map(x => x.term)].some(x => x.includes(t)))) {
        score = 25;
        match = 'all_lexical_tokens';
      }
      if (score) scored.push({
        node: short(n),
        match,
        score,
        ...(match.includes('alias') ? {
          alias_evidence: aliases.filter(x => x.term === q || x.term.includes(q) || x.term.length >= 4 && q.includes(x.term))
        } : {})
      });
    }
    scored.sort((a, b) => b.score - a.score || a.node.id.localeCompare(b.node.id));
    return {
      ...meta(),
      search_method: 'lexical_not_vector_or_authorization',
      ...page(scored, off, lim)
    };
  }
  const id = a.query.trim(),
    node = nodes.get(id);
  if (!node) return {
    ...meta(),
    error: 'UNKNOWN_ID',
    hint: '先 discover/search，使用真实返回的精确ID'
  };
  if (a.mode === 'context') {
    const visible = b => {
      try {
        return typeof policy.canDisclosePhysical === 'function' && policy.canDisclosePhysical(b) === true;
      } catch {
        return false;
      }
    };
    const metric = enrichment.metric_specs.find(x => x.metric_id === id);
    const metricMappings = new Set([...(metric?.numerator.mapping_ids ?? []), ...(metric?.denominator?.mapping_ids ?? [])]);
    const candidates = enrichment.physical_bindings.filter(b => [b.mapping_id, b.mapped_node_id].includes(id) || metricMappings.has(b.mapping_id));
    const byId = new Map(enrichment.physical_bindings.map(b => [b.binding_id, b]));
    const relCandidates = enrichment.relationship_bindings.filter(b => {
      const edge = model.edges.find(e => e.id === b.edge_id);
      return edge && (edge.src === id || edge.dst === id);
    });
    const ms = enrichment.metric_specs.find(x => x.metric_id === id),
      ps = enrichment.process_specs.find(x => x.flow_id === id),
      ss = enrichment.scenario_specs.find(x => x.scenario_id === id),
      rs = enrichment.rule_specs.find(x => x.rule_id === id);
    const bindings = candidates.map(b => visible(b) ? {
      ...b,
      disclosure: 'metadata_only_not_query_permission'
    } : {
      binding_id: b.binding_id,
      mapping_id: b.mapping_id,
      mapped_node_id: b.mapped_node_id,
      evidence_status: b.evidence.status,
      disclosure: 'withheld_by_host_policy'
    });
    const rb = relCandidates.map(b => visible(byId.get(b.source_binding_id)) && visible(byId.get(b.target_binding_id)) ? {
      ...b,
      disclosure: 'metadata_only_not_query_permission'
    } : {
      binding_id: b.binding_id,
      edge_id: b.edge_id,
      evidence_status: b.evidence.status,
      disclosure: 'withheld_by_host_policy'
    });
    const es = links(id).filter(x => passDirection(x) && (!a.kinds || a.kinds.includes(x.neighbor.kind)) && (!a.edge_family || x.edge_family === a.edge_family));
    const limited = xs => ({
      items: xs.slice(0, 20),
      total: xs.length,
      truncated: xs.length > 20
    });
    return {
      ...meta(),
      node: {
        ...node,
        ...specMeta.get(id)
      },
      relations: page(es, off, lim),
      enrichment: {
        aliases: enrichment.aliases.find(x => x.node_id === id) ?? null,
        physical_bindings: limited(bindings),
        relationship_bindings: limited(rb),
        metric_spec: ms ?? null,
        process_spec: ps ?? null,
        scenario_spec: ss ?? null,
        rule_spec: rs ?? null,
        object_profile: (enrichment.object_profiles ?? []).find(x => x.node_id === id) ?? null,
        source_hint: (enrichment.source_hints ?? []).find(x => x.node_id === id) ?? null
      },
      evidence_boundary: {
        physical_binding_status: candidates.length ? bindings.some(b => b.disclosure === 'metadata_only_not_query_permission') ? 'structured_metadata_visible' : 'structured_metadata_withheld' : 'no_structured_binding_in_overlay',
        metric_contract_status: ms ? 'supplemented_check_evidence_and_approval' : 'not_supplemented',
        process_contract_status: ps ? 'supplemented_check_evidence_and_approval' : 'not_supplemented',
        missing_is_unknown_not_nonexistence: true
      }
    };
  }
  const target = nodes.get(a.target.trim());
  if (!target) return {
    ...meta(),
    error: 'UNKNOWN_TARGET'
  };
  if (node.kind !== 'aggregates' || target.kind !== 'aggregates') return {
    ...meta(),
    error: 'OBJECT_IDS_REQUIRED',
    hint: '指标/规则/场景是依赖关系，用context，不是物理JOIN路径'
  };
  const maxHops = a.max_hops ?? 4,
    maxPaths = a.max_paths ?? 3,
    paths = [],
    queue = [{
      id,
      seen: new Set([id]),
      edges: []
    }];
  let traversed = 0,
    cutoff = false;
  for (let i = 0; i < queue.length; i++) {
    const p = queue[i];
    if (p.id === target.id) {
      paths.push({
        edges: p.edges,
        hops: p.edges.length,
        status: 'logical_candidate_requires_physical_mapping_cardinality_and_permission'
      });
      if (paths.length >= maxPaths) {
        cutoff = i + 1 < queue.length;
        break;
      }
      continue;
    }
    if (p.edges.length >= maxHops) continue;
    for (const l of links(p.id)) {
      if (l.edge_family !== 'object_relation' || !passDirection(l) || p.seen.has(l.neighbor.id)) continue;
      if (++traversed > 5000) {
        cutoff = true;
        break;
      }
      queue.push({
        id: l.neighbor.id,
        seen: new Set([...p.seen, l.neighbor.id]),
        edges: [...p.edges, l]
      });
    }
    if (cutoff) break;
  }
  return {
    ...meta(),
    start: short(node),
    end: short(target),
    paths,
    max_hops: maxHops,
    search_bounded: true,
    truncated: cutoff,
    ...(paths.length === 0 ? {
      status: 'NO_CANDIDATE_FOUND_IN_SEARCH_BOUND'
    } : {
      status: 'CANDIDATES_ONLY'
    }),
    note: '只沿声明对象关联，允许指定方向；路径不证明流程顺序、归因、可连接物理列、实际基数或授权。选择路径需结合当前业务场景。'
  };
}
