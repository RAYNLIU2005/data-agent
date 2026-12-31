# 升级、卸载、回滚及故障恢复

1. 备份真实 Desktop 环境，并暂停飞书入口，等待在途退出、完整关闭 DSH。不要改基线哈希或用覆盖整 HOME 的方式解决漂移。
2. 对原始 `d9c9130`、已留档的 Mac mini 变体、1.0.0、1.0.1 或 1.1.x 受管安装，用下列命令预览并应用。未知同名插件、未批准文件漂移、Skill 冲突和不可安全重放的外部依赖会中止。

```sh
npm run desktop:upgrade -- --all
npm run desktop:upgrade -- --all --apply --desktop-stopped
npm run desktop:verify
```

`--analyst warehouse-analyst` 只迁移相应分析师及必要共享包。历史 Profile 的已加载顺序尽量保留；旧版非标准挂接如仍在用户 Patch 内，应核对冲突后再启用新版。已有旧式受管清单没有被删除；1.1.0 后以 `.data-agent/suite/inventory.json` 为准。旧 `deploy:*` 仍服务于旧全量文件事务/旧现场恢复，不要对同一 Profile 混用两套事务。

```sh
npm run desktop:disable -- --analyst query-agent-test --apply --desktop-stopped
npm run desktop:uninstall -- --analyst query-agent-test --apply --desktop-stopped
npm run desktop:rollback -- --apply --desktop-stopped
npm run desktop:recover -- --apply --desktop-stopped
```

卸载只能移除套件拥有且摘要未改的分析师，保留用户 Skill、凭据、会话、日志和数据；共享卡片和官方 IM 不自动删除，以免影响其他插件。回滚恢复上一项实际成功的受管事务，不重置历史数据。若进程中断，保留备份和 `pending.json`，运行 `recover`。有并发修改、活动锁或损坏备份时停止，而不是覆盖。事务备份存于 `.data-agent/suite/transactions/`，需按内部保留策略管理。事务依赖同卷的逐项 rename，不承诺停机期间跨目录瞬时切换。

## 常见问题

- `Desktop Profile missing`：启动目标宿主一次再退出；不要用重置 Profile 的命令绕开。
- `Binding or private credential missing` / `Invalid tenantKey`：检查模板字段和权限，只为正确分析师配置令牌。
- `Managed file missing or changed`：保留现场并比较备份；未授权修改不能自动迁移。
- `Cannot safely stage unrelated local dependency`：当前 Profile 包含无法在隔离目录按原语义复放的内部链接；使用专用 Profile 或在迁移前由管理员处理。
- 已安装但未注册：默认防止连接到真实机器人，配置齐备后再显式启用。
- 已注册但未确认运行：看 DSH 启动审计、Connector 状态和真实回执；不要用文件存在代替联调。
