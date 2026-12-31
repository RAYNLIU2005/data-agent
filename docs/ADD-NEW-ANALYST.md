# 插件开发：新增「采购分析师」示例

采购分析师未随本版构建或注册。先拿到批准的飞书独立应用、Gateway 受信租户/身份绑定和数据范围。不要把它设成生产分析师的别名，也不要复用另一个应用的执行凭据。

1. 用 `config/examples/procurement.profile.template.json` 查装配字段。为采购新增 `profiles/procurement-analyst/profile.json`，补齐经过审查的姓名、独立 `cli_…` 应用、`dsh-procurement-analyst`、状态目录、入口、输出、Preset、工具围栏、`metadataPolicy` 等。参考 `profiles/manufacturing-analyst/profile.json` 的完整字段与权限，不能照搬实际 ID、状态和命名空间。
2. 如需要采购领域 Skill，放在 `domains/procurement/skills/<name>/SKILL.md`，向 `skills/allowlist.json` 声明允许的 `references/`，在 `domainSkills` 选择 `procurement/<name>`。别把采购 Skill 加到公共目录而无意分发给所有分析师。只使用原有 15 个工具；没有确认权限的内容不得默认开放。
3. 改或补 `tests/baseline.json` 的真实验收期望和针对新身份与租户的拒绝用例。装配模板在 `plugins/analyst/`，五套分析师共享的业务代码不要再复制一份。升级绑定、生命周期、命名空间及公开 exports 要独立验证。验证不会自动生成真实凭据。
4. 运行 `npm run verify` 和 `npm run build:plugins`。构建将新增 profile 自动注册到发布清单并产出包；这不会注册到真实 DSH。发布脚本检查全部声明均被打包；新目标仍须补齐验收矩阵。
5. 退出目标 Desktop 后，执行 `npm run desktop:install -- --analyst procurement-analyst` 预览，验证后加 `--apply --desktop-stopped`。配置审批下发的 `binding.json` 和三份独立 0600 凭据。Gateway 与 OpenMetadata 地址仍由受信规则固定。
6. 用 `desktop:enable` 显式注册，启动隔离 DSH，检查宿主加载、现有应用映射、飞书回执、小范围只读查询、超时及其他分析师不受影响。单独升级用 `desktop:upgrade -- --analyst procurement-analyst`；沿用停机、预览、启用前验收和回滚流程。

每类修改都应在唯一维护源进行：Plugin 管装配、Package 管业务规则、Skill 管方法、Analyst Profile 管业务差异、Deployment 管实际安装。禁止编辑 `dist` 或让采购身份默认启用。
