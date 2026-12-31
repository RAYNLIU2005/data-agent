# Data Agent 工程维护入口

开始维护前完整阅读 [agent.md](agent.md)、[CHANGELOG.md](CHANGELOG.md) 和 [架构文档](docs/ARCHITECTURE.md)。修改权威源码，不修改 `dist/`，不提交 node_modules、密码、Gateway 令牌、会话和生产数据。部署只用可审计工具和获准的隔离环境；真实工作站、飞书或生产切换需单独授权。每次有效变更更新 CHANGELOG 并说明验证边界。
