import { model, enrichment, baseHash } from './ontology-model.js';
const N = new Map(model.nodes.map(n => [n.id, n])),
  adj = new Map(model.nodes.map(n => [n.id, []]));
for (const e of model.edges) {
  adj.get(e.src).push(e);
  if (e.dst !== e.src) adj.get(e.dst).push(e);
}
export const legacyDef = {
  name: 'business_ontology',
  description: '只读业务本体 v' + model.version + '。search 用中文名、业务词或英文 ID 定位对象；relations 用精确 ID 查看出入关系、基数和来源；path 用 query 和 target 两个 ID 查短路径。search、relations 仅使用 query，忽略额外填写的 target。对象之间的路径仅沿建模的对象关联，可逆向观察，不是实测外键、权限或业务数据。',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['mode', 'query'],
    properties: {
      mode: {
        type: 'string',
        enum: ['search', 'relations', 'path']
      },
      query: {
        type: 'string',
        minLength: 1,
        maxLength: 100
      },
      target: {
        type: 'string',
        description: '仅 path 必填：终点对象的精确 ID。search 和 relations 请省略。',
        maxLength: 100
      },
      offset: {
        type: 'integer',
        minimum: 0,
        maximum: 10000
      },
      limit: {
        type: 'integer',
        minimum: 1,
        maximum: 30
      }
    }
  }
};
const short = n => ({
  id: n.id,
  name: n.name,
  kind: n.kind,
  source: n.source,
  ...(n.evidence ? {
    evidence_status: n.evidence.status,
    evidence_ref: n.evidence.source_ref
  } : {})
});
function page(xs, offset, limit) {
  return {
    items: xs.slice(offset, offset + limit),
    total: xs.length,
    next_offset: offset + limit < xs.length ? offset + limit : null
  };
}
export function legacyQuery(a) {
  if (!a || Object.keys(a).some(k => !Object.hasOwn(legacyDef.inputSchema.properties, k)) || !['search', 'relations', 'path'].includes(a.mode) || typeof a.query !== 'string' || !a.query.trim() || a.query.length > 100 || a.target !== undefined && (typeof a.target !== 'string' || a.target.length > 100)) throw Error('INVALID_ONTOLOGY_QUERY');
  if (a.mode === 'path' && !a.target?.trim()) throw Error('PATH_TARGET_REQUIRED: path 需要 target 对象 ID');
  const off = a.offset ?? 0,
    lim = a.limit ?? 12;
  if (!Number.isInteger(off) || off < 0 || off > 10000 || !Number.isInteger(lim) || lim < 1 || lim > 30) throw Error('INVALID_PAGE');
  const q = a.query.trim().toLowerCase();
  const meta = {
    version: model.version,
    extension_revision: enrichment.revision,
    base_sha256: baseHash,
    scope: '模型定义，不是查询权限或实测数据；路径不证明可直接 JOIN。'
  };
  if (a.mode === 'search') {
    const scored = model.nodes.map(n => {
      const terms = [n.id, n.name].map(s => s.toLowerCase());
      return [terms.includes(q) ? 3 : terms.some(x => x.includes(q)) ? 2 : [n.description, n.grain, n.scope].some(x => typeof x === 'string' && x.toLowerCase().includes(q)) ? 1 : 0, n];
    }).filter(x => x[0]).sort((a, b) => b[0] - a[0] || a[1].id.localeCompare(b[1].id));
    return {
      ...meta,
      ...page(scored.map(x => short(x[1])), off, lim)
    };
  }
  const start = N.get(a.query.trim());
  if (!start) return {
    ...meta,
    error: 'UNKNOWN_ID',
    hint: '先 search 再使用返回的精确 ID'
  };
  const links = id => adj.get(id).map(e => {
    const next = e.src === id ? e.dst : e.src;
    return {
      ...e,
      direction: e.src === id ? 'out' : 'in',
      neighbor: short(N.get(next))
    };
  });
  if (a.mode === 'relations') return {
    ...meta,
    node: start,
    ...page(links(start.id), off, lim)
  };
  const goal = N.get(a.target.trim());
  if (!goal) return {
    ...meta,
    error: 'UNKNOWN_TARGET'
  };
  const onlyObjects = start.kind === 'aggregates' && goal.kind === 'aggregates';
  const queue = [[start.id, []]],
    seen = new Set([start.id]);
  for (let i = 0; i < queue.length; i++) {
    const [id, path] = queue[i];
    if (id === goal.id) return {
      ...meta,
      start: short(start),
      end: short(goal),
      path
    };
    if (path.length >= 6) continue;
    for (const link of links(id)) {
      if (onlyObjects && !link.cardinality) continue;
      const next = link.neighbor.id;
      if (!seen.has(next)) {
        seen.add(next);
        queue.push([next, [...path, link]]);
      }
    }
  }
  return {
    ...meta,
    error: 'NO_MODELED_PATH_WITHIN_6_HOPS'
  };
}
