# 宿主、依赖和发布边界

- 核验本机 `/Applications/DeepSeek Harness.app`，版本 **0.4.0-rc.2**。`Contents/Resources/runtime/versions.json` 和实际 Electron carrier 确认 Node **24.22.3**、pnpm **11.28.5**，宿主 Electron **44.11.5**；Node SQLite 在真实宿主载体验证。
- 安装器调用宿主 `runtime/cli/bin/dsh`，其 Desktop CLI 从 `app.asar` 运行 `dsh plugin --profile desktop` 并调用自带 pnpm。旧机器上单独安装的 `dsh` CLI 不一定有管理 Desktop Profile 的权限。以本机 `--help`、`dsh-desktop-host/lib/cli.js`、`@deepseek-ai/dsh-plugin-manager`、`@deepseek-ai/dsh-app-boot` 的已安装实现为准。指定的 GitHub 文档路径未能公开取得，不以猜测替代本地官方实现。
- `package.json` 的 `dsh.bundle.patch` 声明 Cordis Patch。`package.json#dsh.profile.bundles` 是层顺序。`add` 自动登记新 Bundle，`remove` 去除其依赖与注册；套件只在 staging 调用这些操作，再提升到目标 Profile。目标启用前校验与宿主合成一致的 Bundle 顺序。
- 官方 `@deepseek-ai/dsh-im-bundle@0.4.0-rc.2` 是 Profile 平台前置条件。自研包不是它的替代。实装解析显示 Cordis **4.3.0**、IM Core **5.1.0**、Satori **4.1.0**；1.0.1 使用的旧 IM Core/Satori 组合不继续当成这版宿主共享 ABI。分析师仅使用必要的图像缓存、Satori element 和宿主服务，不自行安装另一个 Cordis 宿主。`dsh-shared-feishu-card` 是分析师的 peer，作为 Profile 直接依赖安装一次。
- MCP SDK 固定 **1.31.0**，三个 Markdown 解析包固定于插件声明；生产运行源码不直接依赖主工程的开发工具。根 `package-lock.json` 是无第三方构建依赖的源码锁。宿主 pnpm 会在目标 Profile 写入实际的传递依赖锁。`config/defaults/desktop-pnpm-lock.reference.yaml` 是经过测试的完整参考锁；干净离线种子复用已审计解析结果，普通联网 Profile 的其他插件允许自行锁定。正常联网安装解析 registry，因此可能得到与参考锁不同的间接补丁版本；支持矩阵不外推至未验过的 DSH 版本。
- `dist/plugins/` 是六个 npm 发布 Bundle；平台缓存不是 node_modules 备份，单独生成版本/摘要索引。公开依赖包的署名和许可证原样保留；内部插件和业务数据不对外发布。Python 绘图 wheel 另附清单/哈希，需自备 macOS ARM64 CPython 3.11 与系统中文字体，wheel 中的 NumPy 要求 macOS 14 或更新。
- Node Bundle 模块解析、Cordis 入口和 npm 文件打包经过真实验证；Windows 和 Linux 的 Desktop 部署不在本 release 支持矩阵。Linux CI 只运行可移植离线业务回归和构建。
