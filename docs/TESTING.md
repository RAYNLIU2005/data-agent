# 测试入口

- `npm run verify`：现有业务、模拟宿主与旧事务回归，并覆盖六个 npm 包、配置校验、实际文件事务、失败回滚、中断和重复注册。
- `npm run verify:render`：使用 `DSH_PRESENTATION_PYTHON` 指定环境渲染 PNG，不需要 Gateway 或飞书。
- macOS 隔离宿主：用 `desktop:install` 真实调用 Desktop 自带的 DSH CLI。`scripts/host-smoke.mjs` 必须从 Electron carrier 运行，验证实际补丁合成、解析、六个入口及共享插件生命周期；不登录真实账户或加载生产业务。
- CI 可移植 Job 执行两次构建并比较清单。可选 macOS Runner 验证实际 Desktop，所有 Profile 和 npm 缓存均在隔离临时目录。

测试结果的层级不同：单元/模拟宿主、真实包管理器安装、真实配置解析、真实运行期入口导入、使用无网络替身的 Cordis effect、桌面 GUI 完整挂载、真实飞书/SQL/生产联调不能相互替代。详见 [验收](ACCEPTANCE.md)。
