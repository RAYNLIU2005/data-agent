# Data Agent 工程维护入口

开始维护前完整阅读 [agent.md](agent.md)、[CHANGELOG.md](CHANGELOG.md) 和 [架构文档](docs/ARCHITECTURE.md)。修改权威源码，不修改 `dist/`，不提交 node_modules、密码、Gateway 令牌、会话和生产数据。部署只用可审计工具和获准的隔离环境；真实工作站、飞书或生产切换需单独授权。每次有效变更更新 CHANGELOG 并说明验证边界。

接手时先按 [agent.md](agent.md) 的任务表定位权威源码，交接时附验证和回退信息。1.1.0 的安装与回退分别参考 [桌面安装](docs/DESKTOP-INSTALLATION.md) 和 [升级回退](docs/UPGRADE-AND-ROLLBACK.md)。
