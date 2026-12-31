# Data Agent Plugin Suite 1.1.0

面向 DeepSeek Harness Desktop 的企业问数插件：ACE、制造、市场、仓库、问数测试，以及共享飞书卡片。五个分析师由一份公共业务核心生成；每套的应用身份、状态、Skills、授权和发送目标保持隔离。

## 构建与验证

```sh
npm ci --offline --ignore-scripts --no-audit --no-fund
npm run verify                   # 构建 npm Bundles、运行测试并检查发布内容
npm run doctor                   # 只读诊断当前工作站，不发送消息
npm run build:release            # 源码和插件 ZIP 写到 ../release/
```

对目标 Desktop 先启动一次让宿主初始化 Profile，然后完整退出。部署默认预览；首次安装不启用业务机器人：

```sh
npm run desktop:install -- --analyst query-agent-test
npm run desktop:install -- --analyst query-agent-test --apply --desktop-stopped
npm run desktop:status
```

用 `--all` 选择全部分析师；用 `--home /绝对路径` 指定隔离的用户主目录。启用前需完成独立的应用绑定和凭据配置。请勿把任何一个 SQL 令牌当作五个分析师的共享凭据。当前验证针对 **DSH Desktop 0.4.0-rc.2 / macOS ARM64**。Linux CI 只运行源码、构建与模拟回归。

- [架构与插件登记](docs/ARCHITECTURE.md)
- [首次安装、配置、离线安装](docs/DESKTOP-INSTALLATION.md)
- [升级、卸载、回滚、故障恢复](docs/UPGRADE-AND-ROLLBACK.md)
- [开发插件与新增采购分析师](docs/ADD-NEW-ANALYST.md)
- [依赖与宿主版本证据](docs/DEPENDENCIES.md)
- [测试与本次验收](docs/ACCEPTANCE.md)

`dist/` 是生成产物，不是维护源。导入运行时包不会安装或更改 DSH；不要解包覆盖 HOME。部署包不含凭据、会话、不替代 DSH 宿主或 GPU/系统支持。本项目按内部业务资产使用。
