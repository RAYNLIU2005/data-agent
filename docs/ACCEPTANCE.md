# Data Agent 1.1.0 重构与验收报告

验证日期：2026-12-31。候选发布 ID：`d908046e2fa678dc035f787f40952a7b48bf7bb8f7a3383b5d831375695059b1`。

## 1. 变更与迁移位置

原先的 1.0.1 能从源码构建五套分析师，但部署要求已有五个插件、依靠既有目录/凭据，飞书共享插件不在工程内，缺少首次安装和按项管理。现在有六个明确的 DSH Bundle，一个公共业务核心，一套 Skill 源、独立的环境配置及带回退能力的安装 CLI。

| 旧位置或职责 | 1.1.0 维护位置 |
|---|---|
| `adapters/dsh/plugin.json`、`entrypoints.json`、`cordis.patch.yml.tmpl` | `plugins/analyst/`，保留公共模板与公开路径 |
| Mac mini 历史 `dsh-shared-feishu-card@1.0.2` | `plugins/shared-feishu-card/`，版本 1.0.3；继续提供宿主输出 |
| 两种输出中的标签清理 | 一份 `packages/presentation/sanitize-label.js`；两条独立发送策略并未合并 |
| 历史绑定的绝对工作站布局 | `adapters/dsh/environment.js` 解析独立环境；没有新环境时兼容旧绑定 |
| 仅全量旧安装事务 | `deployment/desktop/suite.mjs`、`host.mjs`、`journal.mjs` 和版本指纹 |
| 旧文件到 1.0.x 重构的对照 | `docs/file-map.json`；旧验收保留在 `ACCEPTANCE-1.0.1.md` |

完整目录职责与六个 Bundle 见 [架构文档](ARCHITECTURE.md)。保持原应用 ID、状态目录、公开 exports、Preset、Skill 数（18/17/16/16/16）、15 个工具、120 秒准入、20 分钟不可续期授权、回执确认、证据绑定与 CSV 口径。未恢复广告汇总模块，未扩大 SQL 权限。由于原源码目录没有 `.git`，本次用已留存的 1.0.0/1.0.1 ZIP 和旧快照作为可复核的迁移输入，没有伪造原有 Git 历史。

## 2. 实际执行的验证

| 类别 | 结果 | 边界 |
|---|---|---|
| `npm run verify` | 47 项测试通过，包括旧业务回归、模拟宿主、旧事务和新套件事务 | 配置、按项安装、全量计划、重复注册、失败及中断、保护自定义 Skill/数据、回退都有自动化测试；与真实 IM 送达不是一回事 |
| `npm run build:plugins` 连续构建 | 两次 `dist/SHA256SUMS` 完全一致，851 项摘要校验通过 | 含六个 `.tgz`、Skills、清单和索引；只声明同源码/工具链重现 |
| 真实 DSH Desktop 包管理器 | 本机 **0.4.0-rc.2 / Electron 44.11.5 / Node 24.22.3 / pnpm 11.28.5**：隔离 Profile 的联网装包和离线装包完成；匹配官方 IM Bundle | 真实安装及依赖解析已做；显式保持分析师禁用，不将其称为桌面业务可用 |
| 真实宿主配置与入口 | DSH App Boot 合成十层、`ProfileRuntimeResolution` 完成、六个插件入口全部导入；真实 Cordis 的共享输出 effect 已注册及释放，并拒绝错目标 | 宿主组件是真实的，业务连接与输出 I/O 为隔离夹具，未启动生产飞书机器人 |
| 真实历史迁移 | 在隔离 HOME 用原始/留档快照和旧版 ZIP 对问数测试插件选装升级与回退，保留其他旧插件 | 不等于对运行中的五个生产机器人完成切换；没有拿生产配置或凭据做试验 |
| 实际配置、卸载与回退 | 用真实 DSH CLI 在线卸载隔离的问数测试插件，恢复上一事务后重新校验；用脱敏夹具验证了注册顺序及禁用 | 不自动卸载共享卡片或官方 IM，不清历史数据；离线种子不承诺卸载操作 |
| 绘图 | 11 个 wheel 用 CPython 3.11 和 `pip --no-index --require-hashes` 安装，Pillow 1050×680 和 Matplotlib 1275×1049 PNG 实际生成 | 不等于真实飞书图片上传或卡片送达 |
| 真正业务验收 | **未执行** | 未启动实际桌面 GUI 的业务机器人；真实飞书收发、实仓 SQL、OpenMetadata、生产可用性和真实企业账号授权均未验收 |

离线缓存含 npm 公开许可依赖的文件和元数据，不是完整 `node_modules` 或 HOME 快照；首次离线安装目标是与此宿主版本匹配的 macOS ARM64。Python wheel 有单独的哈希锁；宿主、CPython、系统字体及在线业务服务仍是外部前置。启动真实业务前还必须独立核查机器人身份、挂载、租户、受限 SELECT、图表及送达回执。

## 3. 操作与交付

```sh
npm run desktop:install -- --analyst query-agent-test
npm run desktop:install -- --analyst query-agent-test --apply --desktop-stopped
npm run desktop:upgrade -- --all --apply --desktop-stopped
npm run desktop:rollback -- --apply --desktop-stopped
```

三个 ZIP 分别交付工程源码、插件及 Skills、插件+macOS ARM64 离线依赖和 Python wheels。Archive 级哈希见交付目录的 `SHA256SUMS`；npm 包级哈希见 `dist/plugins/index.json`；文件清单见 `dist/SHA256SUMS`。有关启用及恢复细节，见 [安装](DESKTOP-INSTALLATION.md) 与 [升级](UPGRADE-AND-ROLLBACK.md)。

未改动 Mac mini、真实本机 Desktop Profile 或现有生产凭据；无真实业务消息、SQL 或远端推送。保留的风险：覆盖未核验的 DSH 版本、自定义本地链接或第三方 Profile Patch 可能不兼容；真实机器人连接仍由宿主负责，卸载插件不自动删除其既有连接。
