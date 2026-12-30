# resolve_mapping
同 business_ontology，精确 ID，新增 mode=resolve_mapping。示例：
```json
{"mode":"resolve_mapping","query":"ZohoB2BSubmissionCount","dimensions":["formName"],"period":{"start":"2026-11-01","end_exclusive":"2026-12-01"},"timezone":"Asia/Shanghai"}
```
对象关系例：{"mode":"resolve_mapping","query":"Lead","target":"Opportunity","period":{"start":"2026-11-01","end_exclusive":"2026-12-01"}}
只解析相邻对象边；多跳先取 typed_path 再逐边验证。无映射不是不存在，不猜表、字段、值或关联键。候选不能视为正式口径。注册中心版本与原本体版本分别记录。宿主对绑定资产逐项实时 Gateway 校验，模型不得传环境、授权或披露策略；现有专用范围限制照常执行。物理字面值默认隐藏，按当前获准聚合及业务口径确认，不把标签直接作为SQL条件。PLANNING_READY_REVALIDATE_DATA 仍须核验当前数据口径、基数、时态及执行授权；多候选先比较适用性，不能自动选第一项。仅有历史证据不满足业务批准。若维度不支持、时间语义不符或多个事实映射未证，先澄清或分别统计。保留本轮 resolver 观察作为 AnalysisResult semantic_ref，版本变更触发 Insight 复核。
