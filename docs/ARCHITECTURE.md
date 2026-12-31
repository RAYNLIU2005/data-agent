# 架构、插件登记与生命周期

```text
DSH Desktop / Cordis → DSH Bundle 插件 → adapters/{dsh,mcp,feishu} → packages/*
                          ↑                                  ↓
                 profiles + skills + domains       Gateway / OpenMetadata
```

| 目录 | 权威职责 |
|---|---|
| `plugins/analyst/` | 五套分析师共用的 npm 声明、Cordis Patch、公开入口映射；不存业务逻辑 |
| `plugins/shared-feishu-card/` | 共享输出插件源码，安装标识 `dsh-shared-feishu-card`；由宿主装配一次 |
| `profiles/` | **Data Agent Analyst Profile**：身份、状态、Preset、Skill/业务差异；不是 DSH Profile |
| `packages/` | 分析模型、契约、授权、证据、查询、目录连接器和展示规则 |
| `adapters/` | DSH 事件和生命周期、MCP 注册、飞书出入站、受信交付 |
| `skills/`, `domains/` | 公共和业务域专业 Skill；白名单控制可被模型读取的引用。未增加总控 Skill |
| `config/` | 配置 Schema；宿主依赖验证时的参考锁 |
| `deployment/` | DSH CLI 适配、配置模板、安装事务、迁移指纹、锁与回退 |
| `scripts/`, `tests/` | 构建、校验、缓存提取、宿主冒烟与回归 |
| `dist/` | 由构建生成内嵌公共源码的包、Skills、清单及 SHA-256；禁止手改 |

| 工程 ID | DSH Bundle 名称 | Skills |
|---|---|---:|
| `shared-feishu-card` | `dsh-shared-feishu-card` | — |
| `ace-analyst` | `dsh-market-analyst-1c0c` | 19 |
| `manufacturing-analyst` | `dsh-manufacturing-analyst` | 18 |
| `market-analyst` | `dsh-market-analyst` | 20 |
| `query-agent-test` | `dsh-desktop-gateway-probe` | 18 |
| `warehouse-analyst` | `dsh-warehouse-production` | 18 |

每个发布记录由 `profiles` 和 `plugins` 生成，实际宿主注册顺序以 DSH Profile 的 `package.json#dsh.profile.bundles` 为准。部署环境的 URI 和私有文件独立于两类 Profile。官方 IM Bundle 提供 `im` 和 `imConnector`；按「官方 IM → 共享卡片 → 分析师」排序。

共享卡片与分析师渲染器有不同的职责：前者提供宿主默认输出登记；后者是分析师独立的、受原轮次和证据约束的输出。分析师不注册共享卡片 ID。只合并确实等价的标签清理函数；正文提取、图表类型、发送截止、CSV、分页及降级策略保留原语义，不能把公共宿主输出套到绑定了查询授权的分析回复上。确认仍由发送回执决定。

运行期由 Cordis `apply`、注入和 `effect` 承载，不引入新调度框架。插件实例去重、停止接单、等待在途、资源释放由各自的 Cordis fiber 拥有。部署工具用确认停机和安全重启切换，不提供未经验证的热插拔 API。`status` 只说明文件、配置和注册状态，不把它称为「已加载」。

统计工具按当前分析师的已验证轮次绑定分组回执。可选方法、降级与验收见[自主分析验证](AUTONOMOUS-ANALYSIS.md)。
