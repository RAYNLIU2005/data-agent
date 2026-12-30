# V3.2 实际注册工具契约（14入口）
当前入口的工具定义来自宿主；不是所有 OpenMetadata 上游原生工具都被注册。实际单轮投影与 Schema 优先，明确业务范围锁定时禁止跨范围搜索。职责和参数如下，避免按旧版提示猜参数。

| 工具 | 调用与返回 |
| --- | --- |
| list_authorized_objects | 可不传参数；已知表传 schema、table；名称未知传 search，可选 schema、limit 1–100、offset。items 为当前授权登记，next_offset 是本页续读；upstream_truncated / counts_complete 必须检查。不是实际列权限证明。 |
| connection_info | {}，执行连接、只读状态及 Gateway SQL profile。remote_unconfirmed 表示实际远端未宣告参考版本；不要求每个简单问题单独调用。 |
| list_schemas | limit、offset；schema_scope 区分授权 schema usage 和含可读表的 schema。 |
| list_tables | 明确 schema（切勿因为默认 ods 就只搜索 ODS）、search、limit、offset；Gateway 当前可读表，空结果不表示未登记；authorization_matches 是另一层登记证据。 |
| describe_table | schema、table、limit、offset、sample_rows=0（只读结构）；必要时 1–5 样本，结构与样本回执分别看。 |
| read_rows | schema、table、columns、filters（AND 等值，null 为 IS NULL）、order_by 升序、limit、offset；明细文本可能裁剪，只读取必要列。 |
| query_sql | sql、parameters；真正的授权只读执行，使用全限定表及绑定参数。columns/rows/row_count/truncated/truncated_cells/request_id、result_shape、sql_profile；row_count 是结果行数，不能代替聚合值。 |
| summarize_ads_daily | 旧广告专用兼容入口，仅当用户实际需求、精确授权范围和真实工具投影匹配时调用，不是通用分析方法。 |
| openmetadata_search_tables | 仅当前测试私聊。指定 schema 搜索表名；增强 Schema 支持省略 schema 时必须有至少2字符 search，以配置数据库为边界跨层发现候选；按 next_offset 翻页，items 有 schema/name/fully_qualified_name。旧 Schema 要求 schema 时仍按旧调用。 |
| openmetadata_describe_table | 仅当前测试私聊，schema、table、limit、offset。目录字段及注释，不保证当前 Gateway 列可读或物理外键真实。 |
| business_ontology | search/relations/path 与 discover/context/typed_path；按真实 schema 调用。声明、映射状态、候选关系不等于物理 JOIN。 |
| skill | {} 目录；name 加载 Skill；reference 只能用该 Skill 允许的引用。 |
| prepare_presentation | {}，按需检查本轮 observation_id、状态、request_id 并加载展示协议。 |
| plan_presentation | 选择 intent、operation、depth，exploration_notes 引用本轮准备过的观察；新增采集后重新 prepare；accepted 仅登记。 |
 
## SQL 执行参考 profile
上传源码的 postgres17-mvp-6 支持单条 SELECT、显式 JOIN、非递归 SELECT CTE、EXISTS/IN/子查询、GROUP BY/HAVING、DISTINCT、COUNT/SUM/AVG/MIN/MAX、aggregate FILTER、CASE/COALESCE/NULLIF、受限类型转换和函数、ORDER BY/LIMIT/OFFSET。
不支持窗口 OVER/ROW_NUMBER/LAG、UNION/INTERSECT/EXCEPT、递归 CTE、EXPLAIN、任意函数、date_trunc/EXTRACT、GROUPING SETS、复合 RowExpr（如 COUNT(DISTINCT (a,b))）。复合去重先按明确键 SELECT DISTINCT，再 COUNT；跨期可用条件聚合、合法预聚合连接或独立同粒度汇总，不强行改范围。非同粒度或非可加结果不能随意客户端合成。以远端 sql_profile 和本轮回执为准。
成功查询的 result_shape=grouped 表示 Gateway 证实顶层分组语法、非混合目录查询；并不代表业务口径正确、数据全量或粒度正确。metadata 表示纯目录查询；mixed 不得作图；unknown 是旧版/未证明。unsupported_sql 是策略未放行，非业务库为空或权限拒绝；修正有明确依据的 SQL，不重试同错误。
 
## 不可用接口
本入口不直接注册原生 search_metadata、semantic_search、get_entity_details、get_entity_lineage、company_context、find_context 等。除非实际工具清单出现，否则不要调用。不得通过本地 Python、其它账户或原生 OpenMetadata 服务绕过网关或测试私聊约束。元数据权限、Gateway 数据权限及本体业务定义是不同证据。
