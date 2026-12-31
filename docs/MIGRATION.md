# 从运行快照到桌面工程

原始提交为 `d9c91303a44fb5499d0c393b0f858291ac0cb816`。本次交付是独立工程。输入为运行环境导出，未对开发仓库、原始 Git 索引或目标机执行写入。

## 五套配置和差异

| 工作区 | 插件 | 技能文件数¹ | 原执行 / 展示时长（分钟） | 保留的行为 |
| --- | --- | ---: | --- | --- |
| market-analyst | dsh-market-analyst | 18 | 20 / 10 | OpenClaw 绑定，市场预载，含 ACE 技能 |
| ace-analyst | dsh-market-analyst-1c0c | 17 | 20 / 20 | binding.json，ACE 领域技能 |
| manufacturing-analyst | dsh-manufacturing-analyst | 16 | 20 / 20 | binding.json，按运行插件身份核验 |
| warehouse-analyst | dsh-warehouse-production | 16 | 10 / 10 | OpenClaw 绑定，数值卡片和环图请求识别 |
| query-agent-test | dsh-desktop-gateway-probe | 16 | 20 / 20 | 保留测试探针、指定对象、独立状态目录和环图请求识别 |

¹ 统计每个工作区的 SKILL.md。共 83 份部署副本，对应 16 份公共源、1 份 ACE 与市场共享源及 1 份市场专用源。ods-postgres 保留为工作区文件，未放入模型可选技能。测试工作区没有生产 ods-guide 和 production-metadata。原始两个可视化 Skill 的 SOURCE.json 保留历史本机路径出处，仅供溯源。实际绘图由 packages/presentation/python.js 定位。

制造工作区的旧 manifest.json 没有有效 app_id，使用其 tool-runtime/profile.js 的标识，在预检和运行时对比 binding.json。应用身份及工具边界不从显示名称推断。升级前仍应以实际宿主配置为准。

## 代码审查顺序

[文件映射](file-map.json) 覆盖全部 94 个旧路径。source 指主要归属。71 个在所有目标上相同，21 个五套都有且存在差异，另外两个只在四套生产插件中存在。旧 source 及 connectors 分别有 144 个文件，通过内容对照后移除重复维护入口。

| 旧路径组 | 实现和验收 |
| --- | --- |
| profile.js、index.js、package.json、cordis.patch.yml | profiles 与 adapters/dsh 的 bindings、index、probe、plugin.json 和模板。T04、T10 对照身份、入口、8 个导出与补丁 |
| chat.js、chat-lifecycle.js、peer-policy.js、team.js、tool-fence.js | chat 装配入口分派到 ingress、conversation、request-context、turn-routing、tool-session、query-execution、skill-session、skill-catalog、output。T03–T06、T10 回放旧/新准入、工具视图和排空 |
| turn-grants.js、expiry-notice.js、bot.mjs | packages/authorization 与 packages/presentation 传同一绝对截止时间。T01–T03 |
| query-skills.js、ods-guide.js | 按配置生成允许引用列表和宿主注入摘要。T05。测试目标省略两个生产模块 |
| analysis-model/presentation-bridge.js、csv-export.js、feedback.js、folded-report.js、native-card.js、report-delivery.js、test-report-renderer 下的 identity.js 和 report.js | 展示桥接、飞书适配与 renderer。T02、T09 覆盖证据、表格、导出和分段失败，外部投递另验 |

## 行为边界

- 收到消息后沿用原 120 秒准入限制。首次可信 relay 到达时确定截止点，五个插件都使用 20 分钟。报告在第 15 分钟建立时只剩 5 分钟。调用和重试均不能续期。绑定本轮的表格导出采用同一截止点，独立 /csv 保留原准入机制。
- 保留单请求超时和宿主更新时的排空上限。达到截止时间后停止新调用、取消本轮信号、阻断迟到内容。网络已接收的请求仍取决于对端取消能力。
- 查询去重与有界重试在 packages/query/query-flow.js，特定广告四列规则在 domains/marketing/ads-scope.js。1.0.1 已清除旧汇总实现，保留原 15 个工具。即使精确触发专用范围，也只能在原权限内取证，缺失汇总时说明限制，禁止用一条明细外推。未擅自增加该工具或放开通用 SQL。
- AnalysisDraft 旧随包 JSON 与运行时的 view、comparison_column 可空约束不同。本次按运行时生成四份公开契约。分析、洞察和状态目录原样沿用，没有数据库迁移。
- 群聊仍按既有话题归属会话，工具调用核对单条消息发送人。未引入新的群聊会话分区。多人同话题并发和真实连接器行为应在目标环境验证。

## 建议的变更分组

以下为审查与后续提交建议。未执行 Git 提交、推送或发布。每组基于上一组，五个目标应作为同一批次构建和切换。

1. `refactor(desktop): 从五套运行副本生成独立插件与技能目录`。统一 packages、adapters、domains、skills、profiles、scripts、根工程文件和入口契约，包含统一的授权与交付截止策略。旧快照应另行只读留档。
2. `test(desktop): 对照快照验证工具、时限、查询证据和交付`。包含 tests 下的行为、身份和宿主回放，保留原技能摘要和工具集合。桌面事务测试归入下一组。
3. `build(desktop): 增加桌面升级、整体回退和候选产物校验`。包含 deployment、tests/desktop.test.mjs、CI 配置及操作文档。构建输出由流水线归档，不进入源码历史。
