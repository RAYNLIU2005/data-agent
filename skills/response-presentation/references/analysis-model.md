# V3.3 AnalysisResult / ReportModel 协议（可选）

适合有多组构成、多个指标、趋势、诊断或场景报告，以及需要结构化洞察和跨渠道统一表达的任务。普通一句查数、旧网关不支持必要绑定图形、严格限定的特殊投影、用户要求使用原文格式时，沿用已有直接正文与图表路径。不得为了模型额外执行无关 SQL。

1. 已取数时调用 prepare_presentation({})，获取真实观察 o1...o20（同轮有效），包括返回列名/行数/形状及 analysis_model.supported。若新增查询观察，重新 prepare。
2. plan_presentation 的可选 analysis_model 是 **草案**，由宿主从同轮捕获结果填入数据。遵循实际工具 Schema。不传 rows、values、request_id、任意图表 JSON 或替代 SQL。选择实际有用的最少 datasets，投影真实列名；未选择的证据不应被声明。所有 findings.refs 使用已选 dataset id、calculation id 或 evidence_refs 的实际观察编号。只有可比且完整返回的真实数据支撑 descriptive finding；模型陈述依然不是因果或自动验证。
3. scope 完整：subject、objective、period、grain、definition；可选 time_window={start,end_exclusive,timezone} 使用已核验 RFC3339 带时区时间边界和 IANA 时区；dimensions/filters 列出业务维度和筛选，不是自动核验；未知用明确的“待核验”说明，不能伪造。source_note 可写依据本轮实际查询确认的来源，宿主将其标识为 Agent 陈述（Gateway 回执不返回完整物理 lineage）。
4. datasets 使用 id、observation_id、title、columns=[{key,label,unit}]，可用 primary_columns 标记最多四个主展示列。普通图引用 label_column、value_column 和 unit。对于 `verified_chart_columns` 同一指标的两列条件聚合，chart 设置 type=bar、value_column 为本期，comparison_column 为基期，view=comparison 或 change。宿主复用真实行，计算差值并检查单位、数据范围和期间。无图传 null。折线要求连续完整，环图要求已验证互斥完整的非负计数分组。
5. kpis 使用 cell={dataset,row,column} 或 calculation 引用，二者取其一。两期对比可另设 baseline 单元格，两个列声明同一单位。calculations 支持 sum、difference、ratio_percent 和 change_percent，分母为零时不得计算百分比。不要输入自造数据值。
6. semantic_refs 可引用同轮业务本体实际节点 {observation_id,node_id,role?}，状态始终声明；role 为业务对象角色而非真实物理 JOIN。findings 需 id/text/status/refs（descriptive/inferred/hypothesis/conflict）。insights 可选 {id,title,finding_ids,interpretation:{status:inferred/hypothesis/unknown,text},impact?,recommendation?:{action,conditions,validation}}；候选洞察不代表已经确认或存储。
7. limitations 列出会影响判断的重要缺失、权限、口径、覆盖、反证等；该路径不同时提交 exploration_notes（把相关内容组织成有状态的发现/候选解释及限制）。即使发生查询失败也可以保留其他合法证据；把相关失败观察加入 evidence_refs，不能隐藏影响结论的失败。
8. plan accepted 后检查返回 analysis_model.chart_count、report_components、marker。只有所有用户要求、核心结论、表格、关键发现、限制与来源均已完整进入草案，且想让宿主从同一模型输出时，最终正文**仅输出** [[analysis-report]]（不加引号、代码围栏或其他文本）。宿主显式识别并生成正文/图表，不能同时再发送第二份正文。该协议只有本轮宿主声明时可用。若草案无法承载必要内容或图表，输出完整普通正文及适用的 dsh-chart；不要输出未知 marker。
9. 任何新观察都使旧计划失效；新增后重新 prepare/plan。plan 成功但尚未 final/发送不能声称交付；persist 状态默认 not_saved，不能声称已创建知识库或复核任务。当前没有模型调用持久化/审批工具。

示例（合成值，仅示范草案引用结构；非真实业务数据）：

```json
{
  "intent": "aggregation_query",
  "operation": "composition",
  "depth": "auto",
  "analysis_model": {
    "title": "本期事件构成",
    "scope": {
      "subject": "事件提交",
      "objective": "查总量和构成",
      "period": "用户明确的分析区间",
      "grain": "事件提交记录",
      "definition": "依据本轮已核验的去重口径",
      "source_note": "依据本次实际查询"
    },
    "answer": "根据本轮已取得的结果填写，不臆造。",
    "datasets": [
      {"id":"groups","observation_id":"o1","title":"按类别构成","columns":[{"key":"category","label":"类别"},{"key":"n","label":"次数","unit":"次"}],"chart":{"type":"bar","label_column":"category","value_column":"n","unit":"次"}}
    ],
    "findings": [],
    "insights": [],
    "limitations": ["说明已知限制"],
    "evidence_refs": ["o1"]
  }
}
```

## V3.7 结构化选择
accepted 后检查 chart_count 和 report_components。零图表示没有结构化图，非零亦非渲染/发送成功。重要或显式要求图缺失时，修正真实草案错误（列投影、同列等；非可画数据不设 chart），不重复取数；若契约限制则评估合法旧正文计数图。非强制结构化任务可采用合法正文替代，不输出 marker；用户明确结构化或两路都无法出图则明确限制并保留表。见 [图表决策与恢复](delivery-decisions.md)。真实宿主回执才决定交付状态。
