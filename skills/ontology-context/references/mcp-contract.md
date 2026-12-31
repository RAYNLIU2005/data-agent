# 当前本体 v0.12 / V3.1 兼容查询
工具为 business_ontology。实际注册 Schema 优先。v0.12 原有 mode=search / relations / path：
- search: query=短词/真实节点名或 ID；offset 默认 0，limit 默认 12、最大 30。
- relations: query=精确 ID；返回 node、items、total、next_offset；边附 direction、neighbor；原始 cardinality 是 src→dst。
- path: query=起点精确 ID、target=终点精确 ID；返回 path 或未找到；最多六跳。两端为对象时仅沿对象关系；其他端点的路径可能穿过非 JOIN 关系。不要将分页理解为多条路径。
原接口只接受 mode/query/target/offset/limit，其他字段勿传；search/relations 省略 target。

若 V3.1 runtime 已被真实注册，新增：
| mode | 入参 | 输出 |
| --- | --- | --- |
| discover | query, 可选 kinds（节点类别数组）, offset, limit | items[].node、match、score、alias_evidence、total、next_offset；词法检索，不是向量 |
| context | query=精确 ID，可选 kinds（邻居类别）、edge_family、direction、offset、limit | node、relations.items/total/next_offset、enrichment、evidence_boundary |
| typed_path | query/target=对象精确 ID，可选 direction、max_hops 1–6（默认4）、max_paths 1–5（默认3） | paths[].edges、hops、状态、search_bounded/truncated |
方向 both/out/in 针对当前遍历节点。edge_family 取 object_relation、semantic_mapping、metric_dependency、process_membership、scenario_membership、behavior_dependency、rule_dependency、report_membership、enterprise_architecture、other。
context 关系页仅影响 relations；绑定列表最多返回20项，truncated 为 true 时视为不完整，不能假定剩余值不存在。未知 ID 先定位真实精确 ID；有界路径无结果不等于不存在。声明字段、来源、模型及扩展版本可用于追踪。工具未支持增强模式时用传统模式并结合其他合法证据，不把新增响应字段或物理表映射当成旧工具必有值。

V3.4: kinds 新增 enterprises/domains/goals/capabilities/offerings/applications/value_streams；context 可返回 object_profile 与 source_hint。source_hint 是检索词和所需业务语义，不是授权对象名；metric context 可返回其明确 mapping_ids 对应的受策略保护物理映射。discover 支持较长显式登记别名在问句内匹配，exact ID/名称优先；短词歧义仍应消歧。传统模式增加扩展版本、基础摘要和新增节点证据状态。
