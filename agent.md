# Data Agent 维护手册 · agent.md

**适用范围**　Data Agent 1.1.0 源码工程全目录。供开发、审查、测试、运维和接手上下文的 Agent 共用。以根目录 AGENTS.md 为发现入口，维护规则只在本文件更新。实际修改记录写入 CHANGELOG.md。前半部分是协作约定，后半部分是工程地图与设计解释。

## 接手任务先做这五件事

1. **确认工作对象。** 检查根 package.json、plugins/analyst、profiles 和 tests 是否齐全。只有 dist、安装包或本机 node_modules 时，先定位同版本源码。核对 HEAD 或原始包版本与最近变更记录，避免把部署副本当开发源。
2. **写清验收条件。** 用一句话写出哪个角色在什么情况下应得到什么结果，再写一个必须拒绝或保持不变的反例。仅做分析、审查时保持只读。
3. **划定写入范围。** 按下表查找权威文件及调用者。并行维护时在任务交接中明确各自负责的路径；同一个契约、白名单或基线由一位维护者汇总。写入前复查当前差异，发现重叠先核对，保留他人修改。
4. **验证行为。** 先跑复现用例，再按 A4 验证。把“未运行”“运行失败”“已通过”分开。仅有安装清单、计划或测试替身时，不能宣称业务已经送达。
5. **交接。** 按 A5 记录变更。给下一位 Agent 留下下方最小交接信息，避免其重复诊断或误改其他模块。已完成的修改与后续建议分开写。

| 接手任务 | 从这里读起 | 重点检查 |
|---|---|---|
| 问数不准、漏源、重复统计 | 第 5.2 节 → skills → knowledge/mapping → query → evidence | 粒度、身份键、范围和真实回执 |
| SQL 报错或重试 | adapters/dsh/query-execution.js → packages/connectors/gateway → packages/query/query-flow.js | 参数、能力、权限、错误分类与有界重试 |
| 改分析师、增加技能 | 第 1、3、7.2 节 → profiles → skills/allowlist.json → scripts/build.mjs | 分发范围、可选目录、预载与身份 |
| 消息串会话、授权失效 | 第 4、5 节 → adapters/dsh → packages/authorization | 主体、会话、轮次、截止点及资源释放 |
| 卡片或附件错误 | 第 2.3、5 节 → output.js → 对应飞书输出路径 | 证据、目标、重复投递和真实回执 |
| 装不上、升级或回滚 | [A7 部署步骤](#a7-部署到-dsh-desktop) → 第 6 节 → deployment/desktop → tests/suite.test.mjs | 旧版识别、事务、启用顺序和现场保护 |

### 最小交接信息

```text
任务与验收条件 =
基线版本或提交、已有本地变更 =
已修改的权威文件与影响的插件 =
保持不变的契约、权限和业务口径 =
CI/CD 影响与依据（见 A6） =
验证命令、结果与脱敏证据位置 =
尚未验证的事项、下一步和回退入口 =
```

## A. 所有维护者共同遵守

### 工程单元

Plugin（`plugins/`）是 DSH 接入、注册及部署单元；Package（`packages/`）是公共业务能力维护单元；Skill（`skills/`、`domains/`）是专业能力维护单元；Analyst Profile（`profiles/`）是业务装配单元；DSH Profile 是宿主拥有的运行配置；Deployment（`deployment/`）是目标环境、依赖、事务与回滚管理单元；Dist（`dist/`）只存生成产物。禁止提交 node_modules、散落的运行目录或重复维护公共代码。新增分析师遵循 `docs/ADD-NEW-ANALYST.md`。插件变更验证声明、注册、宿主兼容性、依赖、构建和部署；保留旧回归与身份边界。

### A1. 动手前先确定影响面

1. 阅读 README.md、CHANGELOG.md 最近记录和涉及的模块。涉及迁移或部署时先读 docs/DESKTOP-INSTALLATION.md、docs/UPGRADE-AND-ROLLBACK.md，追溯旧版再读 docs/MIGRATION.md、docs/DESKTOP.md。文档与代码不一致时，检查真实注册清单、运行配置和测试，记录差异。
2. 在 Git 仓库内先看 `git status --short`、`git diff` 和 `git diff --cached`。解压目录无 Git 时保留原包或源码副本。保护已有工作，禁止用清空工作树、覆盖配置或重置历史的方式消除冲突。
3. 写下本次目标、影响的插件、预期保持的行为、可能失败的路径和验证方法。沿调用链查找直接导入、动态加载、资源路径、工具 Schema、Skills、测试和部署清单。共享模块默认影响五套插件。
4. 修复缺陷先补能复现的测试。按同一业务目的组织修改，避免顺带改名、全库格式化、引入无关依赖。遇到与需求无关的既有问题，单独记录。

### A2. 在正确的位置修改

| 变更 | 唯一维护位置与检查 |
| --- | --- |
| 插件身份、预设、能力开关 | `profiles/<工作区>/profile.json` 与 plugins/analyst、adapters/dsh。保留插件名、状态目录、绑定来源、预载与测试环境差异 |
| 飞书事件、工具、消息 | adapters/dsh、adapters/mcp、adapters/feishu。chat.js 只做装配，新增逻辑放到对应职责模块 |
| 数据与授权 | packages/authorization、query、connectors、knowledge、evidence。公共模块不得反向依赖 adapters 或某个分析师实例 |
| 分析与展示 | packages/contracts、analysis-model、presentation。改契约后执行 `node packages/contracts/export-schemas.js`，检查四份 Schema 和旧数据兼容性 |
| 公共与领域技能 | skills、skills/allowlist.json、domains、profiles。区分已分发、模型可选、宿主预载。禁止扩大引用路径或复制整套工作区 |
| 构建、升级、恢复 | scripts 和 deployment/desktop。dist 由 npm run build 生成，不直接编辑。保留旧版本文件索引支持升级与回退 |

### A3. 必须保持的行为

- 默认宿主为 DSH Desktop。保留市场、ACE、制造、仓库和测试五套独立插件与现有八个公开导出。各自的会话、授权、查询证据、缓存、附件和交付目标彼此隔离。测试插件不得加载生产元数据模块或生产 ODS 注入逻辑。
- 单轮执行授权只由 packages/authorization/turn-grants.js 定义。定时自动分析须经独立开关、确认消息与身份复核，授权绑定专属会话和一次性输入，按运行开始计时且不超过 20 分钟。消息准入最长 120 秒，首次可信 relay 开始计时，五套均为 20 分钟。重试、作图和本轮 CSV 共用原截止点，不能续期。超时、取消或身份失效后禁止新查询和迟到结果交付。独立 /csv 和外部请求各有自己的限制。
- 保留原身份、租户、会话、群聊提及、发送人、工具围栏和逐次 Gateway 校验。新增或放宽权限须有明确需求、最小授权范围和拒绝测试。禁止绕过网关直连生产数据。任何密钥、原始对话、敏感 SQL 参数及真实业务行不得进入日志、夹具或提交。
- 图表、表格和附件必须使用同轮、同口径、可披露的回执。截断、缺权、口径缺失须明确说明，禁止把样本当全量、把未知当零或混加不同币种。区分生成、发送和确认送达，重复消息不得重复发送。
- ads-summary.js 与 summarize_ads_daily 已退役。不得恢复旧工具、提示或兼容分支。保留 sample-scope.js 对单条四列样例的表、字段和日期检查。普通查询沿用已有授权。删除模块时同步检查源码、Skill 指引、工具目录、展示、测试和五套产物。历史迁移索引和回退摘要保留原名。
- 禁止为让测试通过而跳过断言、泛化白名单或重写旧安装基线。tests/baseline.json 中确需调整的预期逐项审查，记录路径、理由和影响。deployment/desktop/original.json 仅用于识别原始安装。

### A4. 验证与放行

在工程根目录运行。使用 Node.js 24、npm、Python 3。首次准备或锁文件变动后运行第一条命令。

```sh
npm ci --offline --ignore-scripts --no-audit --no-fund
npm run verify
```

- 代码、配置、依赖、Skills 或构建行为变更均执行完整 verify。先跑受影响的专项测试可缩短反馈时间。只修改文档时至少检查链接、示例命令、记录和差异。
- 授权或生命周期变更覆盖到期前 1 毫秒、到期整点、重放、换用户、取消和跨轮。工具变更核对五套注册、可见和调用集合。渲染变更另跑 `npm run verify:render`，记录字体与 Python 环境。
- 迁移变更可用 `SNAPSHOT_DIR=/可信快照绝对路径 npm run verify` 对照旧版。该命令执行快照代码。部署变更必须在临时目录演练正常升级、外部修改拒绝、中断恢复和整体回退。发布候选包需两次构建对比 dist/SHA256SUMS，再解压到新目录复验。
- 失败时查明原因，修复后重跑。未能完成的验证明确标记原因、残余风险和复验办法。离线测试不能证明真实飞书送达或生产环境可用。
- 修改代码本身不授权提交、推送、合并、操作真实桌面或发送外部消息。发布须有明确授权，按 docs/DESKTOP-INSTALLATION.md 与 docs/UPGRADE-AND-ROLLBACK.md 先预检、停机、备份、整体更新再校验。出现错绑、越权、串数据或重复投递时暂停接入并按手册回退。

### A5. 修改记录是交付的一部分

每次有效修改在 CHANGELOG.md 的“未发布”下新增一条，保留已有历史，按需填入下列字段。版本发布时将对应条目归入实际版本，检查 package.json 和 package-lock.json 一致。版本号、提交号和验收结果只能填写真实值。维护规则变化时同步更新本文件。

```md
### YYYY-MM-DD · 类型 · 简短标题
- 维护者与依据：执行者、需求或问题编号（如有）
- 原因与范围：原行为、受影响插件和模块
- 实际改动：关键路径、行为变化及保持不变的约束
- CI/CD 影响依 A6 说明，流程不变时简述依据
- 风险与兼容：权限、接口、配置、旧数据或依赖影响
- 验证：运行命令、结果、证据路径、未验证项
- 回退：可恢复版本、备份或具体撤销范围
```

结束前重新查看差异和未跟踪文件，确认未带入凭据或临时产物。回复维护者时概括实际行为变化、验证结果、风险与回退位置。


### A6. CI/CD 效率与变更说明

每次改动先沿“文件 → 命令 → 作业 → 产物 → 部署目标”检查影响。优先缩短首次有效反馈和交付时间，同时保留 A4 的验证、权限隔离与回退能力。无需为无关任务改写流水线。

**当前基线**　以 [.gitlab-ci.yml](.gitlab-ci.yml)、[package.json](package.json) 和 [发布脚本](scripts/release-zip.py) 为准。配置描述可执行的流程。是否实际触发、通过或部署，分别查对应提交的流水线、作业日志和部署记录。

| 环节 | 当前行为 | 优化时应检查 |
| --- | --- | --- |
| CI 验证 | `verify` 阶段的 `portable_release` 离线安装依赖，执行 `npm run verify`，其中已包含插件构建、测试和工程检查 | 先用受影响的测试快速定位失败。新增步骤前展开 npm 调用链，避免重复构建。并行作业隔离写目录，依赖生成物的测试等构建完成后再跑 |
| 打包交付 | 同一作业再次执行 `npm run build:plugins`，比较两次清单，校验 dist 和发布包，产物保留 7 天 | 保留两次独立构建的可复现性检查。缓存依赖时区分锁文件、系统、架构和工具版本，验证冷缓存下的离线安装。不得复用第一次的构建输出冒充第二次结果 |
| 宿主验收 | `host` 阶段的 `macos_arm64_desktop` 手动触发，在 macOS ARM64 重建并运行 `scripts/verify-macos.sh` | 人工等待和执行时间分开统计。复用跨平台产物前验证平台兼容性与校验值，保留真实宿主检查和报告 |
| CD 部署 | 上述配置未定义自动生产部署。DSH Desktop 的安装、升级、启用与回退由独立命令管理 | 在授权环境优先复用同一提交已验收的制品，核对版本、摘要、目标和备份。先预检，再变更和验收。同一目标串行操作，失败时停止扩散，按事务记录恢复或回退。首次安装不自动启用业务机器人 |

**怎样证明提效**

1. 从日志找耗时最长且影响完成时间的步骤。CI 记录排队、首次有效反馈、验证完成耗时和 Runner 总分钟数。CD 分开记录制品就绪至获准部署的等待时间、部署开始至健康验收的耗时，以及失败和恢复情况。
2. 对照同类变更、相同 Runner 规格、缓存状态与验证范围，给出前后样本数、中位数和证据链接。单次结果只作观察。没有数据写“未测”并提供复测方法。并行后耗时下降但资源消耗上升时说明取舍。
3. 调整触发或跳过规则时，逐项验证纯文档、业务代码、共享模块、混合修改和发布场景。检查应运行与应跳过的作业，覆盖失败阻断和回退。无法确定影响范围时执行完整验证。文档可能进入发布包，不能仅凭扩展名跳过打包校验。

**何时必须说明**　每次交接都写明影响及依据。若触发条件、阶段、依赖顺序、脚本、运行环境、缓存、验证范围、制品交付方式、审批、部署或回退发生变化，即使没有修改 YAML，也须在 CHANGELOG 和提交评审说明中填写下表内容。涉及当前基线变化时同步修订本节。流程不变时一句话说明即可。

```text
CI/CD 影响与原因 = 原流程 → 新流程，涉及的作业、命令和目标
触发与交付 = 哪些场景运行或跳过，产物和下游如何变化
效率证据 = 前后耗时、资源、样本与日志，未测项及复测方法
质量与回退 = 保留的检查、失败如何阻断、恢复步骤及验证结果
```

### A7. 部署到 DSH Desktop

涉及定时提醒、自动报告或 DSH 升级时，先读[定时任务与升级验收](docs/SCHEDULED-TASKS.md)。入口为 adapters/dsh/scheduling.js，持久化与调度在 packages/scheduling/，供数工具在 scripts/scheduled-report.mjs。定时自动分析见 adapters/dsh/scheduled-analyst.js，身份复核见 adapters/feishu/scheduled-identity.js。原生调度、自动分析和两类管理与提醒卡片默认关闭，启用与回退前按上述手册检查时钟预设、宿主任务和数据库备份。交接需区分任务确认、授权供数、实际投递和用户主动执行。

从源码交付到测试机器人，按下列顺序操作。示例仅选择 `query-agent-test` 及必要共享包。推送到 GitHub 的 `dev` 分支不会自动更新工作站。只改文档无需重装。

**1. 确认部署对象与版本**

在目标 Mac 上核对授权范围、当前运行入口、目标用户、提交和上一次可用版本。若 `cordis.patch.yml` 指向 `~/.data-agent/source-runtime/` 等源码目录，先确认挂载和切换方案。下列命令管理安装包，不能证明源码挂载已更新。不要直接覆盖 Patch 或将旧版 `deploy:*` 与 `desktop:*` 混用。

适用环境为 macOS ARM64、DSH Desktop 0.4.0-rc.2 和 Node.js 24。首次使用先打开 Desktop 初始化 Profile，再完整退出。已有环境先备份 Profile、受管清单和私有配置，暂停入口并等待在途请求结束。以下命令默认使用当前用户的 HOME；隔离演练时，所有桌面管理命令统一追加 `--home /绝对路径`，启动 Desktop 时使用同一隔离 HOME。

在已检出目标提交的干净源码根目录运行。先检查工作区，确认提交与交付记录一致后再构建。离线安装依赖需要可用缓存。使用已验证的插件发行包时，从包根目录的 `npm run doctor` 开始，不重新构建。

```sh
git status --short
git rev-parse HEAD
npm ci --offline --ignore-scripts --no-audit --no-fund
npm run verify
npm run doctor -- --analyst query-agent-test
npm run desktop:status -- --analyst query-agent-test
```

检查 `profileInitialized`、宿主兼容性和目标分析师的 `installed`、`managed`、`registered`。有 `pending` 先处理未完成事务。遇到未知同名包、文件漂移或指向错误的 Profile 时保留现场，先比对来源。任一步失败即停止后续写入。

**2. 首次安装与已有安装升级，二选一**

每组第一行只预览。核对目标、共享依赖和变动清单，获得目标环境部署授权并确认 Desktop 完全退出后才执行第二行。`--desktop-stopped` 是停机确认，不会替你关闭应用。

首次安装默认不启用业务机器人。

```sh
npm run desktop:install -- --analyst query-agent-test
npm run desktop:install -- --analyst query-agent-test --apply --desktop-stopped
```

已有受管安装使用升级路径。核对升级前后的加载名单，保留有效配置，已启用且配置有效时直接进入第 4 步。

```sh
npm run desktop:upgrade -- --analyst query-agent-test
npm run desktop:upgrade -- --analyst query-agent-test --apply --desktop-stopped
```

**3. 配置与启用**

首次安装会在缺少绑定时生成模板。按[桌面安装说明](docs/DESKTOP-INSTALLATION.md)准备受控目录中的 binding.json，设置正确的 tenantKey。将飞书、Gateway、OpenMetadata 凭据分别放入 `~/.dsh/data-agent/environments/query-agent-test/secrets/` 下的 `feishu`、`execution`、`openmetadata`，权限设为 600。测试机使用本地 Gateway 时另用 `execution-local`。严禁把凭据写入仓库、命令参数或交接记录。

以下示例从私有文件导入绑定。已有正确绑定可跳过导入。若需修改已启用实例的绑定，应先用 `npm run desktop:disable -- --analyst query-agent-test` 预览，确认后追加 `--apply --desktop-stopped` 执行，再配置并重新启用。启用前确认同一机器人身份没有在另一台机器运行。

```sh
npm run desktop:configure -- --analyst query-agent-test --from "$HOME/private/binding.json"
npm run desktop:configure -- --analyst query-agent-test --from "$HOME/private/binding.json" --apply --desktop-stopped
npm run desktop:enable -- --analyst query-agent-test
npm run desktop:enable -- --analyst query-agent-test --apply --desktop-stopped
```

#### 3.1 启用定时自动分析并排查创建失败

收到「自动分析未启用或当前任务不是原生任务，请检查配置后新建。」时，插件在创建草稿前就已拒绝，本次没有执行 SQL。先看你发的是新建还是修改指令。

- **新建**　按下方步骤检查当前机器人所在的 Desktop 进程。启用插件不会自动启用定时分析。
- **修改旧任务**　先发 `详情 编号`。标为「本地」的任务在修改时保留原调度方式，即使开关已经打开也不能直接转成自动分析。先暂停旧任务，再在原私聊或原群话题新建并确认。验收通过后再决定是否删除旧任务。
- **没有看到这句话，看到「原生调度服务或隔离时钟预设不可用」**　优先检查 DSH Schedule 服务和时钟预设是否配置。

**选择机器人和时钟预设**

| Desktop 进程环境变量 | 取值 |
|---|---|
| `DATA_AGENT_NATIVE_SCHEDULE` | 开启原生调度的机器人 Profile ID |
| `DATA_AGENT_SCHEDULE_ANALYSIS` | 与上一项完全相同的 Profile ID |
| `DATA_AGENT_CLOCK_PRESET` | 已注册、已验证无工具且不注入业务凭据的时钟预设 ID |

前两项按单个 ID 精确比较，不接受 `true`、`1`、应用 ID、中文名或逗号分隔列表。同一进程一次只能给一个机器人同时打开这两个开关。第三项与前两项不同，不能填写有数据工具的分析师主预设。无需开启 `DATA_AGENT_MANAGEMENT_CARDS` 或 `DATA_AGENT_SCHEDULE_CARDS`。

| 飞书机器人 | Profile ID | 随插件声明的无工具方法复核预设，供现场核验 |
|---|---|---|
| 问数智能体测试 | `query-agent-test` | `warehouse-test-method-only` |
| 市场分析师 | `market-analyst` | `market-method-only` |
| 市场分析师 · ACE | `ace-analyst` | `market-1c0c-method-only` |
| 制造中心数据分析师 | `manufacturing-analyst` | `manufacturing-analyst-method-only` |
| 数仓数据分析师 | `warehouse-analyst` | `warehouse-method-only` |

仓库没有专用时钟预设。表中候选来自各 Profile 的 `methodPreset`，模板通过 `peer-policy` 限制工具。使用前在隔离 Desktop 检查实际加载的预设、工具列表为空且没有业务凭据，确认只接收时钟信号。若现场已有通过验证的专用预设，优先使用它。插件仅判断名称非空，无法证明该预设存在或隔离有效。

**macOS 单次启动示例**

先完成上面的安装和启用，等待在途请求结束后用 ⌘Q 完全退出 Desktop。以下命令假设已验证测试机器人的候选预设，使用默认安装路径和当前用户 HOME。换机器人时同时修改 `profile` 和 `clock`。直接从同一终端启动，保留窗口。

```sh
profile=query-agent-test
clock=warehouse-test-method-only
env DATA_AGENT_NATIVE_SCHEDULE="$profile" \
    DATA_AGENT_SCHEDULE_ANALYSIS="$profile" \
    DATA_AGENT_CLOCK_PRESET="$clock" \
    "/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness"
```

这是单次进程配置。修改终端变量不能更新已运行的 Desktop，从 Dock 重新打开也不能依赖这次设置。需要长期运行时，把三项写入实际负责启动 Desktop 的启动器环境，并完整重启。不要写入 `binding.json`、凭据文件或飞书消息。已安装支持该功能的版本时，只改启动配置无需重新构建。

**验证本次启动**

在另一个终端的工程根目录运行，替换第一行的 Profile ID。命令只读取当前用户的状态快照。

```sh
profile=query-agent-test
node --input-type=module - "$profile" <<'NODE'
import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
const id = process.argv[2];
const profile = JSON.parse(readFileSync(join('profiles', id, 'profile.json'), 'utf8'));
const file = join(homedir(), '.local', 'state', profile.state, 'schedule.json');
console.log(file, statSync(file).mtime.toISOString());
console.log(JSON.parse(readFileSync(file, 'utf8')));
NODE
```

| 快照或现象 | 排查动作 |
|---|---|
| 文件不存在、时间早于本次启动或只有错误状态 | 核对运行账号、HOME、实际加载的插件及启动日志。后续错误会覆盖启动快照 |
| 顶层 `native` 为 false | 检查原生调度变量与当前 Profile ID，排除旧进程仍在运行 |
| `capabilities.native` 为 false | 核对 RC2 的 Schedule 服务是否提供 create、view、edit、history |
| `capabilities.sessionController` 为 false | 核对 Desktop 会话服务是否提供 create、resolveAgent |
| `capabilities.transport` 为 false | 检查 IM 服务的 chat 和 send |
| 上述均为 true，`analysisEnabled` 仍为 false | 核对自动分析变量、时钟预设非空、插件是否提供 appSecret 读取函数，以及 ctx.im.bot 是否可用。旧版本缺字段时先核对安装版本 |
| `analysisEnabled` 为 true 仍被拒绝 | 确认状态文件属于收到消息的机器人，检查是否在修改本地任务。启动快照不代表服务始终在线，创建时还会实时检查 |

在测试机器人绑定的私聊发送 `每天 09:00 自动分析 昨日订单量，按渠道汇总`。看到「自动分析（到点查数并发送）」预览后，10 分钟内回复 `确认 编号`，再用 `详情 编号` 检查「DSH 原生 · 已同步」。在授权测试群中需在原话题 @ 对应机器人。到点后用 `历史 编号` 和实际卡片核对，开关通过不代表飞书、模型和数据权限已经联通。飞书权限、原确认消息的审计影响及停用步骤见[定时任务与升级验收](docs/SCHEDULED-TASKS.md)。

**4. 验证部署是否生效**

```sh
npm run desktop:verify -- --analyst query-agent-test
npm run desktop:status -- --analyst query-agent-test
```

- **静态验证**　检查目标分析师本身已安装、受管、配置正确并在加载名单中，依赖解析成功，无完整性错误或未完成事务。记录提交 SHA、制品摘要、版本、目标和事务标识。同版本重建时不能只看版本号。
- **启动验证**　如已按 3.1 启动，保留该进程。其他情况重新打开 Desktop，查看启动日志、实际加载路径和连接器身份。`loaded: not-checked` 代表 CLI 尚未确认加载。核实运行入口确实指向本次交付版本。
- **业务验收**　在已授权测试会话用新消息复核一项有独立基准的只读统计，沿同一 trace_id 核对查询回执、数值、单位、两位小数和飞书送达。另测只覆盖单平台时是否明确限制。没有联调条件时在交接中标注未验证，不宣称上线成功。

**5. 故障恢复与回退**

先暂停入口、保存脱敏诊断信息并退出 Desktop。按[升级与回退说明](docs/UPGRADE-AND-ROLLBACK.md)选择一条路径。两个命令均作用于当前 HOME 的套件事务，不能用分析师参数限定回退范围。先预览，再核对事务和备份。

- **中断且存在 pending**　先运行 `npm run desktop:recover`，核实后执行 `npm run desktop:recover -- --apply --desktop-stopped`。
- **最近一次成功事务需要撤销**　先运行 `npm run desktop:rollback`，核实后执行 `npm run desktop:rollback -- --apply --desktop-stopped`。若最近一次是启用或配置，撤销它并不会自动撤销更早的升级。

完成后对照变更前的预期状态复查。需要保持启用的实例重新执行第 4 步；已恢复到未安装或禁用状态时，确认无意外加载。遇到活动锁、备份损坏或并发修改时停止写入并保留现场。

## 6. 本机飞书消息追踪

### 路径定位

| 位置 | 默认路径与定位方法 |
| --- | --- |
| 工程源码 | 在包含本文件和 `profiles/` 的 `data-agent` 根目录运行。`profiles/<分析师 ID>/profile.json` 提供 `owner`、`appId`、`plugin`、`state`、`output`。 |
| 插件运行状态 | `~/.local/state/<state>/`。测试分析师 `query-agent-test` 对应 `dsh-desktop-gateway`，安装包名是 `dsh-desktop-gateway-probe`。测试和生产入口分别以桌面进程用户的 home 解析状态目录。 |
| DSH Profile 与安装包 | `<DSH_HOME>/profiles/desktop/`，默认 `DSH_HOME` 为 `~/.dsh`。`package.json` 的 `dsh.profile.bundles` 是配置的加载名单。分析师包位于 `node_modules/<plugin>/`，宿主 IM 代码位于 `node_modules/@deepseek-ai/dsh-im/`。 |
| DSH 消息与派发结果 | `<DSH_HOME>/storages/im_messages.json` 的 `tables.messages` 提供入站、出站、`dispatch` 和 `outcome`。命令可能被 `handled` 或 `ignored`，两种情况都可能没有 DSH 投递记录。 |
| DSH 会话与投递记录 | `<DSH_HOME>/storages/im_sessions.json`，从 `tables.deliveries` 定位消息、从 `tables.sessions` 检查当前会话登记。`/new` 后旧轮次可能属于已退役的会话。 |
| DSH 轮次日志 | `<DSH_HOME>/sessions/<工作区目录>/<会话 ID>/session.v4.jsonl.zstd`。工作区目录名由宿主生成，按会话 ID 找文件。其他宿主版本的布局和格式以现场为准。 |

源码、宿主 Profile、插件状态目录和会话存储可能来自不同目录。复现前确认是同一台机器、同一个桌面进程用户和同一个分析师。以下命令只读本机。贴日志时使用筛选后的状态、时间和错误码，避免复制私聊原文、完整存储文件、异常正文、SQL 或凭据。

### 按同一请求检查证据

1. 从 `query-trace.jsonl` 的 `feishu_ingress` 或 Gateway 回执的 `request_id` 定位本次请求的 `trace_id`。`ack.json` 的 `confirmed` 表示收件提示已发送，其记录没有 `trace_id`，只能辅助核对时间。`chat-in.json` 的 `delivered` 表示已交给宿主会话。状态文件各自只保存最近一次写入，必须用同一 `trace_id` 核对最终回复。历史请求可查 `query-trace.jsonl.1`。只看到入站时，先查 `im_messages` 的派发结果，再判断是否进入了轮次。
2. 对照持久化投递里的原消息与 `trace_id`，用投递 ID 定位会话日志中的 `im/relay` 输入。先看 `user/message`，生成开头就报错时也要查 `agent/inbox/spliced`。按轮次核对 `turn/start`、`assistant/message`、`turn/end`、结束原因和错误码。DSH 界面上看见的内容要关联到原飞书 relay，模型成功要以该轮日志为准。
3. 检查会话 `output` 和默认 `chat`。在飞书普通群聊的首条问题上，原始 `trigger` 保留主群消息，会话默认 `chat` 可以是由该消息开出的子话题。此时核对目标话题的 `parent` 和 `rootMessage` 分别指向原群与原消息。查**实际已安装版本**的 `dsh-im/src/activity.ts`、`outputs.ts`、`index.ts`、`sessions.ts`，确认宿主怎样产生 `im/activity`、查找已注册输出器和解析聊天。宿主未能解析目标时，输出器的 `begin` 不会运行。源码侧从 [ingress.js](adapters/dsh/ingress.js) 追到 [output.js](adapters/dsh/output.js) 的 `mountOutput()`，检查 `trigger`、`outputRequests`、本轮截止点和 `begin/end`。
4. 若进入输出器但未发送，沿 [publishBound](adapters/feishu/renderer/index.js) 和 [publishReport](adapters/feishu/renderer/report.js) 检查绑定、截止时间、渲染、`io.send` 和回执。`presentation-reply.json` 是部分展示分支的辅助记录。最终以同一 `trace_id` 的 `chat-reply.json` 和 `feishu_send` 为准，同时核对 `turn_status`，区分正常答案与错误提示已送达。遇到 `uncertain` 或 `partial` 先核对原发送回执，避免重复发消息。
5. 修复后用原绑定的测试机器人发一条**新私聊**，例如「请只回复：联调成功」。这个场景无需 SQL，可独立验证从入站、模型生成到飞书回传的链路。

### 通用只读脚本

使用 Node.js 24。在工程根目录执行下面整段。默认查 `query-agent-test` 的最近一次入站。查历史消息时设置 `DATA_AGENT_TRACE_ID`，只有 Gateway 回执时设置 `DATA_AGENT_REQUEST_ID`。两者选其一。目录布局不同可按需设置 `DATA_AGENT_ROOT`、`DATA_AGENT_DSH_HOME`、`DATA_AGENT_DSH_PROFILE`、`DATA_AGENT_STATE_DIR`、`DATA_AGENT_STORAGE_DIR`、`DATA_AGENT_SESSIONS_DIR`。用 `DATA_AGENT_SESSION_LOG` 指定已知的轮次日志，仍按投递 ID 关联轮次。脚本适用于 0.4.0-rc.2 的存储结构。

```sh
node --input-type=module - <<'JS'
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { createInterface } from 'node:readline';
import { createZstdDecompress } from 'node:zlib';

const env = process.env;
const analyst = env.DATA_AGENT_ANALYST || 'query-agent-test';
const requestedTrace = env.DATA_AGENT_TRACE_ID;
const requestedRequest = env.DATA_AGENT_REQUEST_ID;
const validId = /^[a-f0-9]{32}$/;
if (!/^[a-z][a-z0-9-]*$/.test(analyst)) throw Error('无效的分析师 ID');
if (requestedTrace && requestedRequest) throw Error('只指定一个请求标识');
if ([requestedTrace, requestedRequest].some(id => id && !validId.test(id))) throw Error('请求标识须为 32 位小写十六进制');
const root = env.DATA_AGENT_ROOT || process.cwd();
const dsh = env.DATA_AGENT_DSH_HOME || env.DSH_HOME || join(homedir(), '.dsh');
const desktop = env.DATA_AGENT_DSH_PROFILE || join(dsh, 'profiles', 'desktop');
const storage = env.DATA_AGENT_STORAGE_DIR || join(dsh, 'storages');
const sessions = env.DATA_AGENT_SESSIONS_DIR || join(dsh, 'sessions');
function read(path) {
  if (!existsSync(path)) return;
  try { return JSON.parse(readFileSync(path, 'utf8')); }
  catch { throw Error(`无法读取或解析 ${basename(path)}`); }
}
const emit = (record, fields) => console.log(JSON.stringify({ record, ...fields }));
const hash = text => createHash('sha256').update(text).digest('hex');
const pick = (data, keys) => Object.fromEntries(keys.filter(key => data?.[key] !== undefined).map(key => [key, data[key]]));
const codes = x => typeof x === 'string' && /^[A-Z0-9_-]{1,80}$/.test(x) ? x : undefined;
async function* records(input, name) {
  let skipped = 0;
  for await (const line of createInterface({input, crlfDelay: Infinity})) {
    if (!line.trim()) continue;
    let row;
    try { row = JSON.parse(line); } catch { skipped++; continue; }
    if (!row || typeof row !== 'object' || Array.isArray(row)) { skipped++; continue; }
    yield row;
  }
  if (skipped) emit('unreadable-lines', {file: name, count: skipped});
}

const profile = read(join(root, 'profiles', analyst, 'profile.json'));
if (!profile) throw Error('Analyst Profile 未找到，请检查工程目录和分析师 ID');
const state = env.DATA_AGENT_STATE_DIR || join(homedir(), '.local', 'state', profile.state);
const installedIm = join(desktop, 'node_modules', '@deepseek-ai', 'dsh-im');
const bundles = read(join(desktop, 'package.json'))?.dsh?.profile?.bundles;
emit('paths', {root, desktop, state, storage, sessions, installedIm});
emit('versions', {
  analyst, listedBundle: bundles?.includes(profile.plugin),
  installedPlugin: read(join(desktop, 'node_modules', profile.plugin, 'package.json'))?.version,
  im: read(join(installedIm, 'package.json'))?.version
});
const stages = [];
for (const name of ['query-trace.jsonl.1', 'query-trace.jsonl']) {
  const path = join(state, name);
  if (!existsSync(path)) continue;
  for await (const row of records(createReadStream(path), name)) {
    if (validId.test(row.trace_id ?? '')) stages.push(row);
  }
}
const traceId = requestedTrace || (requestedRequest
  ? stages.findLast(row => row.request_id === requestedRequest)?.trace_id
  : stages.findLast(row => row.stage === 'feishu_ingress')?.trace_id || read(join(state, 'chat-in.json'))?.trace_id);
if (!validId.test(traceId ?? '')) throw Error('未找到有效 trace_id，请核对分析师、状态目录和日志保留期');
emit('trace', {trace_id: traceId});
for (const name of ['host', 'ack', 'effort', 'chat-in', 'gateway', 'presentation-reply', 'chat-reply']) {
  const mark = read(join(state, `${name}.json`));
  if (!mark) continue;
  const match = mark.trace_id ? mark.trace_id === traceId : undefined;
  emit(name, {
    relevant: match ?? '只供时间对照',
    ...pick(mark, match === false ? ['time'] : ['time', 'kind', 'status', 'turn', 'turn_status', 'confirmed', 'pages', 'applied_level', 'http_status', 'request_id']),
    code: match !== false ? codes(mark.code || mark.error_code) : undefined
  });
}
for (const row of stages) {
  if (row.trace_id === traceId) emit('stage', pick(row, ['stage', 'status', 'code', 'http_status', 'request_id', 'tool_name', 'turn', 'started_at', 'ended_at']));
}

function matchesTrace(trigger) {
  if (trigger?.chat?.bot !== `lark:${profile.appId}`) return false;
  const chat = trigger.referrer?.chatId;
  const sender = trigger.sender?.id;
  const message = trigger.referrer?.messageId;
  if (!chat || !sender || !message) return false;
  // 与 adapters/dsh/query-trace.js 一致，群聊身份使用飞书原聊天 ID。
  return ['dm', 'group'].some(scope => hash(JSON.stringify([trigger.chat.bot, scope, chat, sender, message])).slice(0, 32) === traceId);
}
const messageTables = read(join(storage, 'im_messages.json'))?.tables;
for (const row of Object.values(messageTables?.messages ?? {}).filter(row => matchesTrace(row.message))) {
  emit('im-message', {time: new Date(row.storedAt).toISOString(), chatType: row.message.chat.ref.type,
    addressed: row.message.addressed, dispatch: row.dispatch, outcome: row.outcome?.kind,
    newCommand: row.message.command?.name === 'new'});
}
const tables = read(join(storage, 'im_sessions.json'))?.tables;
const matches = Object.values(tables?.deliveries ?? {}).filter(item => matchesTrace(item.delivery?.trigger));
if (matches.length !== 1) {
  emit('delivery', {matches: matches.length, note: '核对存储路径、保留期或重复投递，由现场证据选择会话'});
  process.exit(0);
}
const [delivery] = matches;
const sid = delivery.session;
const trigger = delivery.delivery.trigger;
const record = Object.values(tables.sessions ?? {}).find(item => item.sessionId === sid);
const target = Object.values(messageTables?.chats ?? {}).find(chat => chat.key === record?.chat);
emit('delivery', {admitted: delivery.admitted, created_at: new Date(delivery.createdAt).toISOString()});
emit('current-session-record', {
  found: Boolean(record),
  retiredByReset: !record && Object.values(tables.resets ?? {}).some(reset => reset.replaced === sid),
  ...(record && {
    ownerMatches: record.owner === profile.owner, outputMatches: record.output === profile.output,
    hasDefaultChat: Boolean(record.chat), chatMatchesTrigger: record.chat === trigger.chat.key,
    chatIsTriggerThread: target?.ref?.type === 'thread' && target.bot === trigger.chat.bot &&
      target.parent === trigger.chat.key && target.rootMessage === trigger.key
  })
});
const filename = 'session.v4.jsonl.zstd';
const logs = env.DATA_AGENT_SESSION_LOG
  ? [env.DATA_AGENT_SESSION_LOG].filter(existsSync)
  : (existsSync(sessions) ? readdirSync(sessions, {withFileTypes: true}).filter(x => x.isDirectory()) : [])
      .map(x => join(sessions, x.name, sid, filename)).filter(existsSync);
if (logs.length !== 1) {
  emit('session-log', {matches: logs.length, note: '检查会话目录或指定 DATA_AGENT_SESSION_LOG'});
  process.exit(0);
}
const relay = `im-${hash(`${sid}|${delivery.delivery.id}`).slice(0, 32)}`;
const source = createReadStream(logs[0]);
const input = logs[0].endsWith('.zstd') ? source.pipe(createZstdDecompress()) : source;
const queues = new Map();
let turn, matchedTurn, sawAssistant = false;
for await (const {type, data, time} of records(input, basename(logs[0]))) {
  const isRelay = m => m?.id === relay && m.source?.kind === 'im' && m.source.form === 'relay';
  if (type === 'turn/start') { turn = data.turn; sawAssistant = false; }
  if (type === 'agent/inbox/spliced') {
    const queue = queues.get(data.target) ?? [];
    const removed = queue.splice(data.start, data.removedCount ?? 0, ...(data.inserted ?? []).map(isRelay));
    queues.set(data.target, queue);
    if (turn !== undefined && removed.includes(true)) matchedTurn = turn;
  }
  if (type === 'user/message' && isRelay(data)) matchedTurn = turn;
  if (type === 'assistant/message' && data.turn === turn) sawAssistant = true;
  if (type === 'turn/end' && data.turn === turn) {
    if (matchedTurn === turn) emit('turn-end', {
      turn, time: new Date(time).toISOString(), assistant_message: sawAssistant,
      reason: data.reason?.kind, error_code: codes(data.reason?.error?.code)
    });
    turn = undefined;
  }
}
if (matchedTurn === undefined) emit('relay', {status: '未在当前日志关联到轮次'});
else if (matchedTurn === turn) emit('relay', {turn, status: '当前日志尚无 turn/end'});
JS
```

需要核对宿主输出契约时，对脚本输出 `paths.installedIm` 指向的安装版目录执行以下搜索。源码未随包分发时，检查同目录的 `lib/index.js` 和 `lib/types/`。

```sh
im_dir="${DATA_AGENT_DSH_PROFILE:-${DATA_AGENT_DSH_HOME:-${DSH_HOME:-$HOME/.dsh}}/profiles/desktop}/node_modules/@deepseek-ai/dsh-im"
rg -n 'turn/end|im/activity|renderer\.begin|resolveChat\(|session\.chat|interface ImSessionSpec' "$im_dir/src"
```

### 本次排查记录

- 2026-12-31 10:07 UTC，测试分析师的同一请求有已确认的收件提示和 `chat-in: delivered`。会话第 1 轮结束于 `UNSUPPORTED_REASONING_EFFORT`，没有 `assistant/message`。当时的会话记录有 `bindings`，缺少 0.4.0-rc.2 用于解析输出目标的 `chat`，因此错误提示也未回传。
- 修复入站 `chat` 登记后，原会话无需重建。分类、主分析和方法复核改用模型能力声明，`glinet/gpt-6.2-sol` 在本机使用适配器默认值。本次定位依据是宿主轮次日志和输出契约，无需调用 Gateway 或执行 SQL 来复现故障。
- 2026-12-31 10:17 UTC，部署后一条新的测试私聊关联到第 2 轮，轮次 `completed` 且有 `assistant/message`。同一个 `trace_id` 的 `chat-reply` 为 `turn_status: done`、`status: confirmed`、`confirmed: 1`。这条是实际飞书回传记录。随后使用同一方法回查历史失败轮时，当前会话登记可能已更新，需结合当时读取的记录判断。

## 7. Gateway 联调

### 联调范围与身份

飞书消息经过 DSH 连接器、Data Agent 分析师、Gateway 授权发现和 SQL 执行，再由 DSH 把答复发回飞书。排查前先记下机器、分析师、DSH 安装版本、Gateway 地址、消息所属私聊或群话题，以及可用的 `trace_id` 或 Gateway `request_id`。同一轮可能产生多条 Gateway 回执，一个 `trace_id` 可以对应多个 `request_id`。

| 核对点 | 路径或合同 |
| --- | --- |
| 本地 Gateway 服务 | 独立 `ai-chat-gateway` 工作目录下的 `compose.yaml`、`compose.dev.yaml` 和私有 `.env.dev`。联调时从 `http://127.0.0.1:8080/readyz` 检查服务就绪。管理 PostgreSQL 保存应用、令牌记录、主体、授权和审计。SQL 执行连接已配置的数据源。 |
| 实际加载的分析师 | `<DSH_HOME>/profiles/desktop/cordis.patch.yml` 可能覆盖包清单。本机源码模式由 `~/.data-agent/source-runtime/` 下配置指定的 `probe.mjs` 加载工作区代码。重启后核对 `running.json` 的新 PID、`chat-reload.json` 和分析师状态目录的 `host.json`。包已安装和源码已加载是两个检查项。 |
| 地址和执行令牌 | 托管绑定在 `<DSH_HOME>/data-agent/environments/<analyst>/binding.json`。`query-agent-test` 可以使用 `http://127.0.0.1:8080`，此时读同目录 `secrets/execution-local`。生产地址读 `secrets/execution`。由 [environment.js](adapters/dsh/environment.js) 校验绑定，由 [endpoint.js](packages/connectors/gateway/endpoint.js) 选择独立传输路径。 |
| 机器人认证 | SQL 执行令牌由目标 Gateway 签发并绑定飞书应用。Gateway 校验令牌是否有效以及 `app_id` 是否匹配。DSH 连接飞书的应用凭据与 Gateway SQL 执行令牌各自独立。 |
| 飞书主体及授权 | Gateway 可以用该应用在 Gateway 中配置的飞书 App Secret 查找并登记主体。私聊按当前应用的 Open ID 识别用户，存在有效映射时归到 Union ID。群聊按原飞书群 ID 识别，不用 DSH 话题子聊天 ID。主体登记和表、视图授权分别检查。 |
| Gateway 接口 | `POST /api/sql-authorized-objects` 查看当前主体可见的授权对象，用于隔离认证和授权问题。`POST /api/sql-executions` 执行已授权的只读 SQL。两者都接收 Data Agent 从可信飞书事件提取的上下文，并使用同一 Gateway 地址和令牌。 |

### 联调顺序

1. **检查服务。** 在本地 Gateway 工程中用 `docker compose --env-file .env.dev -f compose.yaml -f compose.dev.yaml ps` 看前端、后端、管理 PostgreSQL、OpenLDAP 服务状态，再用 `/readyz` 验证宿主机能访问实际端口。浏览器能打开后台或管理员能登录，只能确认对应页面或管理登录正常。Docker 启动失败时先看容器是否建立和镜像拉取日志。本次曾因 Docker 指向失效代理导致服务没有启动。
2. **核对发请求的进程和环境。** 先只读检查 DSH 实际加载入口、绑定地址、应用和令牌文件权限。所选 Gateway 签发的令牌写入该地址对应的私有文件。变更目标地址和凭据时先预检，退出 DSH 后原子更新绑定并保存回退副本，再启动 DSH 核对新 PID 和 `host.json` 的 Gateway。令牌正文只从私有文件读取。项目路径和受支持的绑定见[桌面安装与配置](docs/DESKTOP-INSTALLATION.md)。
3. **先测授权发现。** 对本地测试机器人，用下文的探测脚本验证配置和 `POST /api/sql-authorized-objects`。`401 invalid_execution_token` 发生在认证阶段，优先核对地址和令牌归属、是否过期或已撤销。`403 source_scope_mismatch` 继续核对应用、数据源和租户范围。`200` 且对象数为 `0` 时，分别查应用是否启用、飞书主体或映射是否已登记、该主体是否有有效对象授权。首次授权发现可能登记主体和写审计记录。
4. **分别验证飞书私聊、群聊和 SQL。** 先用测试机器人发无需 SQL 的私聊确认收发。在测试群发两条顶层 `@` 消息，再在第一条话题内 `@` 追问，核对两条顶层消息对应不同会话、追问复用会话且回复回到对应话题。已有明确授权的表或视图时，再用窄范围查询验证是否出现同轮 `gateway_sql: success`。每一步都用原消息的 `trace_id` 关联 DSH 投递和 Gateway 回执。
5. **关闭证据链。** 用第 6 节脚本看 `feishu_ingress`、`identity_validation`、`gateway_discovery`、`gateway_sql`、`feishu_send`。Gateway 成功后的回复仍需飞书确认回执。消息已入站但没有 Gateway 回执时，先核对派发结果、是否是 `/new` 等命令、会话投递和话题目标。管理后台的授权由获准操作者在目标 Gateway 中调整。

### 预检测试绑定与授权发现脚本

在 Data Agent 工程根目录执行。默认只检查当前绑定及凭据文件。设 `DATA_AGENT_GATEWAY_PROBE=1` 才访问本地 `/readyz` 和授权对象接口。该探测使用 Profile 已登记的测试私聊身份，可能触发本地 Gateway 的主体同步和审计。脚本不执行 SQL，也不代发飞书消息。`DATA_AGENT_ROOT` 和 `DATA_AGENT_DSH_HOME` 可覆盖源码和 DSH 路径。

```sh
node --input-type=module - <<'JS'
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(process.env.DATA_AGENT_ROOT || process.cwd());
const dsh = resolve(process.env.DATA_AGENT_DSH_HOME || process.env.DSH_HOME || join(homedir(), '.dsh'));
const load = relative => import(pathToFileURL(join(root, relative)).href);
async function main() {
  const profile = JSON.parse(readFileSync(join(root, 'profiles/query-agent-test/profile.json'), 'utf8'));
  const { runtimeBinding } = await load('adapters/dsh/environment.js');
  const { gatewayTransport, localGatewayOrigin } = await load('packages/connectors/gateway/endpoint.js');
  const { createWarehouseLookup } = await load('packages/connectors/gateway/gateway-client.js');
  const binding = runtimeBinding(profile, homedir(), dsh);
  if (binding.source !== 'managed' || binding.gateway !== localGatewayOrigin) {
    console.log(JSON.stringify({stage: 'binding', status: 'not-local-test', gateway: binding.gateway}));
    process.exitCode = 1;
    return;
  }
  const credentialFormatValid = /^qgw_[A-Za-z0-9_-]{43}$/.test(binding.execution());
  console.log(JSON.stringify({stage: 'binding', gateway: binding.gateway, analyst: profile.id,
    executionFile: 'secrets/execution-local', credentialFormatValid}));
  if (!credentialFormatValid) { process.exitCode = 1; return; }
  if (process.env.DATA_AGENT_GATEWAY_PROBE !== '1') return;
  const ready = await fetch(new URL('/readyz', binding.gateway), {
    signal: AbortSignal.timeout(3000), redirect: 'error'
  });
  console.log(JSON.stringify({stage: 'ready', http_status: ready.status}));
  if (!ready.ok) { process.exitCode = 1; return; }
  const lookup = createWarehouseLookup({app: profile.appId, tenant: binding.tenant,
    getToken: binding.execution, send: gatewayTransport(binding.gateway)});
  const result = await lookup({scope: 'dm', sender: profile.probeUser, chat: profile.probeChat,
    id: 'om_local_gateway_binding_check'}, AbortSignal.timeout(12000), 'list_authorized_objects', {});
  console.log(JSON.stringify({stage: 'discovery', ok: result.ok, status: result.status,
    http_status: result.http_status, code: result.code, request_id: result.request_id,
    object_count: result.object_count}));
  if (!result.ok) process.exitCode = 1;
}
try { await main(); }
catch { console.error('预检失败，请检查工程路径、托管绑定、凭据权限或本地服务'); process.exitCode = 1; }
JS
```

### 按请求 ID 核对本地 Gateway 审计的脚本

在授权可访问的本地 Gateway 工作站执行。设置 `DATA_AGENT_GATEWAY_ROOT` 为 `ai-chat-gateway` 工程目录，`DATA_AGENT_REQUEST_ID` 为 Gateway 返回的请求 ID。前一节脚本可用同一个 ID 在 DSH 侧反查 `trace_id`。下例只读 Compose 管理库里的审计记录，输出事件类别、错误码和时间。没有匹配时核对地址、时间和审计保留范围。环境在其他工作站、没有 Compose 或存储结构变化时，以现场运行配置为准。

```sh
(
  set -eu
  cd "${DATA_AGENT_GATEWAY_ROOT:?请指定本地 ai-chat-gateway 工程目录}"
  request_id="${DATA_AGENT_REQUEST_ID:?请指定 Gateway 请求 ID}"
  printf '%s\n' "$request_id" | rg -q '^[a-f0-9]{32}$' || { printf '%s\n' '请求 ID 格式无效' >&2; exit 2; }
  docker compose --env-file .env.dev -f compose.yaml -f compose.dev.yaml exec -T management-postgres \
    sh -ec 'exec psql -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v request_id="$1"' sh "$request_id" <<'SQL'
BEGIN READ ONLY;
SELECT created_at AT TIME ZONE 'UTC' AS time_utc, action, details->>'reason' AS code
  FROM audit_events
 WHERE request_id = :'request_id'
 ORDER BY id;
COMMIT;
SQL
)
```

### 编写和验证联调脚本

- 从当前工程的入口、Profile、配置 Schema 和宿主安装源码中查字段、路径和阶段名。先用一条已知成功记录和一条失败记录确认数据形状，再编写筛选。飞书、DSH、Gateway 各有对象与标识，只在确认映射关系后关联。
- 使用 `DATA_AGENT_*` 变量覆盖工程、宿主、状态和存储路径。用 `join`、`resolve` 和 `pathToFileURL` 处理目录和空格。脚本开始时验证分析师 ID、请求 ID、目标地址和凭据文件。`trace_id` 查不到时检查日志轮转、保留期、桌面进程用户和分析师。历史请求优先按 ID 匹配，时间只用于辅助比对。
- Shell 用带引号的 heredoc 传 Node 或 SQL 源码。数据经参数、文件或输入流传入。数据库查询通过 `psql` 变量引用，并置于 `BEGIN READ ONLY`。限时等待网络，禁止跟随重定向。用 JSON 字段白名单输出状态、HTTP 码、错误码、数量、请求 ID 和时间。避免 `set -x`、输出完整响应或记录明文请求头、SQL、业务行和飞书正文。读取日志时容许末尾不完整的 JSONL 行，并报告跳过条数。
- 默认做配置预检和历史日志查询。需要真实探测时把开关显式写在命令前，先对本地测试实例走授权发现，再经授权进行受控 SQL 或飞书联调。添加配置变更脚本时，先预检旧值与目标、备份、原子替换和读回校验，随后验证消费进程确实加载了新配置。临时脚本放在系统临时目录，联调脚本、凭据、日志和会话数据按用途分别管理。
- 验证最少覆盖一次成功、一次拒绝、一次缺失证据，以及工程或状态目录改动后的行为。网络测试可以注入模拟 `fetch`，验证目标 URL、HTTP 状态和错误处理。真实验收分别保留本机就绪、Gateway 授权发现、实际 SQL 回执和飞书送达的证据。

### 2026-12-31 联调记录

- 本地 Gateway 起初因 Docker 的失效代理无法拉取镜像。Compose 服务启动后，`/readyz` 和管理页面可访问。测试机器人只在本机 DSH 源码模式联调。
- 11:21 UTC，群话题内的请求已被 DSH 接收，Gateway 授权发现返回 `401 invalid_execution_token`。测试机器人的地址当时仍指向生产 Gateway，同一回执在本地管理库未找到。401 发生在应用执行令牌校验，尚未检查主体的数据访问权限。
- 11:27 UTC，本机 DSH 重启后，`host.json` 显示测试连接器使用 `http://127.0.0.1:8080`。使用实际测试私聊身份调用本地授权发现，返回 HTTP 200 和 0 个对象。管理库确认该私聊用户已有主体和有效身份映射，但没有有效对象授权。私聊的结果不用于推断测试群的授权。
- 11:28 UTC，话题内的一条 `/new` 已到 DSH，派发结果是 `ignored`，没有匹配的重置记录和出站回执。该条消息被忽略的具体原因尚未确认。
- 11:31 UTC，另一条普通群聊消息进入 DSH 后，日志显示本地授权发现及只读 SQL 成功。收件提示和最终回复的出站类型均为 `thread`，最终回执为 `feishu_send: confirmed`。用户确认在飞书看到了回复。
- 11:33 UTC，另一条话题内的 `/new` 派发结果为 `handled`，宿主保存了重置记录，`chat-in` 为 `new-conversation`，回复进入同一话题。回查 11:31 的历史轮次时，旧投递和轮次日志仍在，当前会话登记已随重置更新。

---

## B. 工程地图、业务本体与演化参考

**阅读对象**　项目负责人、数据工程师、插件开发者与后续维护 Agent<br>
**基线**　2026-12-31，Data-Agent-1.1.0-Source.zip 和 Data-Agent-1.1.0-Plugins.zip。路径相对源码根目录。<br>
**核心问题**　谁能在什么会话里，按什么业务口径，使用哪些数据，得到什么可以复核的回答？

> 一次问数有三条需要同时成立的关系。分析师身份决定谁在回答，当前授权决定它能读什么，查询证据决定它可以声称什么。把这三条关系分别追到源码，比记住目录树更有用。

## 导读

| 想解决的问题 | 阅读位置 |
|---|---|
| 两个 ZIP、五个分析师、六个插件到底什么关系 | 第 1 节 |
| 改代码应该去哪个目录，为什么这样分 | 第 2、3 节及附录 A |
| 如何用实体、关系和约束描述整个系统 | 第 4 节 |
| 一条飞书消息怎样变成有证据的回答 | 第 5 节 |
| 代码怎样变成桌面上可用的插件 | 第 6 节 |
| 系统如何从历史版本演化，未来怎么扩展 | 第 7、8 节 |

**证据标记**　“现状”来自代码、清单和测试。“设计解释”是根据这些实现推导的取舍。“建议”表示未交付的改进。本体图是对实现的概念建模，图中实体不一定对应数据库表或独立类。图使用 Mermaid 语法，每张图后都有文字说明。

## 1. 先看全局，分清维护、发布和运行

```mermaid
flowchart TB
  subgraph Source[源码工程]
    T[分析师模板] --> B[构建脚本]
    P[五份分析师配置] --> B
    C[公共业务模块与适配器] --> B
    S[公共及领域技能] --> B
    F[共享卡片源码] --> B
  end
  B --> A[五个分析师 Bundle]
  B --> K[五套 Skills 工作区内容]
  B --> G[一个共享卡片 Bundle]
  A --> I[部署管理器]
  G --> I
  K --> I
  I --> D[桌面 Profile 与依赖]
  I --> W[技能工作区]
  D --> H[DSH Desktop 与 Cordis]
  W --> H
  E[本机环境绑定和凭据] --> H
  H --> Q[问数与交付]
```

**源码包**保留可维护的程序、配置、测试和构建方法。**插件包**提供安装程序所需文件、已构建的插件归档和技能内容。**本机运行环境**另有 DSH、用户 Profile、账号绑定、凭据、会话和渲染依赖。源码与插件包不需要合并到一个开发目录。

五个分析师使用同一种装配方式。构建器逐个读取配置，展开模板和公共实现，产生五个具名、可以分别安装的 npm Bundle。共享卡片有自己的入口、补丁和发布版本，因此独立维护。**源码上是两类插件，发布时是六个包，业务上是五个分析师。** 官方 IM Bundle 属于宿主前置依赖，不计入这六个自研包。

| 配置目录或独立包 | 安装名称 | 分发的 SKILL.md | 业务差异 |
|---|---|---:|---|
| `profiles/market-analyst/` | `dsh-market-analyst` | 20 | 市场预载，包含市场和 ACE 两套扩展 |
| `profiles/ace-analyst/` | `dsh-market-analyst-1c0c` | 19 | 复用市场历史标识，独立身份和 ACE 领域方法 |
| `profiles/manufacturing-analyst/` | `dsh-manufacturing-analyst` | 18 | 制造场景的独立机器人和工作区 |
| `profiles/warehouse-analyst/` | `dsh-warehouse-production` | 18 | 保留仓库预设、指标卡与环图请求识别 |
| `profiles/query-agent-test/` | `dsh-desktop-gateway-probe` | 18 | 专用探针，状态目录名为 dsh-desktop-gateway，排除生产专属模块 |
| `plugins/shared-feishu-card/` | `dsh-shared-feishu-card` | — | 1.0.3，宿主共享输出，有独立版本周期 |

例如修正查询超时，只改一份公共代码，再重建五份插件。只修改 ACE 技能时，市场与 ACE 都需复测，因为它们共同引用这份内容。**源码复用关系决定回归测试范围，安装选择决定本次实际影响哪些机器人。**

## 2. 每个目录的业务职责与技术联系

### 2.1 根目录与工程管理

| 位置 | 解决的业务问题 | 技术联系及划分理由 |
|---|---|---|
| `plugins/` | 向 DSH 提供可部署的分析师与共享输出 | 通过 npm 包声明、Cordis 补丁和入口说明宿主如何装配，隔离宿主协议变化 |
| `profiles/` | 哪位分析师负责哪类任务 | 配置描述身份、预设、状态目录、业务域与功能开关。构建时注入，避免按机器人复制逻辑 |
| `skills/` | 分析师如何选源、统计、解释和呈现 | 方法文档与允许引用的资料按配置分发，模型可在授权范围内选择 |
| `domains/` | 不同业务如何理解同一个词或同一张表 | 维护业务域知识和专用范围判断，降低领域变化对通用查询的影响 |
| `adapters/` | 如何接入桌面、工具和飞书 | 把消息和回执转换成公共模块需要的上下文，承担外部接口变化 |
| `packages/` | 哪些结果可以信任、复核与披露 | 集中实现查询、校验、授权、映射和分析契约，可独立测试 |
| `config/` | 安装前如何确认配置结构与依赖 | 维护 Schema、示例和参考锁。本机凭据另存 |
| `scripts/` | 如何从同一源码重复生成交付物 | 读取模板、配置和技能，生成、打包和校验发行物 |
| `deployment/` | 如何让目标工作站使用这一版本 | 识别宿主、安装、激活、迁移、备份、恢复，与业务问数分开 |
| `tests/` | 如何证明改动不会破坏原行为 | 业务断言、宿主模拟、事务测试和基线摘要共同验证 |
| `docs/` | 如何交接、复核和排障 | 保存迁移关系、环境要求和验收边界。版本不同的报告按版本阅读 |
| `dist/` | 本次可以安装什么 | 构建生成，插件包中可见。修改源文件后重建，避免手改副本造成漂移 |

根目录的 `AGENTS.md` 负责引导，`agent.md` 规定维护边界，`CHANGELOG.md` 记录实际修改。README 提供使用入口。package.json 定义工程命令和版本，package-lock.json 锁定根工程；插件及宿主依赖还有独立声明和锁文件。.gitlab-ci.yml 将可移植检查与手动 macOS 宿主检查分开。

### 2.2 模板、配置与部署子目录

| 路径 | 上游 → 本目录 → 下游 | 为什么放在这里 |
|---|---|---|
| `plugins/analyst/` | profile + package.template.json + cordis.patch.yml.tmpl + entrypoints.json → 构建器 → 五套包 | 插件名和预设可变，公开入口和装配方式共用 |
| `plugins/shared-feishu-card/` | 宿主输出事件 → 独立输出适配与绘图 → 飞书回执 | 为宿主提供默认展示。分析师专用回复另有证据和期限要求，不能让两条路径同时发送同一答案 |
| `config/defaults/` | 验证过的依赖解析 → pnpm 参考锁 → 环境复核 | 说明已验证组合。实际机器可能还安装其他插件，不能覆盖用户锁文件 |
| `config/examples/` | 采购装配示例 → 新分析师配置草案 | 示例不会自动安装或产生真实身份 |
| `config/schemas/` | 分析师声明、部署绑定 → 结构约束 | 结构正确后还需运行时代码校验身份、可信地址、文件权限 |
| `deployment/desktop/` | CLI 参数 + 发布清单 + 现有 Profile → 计划、暂存、校验和切换 | 将写入操作集中管理，控制现场变更与中断风险 |
| `deployment/migrations/` | 1.0.0、1.0.1、历史 Mac 差异、共享卡片 1.0.2 指纹 → 旧版识别 | 旧版识别依据是受管文件内容，未知漂移需人工判断 |

**设计解释**　如果把机器人身份写入公共查询模块，调整一台机器就要重新改业务代码。如果把配置和令牌一起分发，发布包将难以跨环境复用。项目将相对稳定的分析师声明、机器上的启用顺序、运行时凭据分成三个对象，分别由构建器、DSH 和本机管理员维护。

### 2.3 适配器与核心模块

| 目录 | 技术职责和关键入口 | 与业务的联系 |
|---|---|---|
| `adapters/dsh/` | index.js 或 probe.js 进入，chat.js 装配。ingress、turn-routing、tool-session、output 分管接单、轮次、调用、回复 | 把“某人在这个群问了什么”绑定到对应分析师和授权轮次 |
| `adapters/mcp/` | agent-tool.js 定义工具视图，gateway-mcp.js 处理 MCP 调用，ontology.js 连接本体能力 | 模型提出工具请求，受信上下文由程序提供。模型无需持有业务令牌 |
| `adapters/feishu/` | 入站文本、话题、反馈、原生卡片、折叠、分页和 CSV | 保留原始会话目标，区分确认送达、部分成功和失败 |
| `adapters/feishu/renderer/` | 分析师输出的身份检查、报告转换、图形生成及发送适配 | 同一分析结果可有不同载体，发送前仍受本轮截止时间约束 |
| `packages/authorization/` | turn-grants.js、delivery-window.js、expiry-notice.js | 一次提问只获得本轮使用权，查询和展示不能自行续期 |
| `packages/query/` | 日历、覆盖计划、来源连续性、QueryLedger 去重与重试 | “本月”“全部平台”“继续上次”分别涉及时间、覆盖和上下文边界 |
| `packages/connectors/` | 外部服务客户端和结果归一化 | 隔离服务协议、错误码和超时处理 |
| `packages/connectors/gateway/` | 授权目录、字段检查、参数化查询、能力声明、样例范围和错误结果 | 解决哪些对象可读、SQL 能否被网关接受、返回数据是否完整 |
| `packages/connectors/openmetadata/` | 客户端、目录检索和生产适配 | 提供表及字段线索，是否可以读取数据由授权通路另行判定 |
| `packages/knowledge/` | 本体模型、索引、补充知识和来源登记 | 定义业务对象、事实、指标及其联系，帮助解释用户语言 |
| `packages/knowledge/mapping/` | registry、resolver、validation、discovery 和生命周期逻辑 | 将概念映射到候选物理对象，结合环境、有效期、元数据和可见性验证 |
| `packages/evidence/` | SQL、量度、图表证据及十进制计算 | 防止错误币种、截断结果和未经验证的数值进入图表 |
| `packages/contracts/` | contracts.js 定义契约，export-schemas.js 生成四份 JSON Schema | 约定各环节可以交付哪些字段，保持模型输出、程序和报告之间的兼容性 |
| `packages/analysis-model/` | 分析结果、报告模型、可编辑文档导出、洞察存储与知识服务 | 分开维护本轮结论、展示结构和跨轮可复核的长期洞察 |
| `packages/statistics/` | tool.js 绑定本轮回执，worker.py 执行固定统计方法 | 参见[自主分析验证](docs/AUTONOMOUS-ANALYSIS.md)，禁止把派生数伪装成原始回执 |
| `packages/presentation/` | bot.mjs 收集观察，presentation-bridge.js 连接模型，compose、render、fallback 组织输出 | 决定数据如何被读者理解。图表失败时可保留可核验正文，不为展示反复查询 |

**实际依赖方向**　构建时 scripts 读取多个目录。运行时 adapters/dsh 创建上下文，调用 MCP、飞书适配器和 packages。MCP 工具通过 runtime-binding 回到已绑定的工具执行函数，查询执行器再调用连接器。飞书协议相关功能在 adapters/feishu 与 packages/presentation 都有实现，属于当前工程的实际边界，不能把目录图理解为严格的单向函数调用栈。

## 3. Skill 与领域知识如何协作

每个技能目录以 SKILL.md 为方法入口。下面标有“有”的目录包含独立的 references 子目录，其完整路径在附录 A。文件存在、可由模型选择、被宿主注入、在本轮实际读取，是四个不同事实。构建器按 skills/allowlist.json 和 profile.domainSkills 配置引用；skill-session.js 和 query-skills.js 管理本轮加载。修改参考资料时检查白名单及测试摘要。不要把原本按需读取的长文全部塞进上下文。

| 目录 | references | 业务问题及下一步联系 |
|---|---|---|
| `skills/statistical-analysis/` | 无 | 用已核验分组观察做统计、异常筛查、滞后分析与趋势回测 |
| `skills/computational-analysis/` | 无 | 多结果按键对齐，核对分组变化和独立总差 |
| `skills/qadataskills/` | 有 | 把模糊提问拆成对象、事实和待验证条件，为选源、指标和分析提供线索 |
| `skills/source/` | 有 | 确定有哪些候选资产，结合授权目录与覆盖计划识别漏源 |
| `skills/ontology-context/` | 有 | 用业务本体定位对象和关系，交给映射及元数据核验 |
| `skills/metadata-query/` | 有 | 找真实列、类型和键，减少凭名称臆造 SQL |
| `skills/metric-query/` | 有 | 确认时间、分母、单位、身份键和统计口径，约束聚合与解释 |
| `skills/ods-postgres/` | 无 | 数仓只读边界，宿主有条件注入，不列入普通可选 Skill |
| `skills/detail-query/` | 有 | 合法获取有限明细与样本，不能外推全量 |
| `skills/aggregation-query/` | 有 | 总量、趋势、分组、贡献和去重，产出可核验的数据集 |
| `skills/relational-query/` | 有 | 多表粒度、基数和关联策略，防止重复累计 |
| `skills/process-analysis/` | 有 | 过程、转化和周期，要求可比较的队列及观察窗口 |
| `skills/diagnostic-decision/` | 有 | 分解变化、验证可能机制、说明决策条件，区分贡献和因果 |
| `skills/insight-analysis/` | 有 | 从已验证结果形成候选发现，保留证据与适用范围 |
| `skills/data-visualization/` | 有 | 按比较、构成、趋势选择视觉编码及单位 |
| `skills/create-viz/` | 有 | 根据实际可用绘图能力选择实现，生成成功后仍需发送确认 |
| `skills/response-presentation/` | 有 | 组织结论、图表、明细、口径和限制，衔接展示工具 |
| `skills/csv-export/` | 无 | 区分表明细和本轮分析结果，按原会话交付附件 |
| `domains/ace/skills/ace-data-analysis/` | 有 | ACE 业务记忆与电商分析方法，ACE 与市场共同使用 |
| `domains/marketing/skills/market-analysis/` | 有 | 营销业务场景和市场工作流，仅市场配置选装 |

`domains/ace/`、`domains/marketing/` 分别是业务域边界，其下 `skills/` 收纳该域方法。市场域另有 `ads-scope.js`，程序以它匹配特定复合请求并限制查询范围。对普通问数不得强行施加广告字段。**方法由 Agent 按需选择，权限和证据由程序实施。** 表格行序不规定执行顺序，项目没有新增总控 Skill。

## 4. 本体模型：对象、关系和约束

这里建模的是 Data Agent 系统自身。系统还会消费“会员、订单、采购单”等企业业务本体；后者由 packages/knowledge 表示。两者的交点是“某次问题引用了哪个业务概念，最终由哪个有权限的物理对象提供证据”。

### 4.1 主要实体与关系

```mermaid
erDiagram
  ANALYST_PROFILE ||--o{ BUNDLE_VERSION : builds
  ANALYST_PROFILE }o--o{ SKILL : selects
  DESKTOP_PROFILE }o--o{ BUNDLE_VERSION : registers
  ANALYST_PROFILE ||--o{ RUNTIME_BINDING : configured_in
  SESSION ||--o{ TURN : contains
  TURN ||--o| GRANT : acquires
  TURN ||--o{ TOOL_CALL : requests
  TOOL_CALL ||--o{ OBSERVATION : yields
  BUSINESS_CONCEPT }o--o{ DATA_ASSET : maps_to
  OBSERVATION }o--o{ DATA_ASSET : covers
  ANALYSIS_RESULT }o--o{ OBSERVATION : cites
  ANALYSIS_RESULT ||--o{ REPORT_MODEL : represented_as
  REPORT_MODEL ||--o{ DELIVERY : sent_as
  ANALYSIS_RESULT ||--o{ INSIGHT : supports
```

图中一对多表示可以跨版本、跨轮次或跨次发送产生多条记录。只对分析师 Bundle 画出构建来源，共享卡片独立构建。只对结构化分析画出报告路径，普通文本回复和直接 CSV 可以走其他分支。

| 对象 | 如何识别 | 约束与维护责任 |
|---|---|---|
| 分析师声明 Analyst Profile | 工程 ID、插件名、状态目录、预设 | 决定配置差异和技能组合。一份声明跨版本生成多个发布对象 |
| BundleVersion、Release | 包名 + 版本 + 归档摘要，发行清单用 releaseId | 版本描述功能，摘要核对内容。相同源码在不同工具链下可能产生不同压缩字节 |
| Desktop Profile、Runtime Binding | 宿主 Profile 路径及有序 bundles、应用和租户绑定 | 同一个包可在不同环境安装，注册不证明已挂载，密钥引用不得写入源码 |
| Skill、Tool | 技能名与引用白名单、工具名与参数 Schema | Skill 说明方法，Tool 提供可调用操作，实际可用性仍受会话和权限影响 |
| Message、Session、Turn | 消息 ID、宿主 sessionId、轮次号 | 群聊核对提及与发送人，按话题归属会话。不得把“同一话题”当作“同一发件人” |
| Grant | 可信 relay、session、turn、deadline、取消信号 | 每轮最多一份有效授权，不能在下一轮重放 |
| Concept、Mapping、Asset | 业务概念、适用环境和期间、schema.table 与列 | 多对多映射。命中定义、物理存在、当前可读和业务覆盖各需独立证据 |
| ToolCall、Observation、Evidence | 工具与规范化参数、访问状态、查询回执及字段引用 | 一轮可有多次访问。失败和截断也要记录，只有合格的证据才能支撑对应结论 |
| Draft、Result、Report | 草案中的引用、分析结果 id、报告 analysis_id 与 analysis_digest | 草案表达意图，结果保存核验后的事实，报告决定展示组件和顺序 |
| Delivery、Insight | 目标、发送状态、页码或回执；洞察 id、version、state、有效期 | 已发送不等于确认送达。确认送达也不会自动使洞察生效 |

### 4.2 维护者必须辨清的三个标识

- **会话与轮次**决定哪些调用和中间结果还能使用。查看 adapters/dsh/profile.js、conversation.js 和 packages/authorization/turn-grants.js。
- **请求追踪标识**由 query-trace.js 在入站链路生成，贯穿多次工具操作。Gateway 的 request_id 属于某次外部回执，二者不可互换。一份答案可能引用多个回执。
- **分析与报告关联**由 AnalysisResult.id、ReportModel.analysis_id 和 analysis_digest 保持。图表或 CSV 错位时先核对来源回执、列、单位与截断状态，再查渲染层。

四种权威 Schema 位于 packages/contracts。修改时以 contracts.js 为源，生成并复核 AnalysisDraft、AnalysisResult、ReportModel、Insight 的字段变化。禁止为使图表通过而伪造 request_id、覆盖状态或单位。

## 5. 动态模型：从一条消息到业务结论

### 5.1 正常路径与失败分支

```mermaid
sequenceDiagram
  participant U as 飞书用户
  participant D as DSH 入口
  participant A as 分析师与技能
  participant T as 授权和工具执行
  participant G as 目录及数据服务
  participant R as 证据与报告
  U->>D: 发送问题
  D->>D: 核验机器人、租户、消息、会话与准入时间
  D->>A: 投递可信 relay，启动本轮授权
  A->>T: 按需读取技能与工具定义
  loop 需要新证据且授权有效
    A->>T: 提交工具参数
    T->>T: 核对调用来源、期限、范围与重复请求
    T->>G: 经许可查询或检索
    G-->>T: 数据、回执或失败原因
    T-->>A: 返回本轮观察与覆盖范围
    T->>R: 捕获可用证据
  end
  alt 证据支持结论
    A->>R: 准备展示并提交分析草案
    R->>R: 核验结果、图表与单位
    R->>U: 向原会话交付
    U-->>R: 平台回执
  else 覆盖不完整或时限已到
    R->>U: 在允许范围内说明限制或发送安全提示
  end
```

图中回执来自飞书平台。目录和业务查询可以多次往返，路径不要求每题都查本体或作图。运行由 DSH 调度，Agent 不能自行创建授权。

| 节点 | 先读哪个文件 | 变更后必须验证 |
|---|---|---|
| 接收与排队 | adapters/dsh/ingress.js、profile.js、conversation.js | 错租户、群聊未提及、发送人不一致、过期消息和重复事件 |
| 上下文与方法 | request-context.js、skill-session.js、skill-catalog.js | 当前业务日历、预载差异、引用越界、同轮重复载入 |
| 轮次与工具 | tool-session.js、tool-fence.js、runtime-binding.js | 错目标、子调用、第二次输入、旧会话重放均不能取得原授权 |
| 执行与观察 | query-execution.js、packages/query/query-flow.js | 参数错误、拒绝、超时、重复调用、结果截断。完全相同请求最多额外重试一次，限符合条件的暂时故障 |
| 组织与交付 | packages/presentation/bot.mjs、adapters/dsh/output.js、adapters/feishu/report-delivery.js | 不同回执不得混用，分页中途失败须报告部分成功，不得重发已确认内容 |

表中未写目录的 JS 文件与同一行首个文件同目录；以 adapters/dsh 为默认入口目录。

### 5.2 示例：为什么查到会员表仍然答不出全平台新增会员

假设业务问“上月全平台新增会员有多少，按渠道展示”。以下为维护演练，不代表真实数据。

1. **语义**　metric-query 要区分首次注册、首次进入会员体系和新出现的邮箱。若不同口径会改变答案且证据不足，应先澄清。
2. **覆盖**　source 与 ontology-context 找到候选平台和实体。metadata-query 校验列与时间含义。query-coverage 跟踪已观察的资产。只拿到一个渠道的回执无法证明所有平台都被覆盖。
3. **计算**　先确定按渠道计数还是跨渠道统一去重。相同用户跨渠道出现时，各渠道之和不一定等于全局去重人数。若无统一身份键，说明不可可靠合并。
4. **执行**　通过本轮可用的 query_sql 提交参数化查询。Gateway 参考能力比完整 PostgreSQL 窄。对 422 先查具体错误和远端能力，不能假定日期函数、窗口函数或任意语法组合都可执行。
5. **回答**　若只查到 Yotpo，就写明“已核验 Yotpo，其他平台未确认”，给出本次实际统计对象。不可将不同邮箱数直接改名为新增会员。渠道重叠时避免使用暗示互斥构成的饼图。
6. **定位缺陷**　漏平台查 source、mapping 与覆盖计划；重复计数查关联基数和统计粒度；数据库结果正确但图错查 chart-evidence 与展示桥；有卡片计划却没收到查 output 与实际发送回执。

### 5.3 生命周期约束

- 入站消息的准入窗口最长 120 秒。若可信 relay 在 T0 通过，统一截止点 D = T0 + 1,200,000 毫秒。第 15 分钟首次作图也只剩 5 分钟。达到 D 时停止新受控操作；轮次提前结束会撤销工具访问权。输出适配器可在 turn/end 后处理本条回复，必须保留原始截止点，不能借此重新查数。
- 直接 /csv、受轮次约束的表导出、按当前查询回执导出分析结果是不同路径。分别核对消息绑定、剩余时间、截断、幂等和附件送达状态。
- Insight 存储定义 draft、active、review_required、invalidated、superseded。代码中只有满足结构化交付已确认、期限有效、来源完整且注入 knowledgeService 等条件才调用 offer。默认入口是否实际接入须另查，不能宣称每次问数都自动写入长期知识。

## 6. 构建、安装与恢复模型

```mermaid
flowchart LR
  A[维护源] --> B[构建和打包]
  B --> C[校验候选版本]
  C --> D[隔离暂存]
  D --> E[已安装]
  E --> F[绑定已校验]
  F --> G[已注册]
  G --> H[宿主实际加载]
  H --> I[业务验证]
  D -->|中断或失败| J[检查事务并恢复]
  E -->|需要撤销| K[回滚最近事务]
  G -->|禁用| E
```

这是首次安装的推荐顺序。安装、配置、注册和已加载是各自独立的状态字段。旧版升级通常保留原有启用顺序；禁用不删除绑定。1.1.0 中 register 和 enable 走同一个 activation 分支，注册会影响下次启动，不能当作单纯登记信息。

| 步骤 | 执行程序与数据 | 判定依据 |
|---|---|---|
| 构建 | scripts/files.mjs 读取 profiles，build.mjs 组合模板、公共代码、领域及技能，生成 analyst.js 和补丁 | 五个分析师清单、共享包信息及 dist/release.json |
| 打包 | npm run build:plugins 运行构建和 pack-check.mjs --write | dist/plugins 下六个 tgz、index.json 及 dist/SHA256SUMS |
| 发布 | scripts/release-zip.py 组装 Source 与 Plugins 包，prepare-offline.mjs 处理离线素材 | 源码包才是维护入口。插件包只带部署所需子集，不在其中执行源码构建命令 |
| 预览 | deployment/desktop/manage.mjs 解析目标，registry.mjs 检查归档和旧指纹，host.mjs 识别桌面宿主 | 查每个目标的 id、版本、已受管状态和计划。预览成功不证明主机兼容 |
| 切换 | suite.mjs 在暂存 Profile 调用桌面自带包管理器，journal.mjs 提交计划 | 受管文件、Profile、技能和清单一致。首次安装不自动激活业务机器人 |
| 启用 | 环境绑定与凭据经校验后，按官方 IM、共享卡片、分析师的次序装配 | 目标实际出现在 dsh.profile.bundles，重启后再验挂载和业务 |
| 异常 | 未完成事务使用 recover，已完成事务要撤销时使用 rollback | 先检查 pending、锁及变更冲突。回滚以最近事务为单位，一次可能只撤销启用或配置，不能假定回到了上一发布版 |

**现场路径**（默认布局，不进入 Git）

- `~/.dsh/profiles/desktop/package.json` 保存宿主依赖与有序注册列表；同级 node_modules 为安装结果。
- `~/.dsh/data-agent/environments/<分析师ID>/` 保存绑定和私有凭据引用。新环境目录缺失时才走旧绑定兼容逻辑，空模板可能阻止回退到旧绑定。
- `~/.local/state/<state>/empty-workspace/.dsh/skills/` 存放工作区技能。state 从声明读取，不能用插件名猜测。
- `~/.data-agent/suite/` 保存 inventory.json、归档、事务及恢复记录。旧 deploy:* 和新 desktop:* 使用不同事务体系，不混用。
- 当前适配器明确检查 macOS ARM64、Desktop 0.4.0-rc.2 及相应 Node 运行时。新环境先打开 Desktop 初始化 Profile，再完整退出。其他版本先审查 host.mjs 与依赖兼容性。

**诊断陷阱**　manage.mjs 的 verify 退出码检查至少有一个受管包。inspect 会把共享卡片列入结果；如果仅共享包受管而指定分析师从未安装，不能只凭退出码判断选装成功。逐项检查目标 installed、managed、integrityError、configured、registered，以及宿主给出的实际加载证据。loaded 为 not-checked 或 hostMountVerified 为 false 表示未验证。该项应补专项回归。

## 7. 演化模型与变更传播

### 7.1 已发生的演化

| 基线 | 主要问题与改动 | 后续维护要保留的能力 |
|---|---|---|
| 原始 d9c9130 运行快照 | 五套运行副本存在重复，差异散落在入口和资源中 | 通过 docs/file-map.json 追溯 94 个相对路径，识别真实身份与差异 |
| 1.0.0 | 将公共行为收敛到一份源码，按配置生成独立副本，统一 20 分钟执行期限 | 共享实现和隔离状态同时成立 |
| 1.0.1 | 加入维护约定、变更记录，移除旧广告汇总，保留受限样例检查 | 旧基线可识别，已退役实现不能重新进入新产物 |
| 1.1.0 | 把共享卡片纳入工程，形成六个 Bundle，支持选装、配置、启用、升级和事务恢复 | 宿主配置与工程声明分离，首次安装默认禁用，旧版指纹可迁移 |

技术演化的主线是先把重复实现合并，再把稳定能力和业务差异分开，最后把交付与恢复作为独立责任。旧 ZIP 是迁移证据，不作为新的开发分支。1.0.0 与 1.0.1 分别有 814 项受管文件与 1.1.0 迁移清单一致，这不能证明真实工作站从未被修改。

### 7.2 未来改动如何判断影响面

| 需求 | 最小入口 | 传播与验收 |
|---|---|---|
| 增加采购分析师 | config/examples 的采购模板、独立 profile、可选采购域和引用清单 | 检查身份唯一性、技能隔离、安装与禁用。tests/profiles.test.mjs 当前断言五个目标，新增时同步审查数量、具体身份与测试基线，不能只删断言 |
| 改市场指标口径 | 先确认定义归属，再查领域 Skill、本体映射和结果契约 | 用同一题对照新旧口径，覆盖缺映射、时间边界和跨渠道去重；记录适用日期 |
| 降低 PG SQL 错误率 | 先按实际失败回执分类，再改相关 Skill、query-sql.js、sql-capabilities.js 或执行器 | 分开评估首次执行、修复后成功和业务正确率。当前没有通用 SQL AST 预检与自动改写闭环，此项属于建议 |
| 改共享卡片 | plugins/shared-feishu-card 与公共标签清理函数 | 同时测默认输出和分析师专用输出，核对目标、重复发送、失败降级和插件独立版本 |
| 换 DSH 版本 | host.mjs、参考锁、peer 依赖、装配模板 | 先做宿主加载、联网和离线装包、升级回退，再更新兼容矩阵 |
| 改公开契约 | contracts.js 和调用方 | 重生成 Schema，回放旧数据、检查导出、版本与兼容策略 |

### 7.3 设计取舍

- **复用和隔离**　构建副本会增加包大小，但避免要求五个运行实例共享同一份可变状态。公共改动必须测试全部消费者。
- **自主分析和确定性约束**　业务方法适合写入 Skill，身份、时间、数据权限、证据绑定和发送幂等由程序判定。不要让一条提示词承担程序必须执行的拒绝逻辑。
- **可恢复性和便利性**　停机、暂存、指纹核对和备份增加部署成本。换来的能力是出现漂移能拒绝覆盖，失败后能定位受影响资源。用户私有数据不应随版本回退被清除。
- **证据和解释**　语义映射、查询回执和分析判断各自记录依据。业务定义变化时先定位变化发生在哪一层，避免把业务问题误修成图表问题。

## 8. 维护证据和阅读顺序

- 结构入口见 docs/ARCHITECTURE.md、plugins/README.md、scripts/build.mjs。部署行为对照 docs/DESKTOP-INSTALLATION.md、docs/UPGRADE-AND-ROLLBACK.md 与 deployment/desktop/suite.mjs。
- 业务回归见 tests/behavior.test.mjs。分析师配置、工具和模拟宿主见 profiles.test.mjs、host.test.mjs。退役检查见 maintenance.test.mjs。旧文件事务见 desktop.test.mjs，新套件事务见 suite.test.mjs。以上测试文件均在 tests/。
- 1.1.0 基线复核过 47 项可移植测试及 851 项发布摘要。六个归档解包后的文件内容与重建结果一致，跨工具链压缩字节有差异。历史数字只用于对照，不作为后续版本固定通过阈值。
- docs/ACCEPTANCE.md 记录原交付方的 macOS 隔离验证。当前文档没有新增真实飞书、企业账号、生产数据库或 GUI 联调结论。每次维护重新记录本次证据，不能继承上一版“通过”的结论。

## 附录 A · 源码目录逐项索引

以下从 1.1.0 源码 ZIP 实际路径生成。每行列出直接文件的代表项，子目录另列。带 references 的目录用于对应 Skill 的按需参考资料，能否访问仍取决于白名单。新增或移除目录时同步维护本表、相应职责表和变更记录。

| 源码路径 | 直接文件数 | 代表文件或下级职责 |
|---|---:|---|
| `adapters/` | 0 | 组织子目录 dsh、feishu、mcp |
| `adapters/dsh/` | 27 | `bindings.js`、`chat-lifecycle.js`、`chat.js` 等 |
| `adapters/feishu/` | 8 | `analysis-csv.js`、`csv-export.js`、`feedback.js` 等 |
| `adapters/feishu/renderer/` | 6 | `feishu-output.js`、`identity.js`、`index.js` 等 |
| `adapters/mcp/` | 4 | `agent-tool.js`、`gateway-mcp.js`、`ontology-stdio.js` 等 |
| `config/` | 0 | 组织子目录 defaults、examples、schemas |
| `config/defaults/` | 1 | `desktop-pnpm-lock.reference.yaml` |
| `config/examples/` | 1 | `procurement.profile.template.json` |
| `config/schemas/` | 2 | `analyst-profile.schema.json`、`deployment-binding.schema.json` |
| `deployment/` | 0 | 组织子目录 desktop、migrations |
| `deployment/desktop/` | 9 | `cli.mjs`、`host.mjs`、`journal.mjs` 等 |
| `deployment/migrations/` | 4 | `1.0.0.json`、`1.0.1.json`、`macmini-drift.json` 等 |
| `docs/` | 13 | `ACCEPTANCE-1.0.1.md`、`ACCEPTANCE.md`、`ADD-NEW-ANALYST.md` 等 |
| `domains/` | 0 | 组织子目录 ace、marketing |
| `domains/ace/` | 0 | 组织子目录 skills |
| `domains/ace/skills/` | 0 | 组织子目录 ace-data-analysis |
| `domains/ace/skills/ace-data-analysis/` | 1 | `SKILL.md` |
| `domains/ace/skills/ace-data-analysis/references/` | 1 | `ace-memory.md` |
| `domains/marketing/` | 1 | `ads-scope.js` |
| `domains/marketing/skills/` | 0 | 组织子目录 market-analysis |
| `domains/marketing/skills/market-analysis/` | 1 | `SKILL.md` |
| `domains/marketing/skills/market-analysis/references/` | 1 | `market-memory.md` |
| `packages/` | 0 | 组织子目录 analysis-model、authorization、connectors、contracts、evidence、knowledge、presentation、query |
| `packages/analysis-model/` | 7 | `analysis-result.js`、`api.js`、`docx_export.py` 等 |
| `packages/authorization/` | 3 | `delivery-window.js`、`expiry-notice.js`、`turn-grants.js` |
| `packages/connectors/` | 0 | 组织子目录 gateway、openmetadata |
| `packages/connectors/gateway/` | 8 | `authorization-catalog.js`、`gateway-client.js`、`inspection.js` 等 |
| `packages/connectors/openmetadata/` | 3 | `metadata-query-core.js`、`openmetadata-client.js`、`production-metadata.js` |
| `packages/contracts/` | 6 | `AnalysisDraft.schema.json`、`AnalysisResult.schema.json`、`Insight.schema.json` 等 |
| `packages/evidence/` | 6 | `chart-binding.js`、`chart-evidence.js`、`decimal-math.js` 等 |
| `packages/knowledge/` | 7 | `ontology-core.js`、`ontology-enrichment.json`、`ontology-enrichment.schema.json` 等 |
| `packages/knowledge/mapping/` | 8 | `contracts.js`、`discovery.js`、`lifecycle.js` 等 |
| `packages/presentation/` | 11 | `bot.mjs`、`compose.mjs`、`feishu.mjs` 等 |
| `packages/query/` | 5 | `business-calendar.js`、`calendar-periods.js`、`query-coverage.js` 等 |
| `plugins/` | 1 | `README.md` |
| `plugins/analyst/` | 3 | `cordis.patch.yml.tmpl`、`entrypoints.json`、`package.template.json` |
| `plugins/shared-feishu-card/` | 8 | `cordis.patch.yml`、`feishu-output.js`、`identity.js` 等 |
| `profiles/` | 0 | 组织子目录 ace-analyst、manufacturing-analyst、market-analyst、query-agent-test、warehouse-analyst |
| `profiles/ace-analyst/` | 1 | `profile.json` |
| `profiles/manufacturing-analyst/` | 1 | `profile.json` |
| `profiles/market-analyst/` | 1 | `profile.json` |
| `profiles/query-agent-test/` | 1 | `profile.json` |
| `profiles/warehouse-analyst/` | 1 | `profile.json` |
| `scripts/` | 10 | `build.mjs`、`files.mjs`、`host-smoke.mjs` 等 |
| `skills/` | 1 | `allowlist.json` |
| `skills/aggregation-query/` | 1 | `SKILL.md` |
| `skills/aggregation-query/references/` | 3 | `aggregation-checks.md`、`analysis-datasets.md`、`statistical-validation.md` |
| `skills/create-viz/` | 3 | `LICENSE`、`SKILL.md`、`SOURCE.json` |
| `skills/create-viz/references/` | 2 | `CONNECTORS.md`、`upstream-skill.md` |
| `skills/csv-export/` | 1 | `SKILL.md` |
| `skills/data-visualization/` | 3 | `LICENSE`、`SKILL.md`、`SOURCE.json` |
| `skills/data-visualization/references/` | 1 | `upstream-skill.md` |
| `skills/detail-query/` | 1 | `SKILL.md` |
| `skills/detail-query/references/` | 1 | `detail-validation.md` |
| `skills/diagnostic-decision/` | 1 | `SKILL.md` |
| `skills/diagnostic-decision/references/` | 2 | `causal-decision.md`、`decomposition.md` |
| `skills/insight-analysis/` | 1 | `SKILL.md` |
| `skills/insight-analysis/references/` | 1 | `lifecycle.md` |
| `skills/metadata-query/` | 1 | `SKILL.md` |
| `skills/metadata-query/references/` | 1 | `asset-validation.md` |
| `skills/metric-query/` | 1 | `SKILL.md` |
| `skills/metric-query/references/` | 1 | `metric-validation.md` |
| `skills/ods-postgres/` | 1 | `SKILL.md` |
| `skills/ontology-context/` | 1 | `SKILL.md` |
| `skills/ontology-context/references/` | 3 | `evidence-adapter.md`、`mapping-resolver.md`、`mcp-contract.md` |
| `skills/process-analysis/` | 1 | `SKILL.md` |
| `skills/process-analysis/references/` | 2 | `cohort-funnel.md`、`temporal-state.md` |
| `skills/statistical-analysis/` | 1 | `SKILL.md` |
| `skills/computational-analysis/` | 1 | `SKILL.md` |
| `skills/qadataskills/` | 1 | `SKILL.md` |
| `skills/qadataskills/references/` | 6 | `analytical-methods.md`、`cases.md`、`framework-generation.md` 等 |
| `skills/relational-query/` | 1 | `SKILL.md` |
| `skills/relational-query/references/` | 2 | `execution-validation.md`、`join-patterns.md` |
| `skills/response-presentation/` | 1 | `SKILL.md` |
| `skills/response-presentation/references/` | 3 | `analysis-model.md`、`delivery-decisions.md`、`presentation-contract.md` |
| `skills/source/` | 1 | `SKILL.md` |
| `skills/source/references/` | 1 | `tools.md` |
| `tests/` | 8 | `baseline.json`、`behavior.test.mjs`、`desktop.test.mjs` 等 |

### 生成目录如何对应源码

- `dist/plugins/` 存档六个安装包及 index.json。根 release.json 关联发行版本，SHA256SUMS 用于内容校验。
- `dist/<分析师ID>/plugin/` 放声明、入口和公共运行代码。其下 adapters、packages、domains 的子目录继承相应源码职责，analysis-model 兼容入口保留原公开路径。模板变量已展开，不能反向编辑这些文件。
- `dist/<分析师ID>/skills/` 展开公共和领域技能及其参考资料。每个目标的 manifest.json 记录受管文件，不能把分发总数当作模型可调用数。
- `dist/shared-feishu-card/plugin/` 放共享卡片包和构建注入的标签清理逻辑。没有独立分析师技能工作区。
