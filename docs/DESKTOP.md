> 本文保留为 1.0.x 旧文件事务说明。1.1.0 使用 [安装指南](DESKTOP-INSTALLATION.md) 和 [升级与回退](UPGRADE-AND-ROLLBACK.md)。

# DSH 桌面版升级与回退

## 适用范围

适用于已经安装原五个插件和 Skills 的同一 macOS 用户。该工具执行整体升级，依赖原宿主及其运行配置。新机器先按团队既有方式准备 DSH Desktop、插件依赖、机器人绑定与 Python 环境。不要将解压目录直接覆盖 ~/.dsh，也不要在桌面插件目录执行 npm ci。

- 插件目录为 `~/.dsh/profiles/desktop/node_modules/<plugin>`。
- 技能目录为 `~/.local/state/<state>/empty-workspace/.dsh/skills`。测试插件使用 dsh-desktop-gateway 状态目录，ACE 保留 dsh-market-analyst-1c0c。准确对应关系见 profiles。
- 默认解释器为 `~/.dsh/venvs/data-analysis-viz/bin/python`。可通过 DSH_PRESENTATION_PYTHON 指定绝对路径。桌面进程和终端需要使用相同配置。图像渲染需要 Pillow、Matplotlib 和可用中文字体。
- 插件依赖及固定版本见 plugins/analyst/package.template.json。dsh-shared-feishu-card 为宿主提供的 peer。根锁文件只覆盖构建工具。目标机仍需验证 DSH 自带 Node 支持模块导入映射及 node:sqlite。
- 首次升级对照 deployment/desktop/original.json，后续对照 ~/.data-agent/desktop/current.json。缺文件、哈希差异、同名未托管文件、受管路径中的符号链接都会阻止写入。先核实实际版本和本机定制，保留原文件。请勿改清单绕过检查。

## 执行顺序

1. 在解压目录运行下面的命令。预检检查本机插件、技能、文件权限、绑定身份、凭据文件是否存在、Node 模块解析和 Python 包可用性。不会发送飞书消息或连接数据服务。

```sh
npm run verify
npm run deploy:status
npm run deploy:preflight
npm run verify:render
npm run deploy:desktop
```

最后一条缺省为预览。status 的 installed 为 null 时检查 problem、pending 和 locked。预检无法证明真实令牌有效、插件已能在 DSH 内加载或服务可达。运行前另行备份桌面环境、依赖、配置和数据，按公司要求保管。脚本只备份受管文件。

2. 获准切换后，暂停入口，等待在途请求退出，完整退出 DSH Desktop。确认其进程及自动重启任务已经停止。参数 --desktop-stopped 表示操作者确认，工具不会自行关闭或检测桌面应用。

```sh
npm run deploy:desktop -- --apply --desktop-stopped
npm run deploy:verify
```

脚本先备份五套受管文件到 `~/.data-agent/desktop/backups/<编号>`，再记录待执行事务，逐文件替换并校验，最后更新清单。普通异常触发自动恢复。五套替换过程需要停机，文件系统没有跨目录整体原子切换。保留返回的备份编号。插件内部原有 node_modules、未托管技能、会话库、凭据和日志不参与替换。verify 校验安装文件，不代表宿主加载成功。

3. 重新打开桌面应用，先在获准的测试会话检查机器人和租户、群聊提及与回复目标、Skill 预载、授权目录、受限查询、图表与 CSV。长任务应能在第 15 分钟用本轮证据作图，第 20 分钟停止。确认同一事件只回一次，抽查飞书回执和落地审计。确认五个插件实际加载后再恢复业务入口。

## 回退或意外中断

出现错绑、范围异常、重复回复或加载失败，关闭入口和桌面应用。一次 rollback 恢复上次切换前的受管文件。回到原始快照后，仓库的执行期限恢复为 10 分钟，市场与仓库的旧展示状态也恢复为 10 分钟。

```sh
npm run deploy:rollback -- --apply --desktop-stopped
npm run deploy:verify
```

若升级进程意外终止，保持桌面关闭。先查看 status。只有确定没有正在执行的部署时才运行 recover。它依据 pending.json 回到该次操作开始前的文件状态。失效锁可恢复，运行中的进程锁、外部修改或备份损坏会阻止覆盖。保存现场并检查冲突文件，避免手工删除备份或日志。

```sh
npm run deploy:status
npm run deploy:recover -- --apply --desktop-stopped
npm run deploy:verify
```

恢复完成后再启动 DSH 验证旧版。回退不重置会话或业务数据。桌面应用重新安装插件可能覆盖本地版本，升级 DSH 后再次运行 deploy:verify。
