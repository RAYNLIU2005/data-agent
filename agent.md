# Data Agent 维护约定

适用于本项目全部目录、所有维护者和自动化 Agent。目标是让一次修改能被复核、验证和回退，保持五个 DSH Desktop 插件各自的行为与权限。AGENTS.md 只负责引导阅读本文件。实际变更按时间倒序记录在根目录 CHANGELOG.md。

## 工程单元

Plugin（`plugins/`）是 DSH 接入、注册及部署单元；Package（`packages/`）是公共业务能力维护单元；Skill（`skills/`、`domains/`）是专业能力维护单元；Analyst Profile（`profiles/`）是业务装配单元；DSH Profile 是宿主拥有的运行配置；Deployment（`deployment/`）是目标环境、依赖、事务与回滚管理单元；Dist（`dist/`）只存生成产物。禁止提交 node_modules、散落的运行目录或重复维护公共代码。新增分析师遵循 `docs/ADD-NEW-ANALYST.md`。插件变更验证声明、注册、宿主兼容性、依赖、构建和部署；保留旧回归与身份边界。

## 1. 动手前先确定影响面

1. 阅读 README.md、CHANGELOG.md 最近记录和涉及的模块。涉及迁移或部署时先读 docs/MIGRATION.md、docs/DESKTOP.md。文档与代码不一致时，检查真实注册清单、运行配置和测试，记录差异。
2. 在 Git 仓库内先看 `git status --short`、`git diff` 和 `git diff --cached`。解压目录无 Git 时保留原包或源码副本。保护已有工作，禁止用清空工作树、覆盖配置或重置历史的方式消除冲突。
3. 写下本次目标、影响的插件、预期保持的行为、可能失败的路径和验证方法。沿调用链查找直接导入、动态加载、资源路径、工具 Schema、Skills、测试和部署清单。共享模块默认影响五套插件。
4. 修复缺陷先补能复现的测试。按同一业务目的组织修改，避免顺带改名、全库格式化、引入无关依赖。遇到与需求无关的既有问题，单独记录。

## 2. 在正确的位置修改

| 变更 | 唯一维护位置与检查 |
| --- | --- |
| 插件身份、预设、能力开关 | profiles/<工作区>/profile.json 与 plugins/analyst、adapters/dsh。保留插件名、状态目录、绑定来源、预载与测试环境差异 |
| 飞书事件、工具、消息 | adapters/dsh、adapters/mcp、adapters/feishu。chat.js 只做装配，新增逻辑放到对应职责模块 |
| 数据与授权 | packages/authorization、query、connectors、knowledge、evidence。公共模块不得反向依赖 adapters 或某个分析师实例 |
| 分析与展示 | packages/contracts、analysis-model、presentation。改契约后执行 `node packages/contracts/export-schemas.js`，检查四份 Schema 和旧数据兼容性 |
| 公共与领域技能 | skills、skills/allowlist.json、domains、profiles。区分已分发、模型可选、宿主预载。禁止扩大引用路径或复制整套工作区 |
| 构建、升级、恢复 | scripts 和 deployment/desktop。dist 由 npm run build 生成，不直接编辑。保留旧版本文件索引支持升级与回退 |

## 3. 必须保持的行为

- 默认宿主为 DSH Desktop。保留市场、ACE、制造、仓库和测试五套独立插件与现有八个公开导出。各自的会话、授权、查询证据、缓存、附件和交付目标彼此隔离。测试插件不得加载生产元数据模块或生产 ODS 注入逻辑。
- 单轮执行授权只由 packages/authorization/turn-grants.js 定义。消息准入最长 120 秒，首次可信 relay 开始计时，五套均为 20 分钟。重试、作图和本轮 CSV 共用原截止点，不能续期。超时、取消或身份失效后禁止新查询和迟到结果交付。独立 /csv 和外部请求各有自己的限制。
- 保留原身份、租户、会话、群聊提及、发送人、工具围栏和逐次 Gateway 校验。新增或放宽权限须有明确需求、最小授权范围和拒绝测试。禁止绕过网关直连生产数据。任何密钥、原始对话、敏感 SQL 参数及真实业务行不得进入日志、夹具或提交。
- 图表、表格和附件必须使用同轮、同口径、可披露的回执。截断、缺权、口径缺失须明确说明，禁止把样本当全量、把未知当零或混加不同币种。区分生成、发送和确认送达，重复消息不得重复发送。
- ads-summary.js 与 summarize_ads_daily 已退役。不得恢复旧工具、提示或兼容分支。保留 sample-scope.js 对单条四列样例的表、字段和日期检查。普通查询沿用已有授权。删除模块时同步检查源码、Skill 指引、工具目录、展示、测试和五套产物。历史迁移索引和回退摘要保留原名。
- 禁止为让测试通过而跳过断言、泛化白名单或重写旧安装基线。tests/baseline.json 中确需调整的预期逐项审查，记录路径、理由和影响。deployment/desktop/original.json 仅用于识别原始安装。

## 4. 验证与放行

在工程根目录运行。使用 Node.js 24、npm、Python 3。首次准备或锁文件变动后运行第一条命令。

```sh
npm ci --offline --ignore-scripts --no-audit --no-fund
npm run verify
```

- 代码、配置、依赖、Skills 或构建行为变更均执行完整 verify。先跑受影响的专项测试可缩短反馈时间。只修改文档时至少检查链接、示例命令、记录和差异。
- 授权或生命周期变更覆盖到期前 1 毫秒、到期整点、重放、换用户、取消和跨轮。工具变更核对五套注册、可见和调用集合。渲染变更另跑 `npm run verify:render`，记录字体与 Python 环境。
- 迁移变更可用 `SNAPSHOT_DIR=/可信快照绝对路径 npm run verify` 对照旧版。该命令执行快照代码。部署变更必须在临时目录演练正常升级、外部修改拒绝、中断恢复和整体回退。发布候选包需两次构建对比 dist/SHA256SUMS，再解压到新目录复验。
- 失败时查明原因，修复后重跑。未能完成的验证明确标记原因、残余风险和复验办法。离线测试不能证明真实飞书送达或生产环境可用。
- 修改代码本身不授权提交、推送、合并、操作真实桌面或发送外部消息。发布须有明确授权，按 docs/DESKTOP.md 先预检、停机、备份、整体更新再校验。出现错绑、越权、串数据或重复投递时暂停接入并按手册回退。

## 5. 修改记录是交付的一部分

每次有效修改在 CHANGELOG.md 的“未发布”下新增一条，保留已有历史，按需填入下列字段。版本发布时将对应条目归入实际版本，检查 package.json 和 package-lock.json 一致。版本号、提交号和验收结果只能填写真实值。维护规则变化时同步更新本文件。

```md
### YYYY-MM-DD · 类型 · 简短标题
- 维护者与依据：执行者、需求或问题编号（如有）
- 原因与范围：原行为、受影响插件和模块
- 实际改动：关键路径、行为变化及保持不变的约束
- 风险与兼容：权限、接口、配置、旧数据或依赖影响
- 验证：运行命令、结果、证据路径、未验证项
- 回退：可恢复版本、备份或具体撤销范围
```

结束前重新查看差异和未跟踪文件，确认未带入凭据或临时产物。回复维护者时概括实际行为变化、验证结果、风险与回退位置。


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
