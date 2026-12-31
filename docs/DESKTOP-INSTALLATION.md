# DSH 桌面版：首次安装、配置、启用和离线安装

## 1. 准备宿主及 Profile

安装 macOS ARM64 DSH Desktop **0.4.0-rc.2**，打开一次初始化 `~/.dsh/profiles/desktop` 后完整退出。维护 CLI 需要 Node.js 24。`--home` 专为另一个真实或隔离主目录设计，目标目录必须已存在且具备宿主初始化的 `.dsh/profiles/desktop/package.json`。使用同一个 HOME 启动隔离环境；不要仅改 `DSH_HOME` 却仍复用生产的 `~/.local/state`。

```sh
npm run doctor
npm run desktop:install -- --all                # 计划，不写入
npm run desktop:install -- --all --apply --desktop-stopped
npm run desktop:verify
```

选装时用 `--analyst warehouse-analyst`、`--analyst market-analyst` 等代替 `--all`。命令使用 Desktop 自带的 `dsh plugin --profile desktop add ...`，在隔离的 staging Profile 运行 pnpm。文件、工作区及新 Profile 清单验证完成后才提升，原 Profile 中未参与的设置与业务数据不参与替换。新安装的业务 Bundle 保持禁用，即使宿主 CLI 在 staging 自动登记了 Bundle。非 npm 公共 registry、本地链接或 workspace 自定义依赖的 Profile，若无法安全重放，将拒绝写入。

## 2. 配置环境（不是改 DSH Profile）

```sh
npm run desktop:configure -- --analyst query-agent-test
npm run desktop:configure -- --analyst query-agent-test --apply --desktop-stopped
npm run desktop:configure -- --analyst query-agent-test --from /安全路径/binding.json --apply --desktop-stopped
```

首次安装缺少环境时已经生成待填写模板。`~/.dsh/data-agent/environments/<analyst>/binding.json` 按 `config/schemas/deployment-binding.schema.json`：仅填写正确的 `tenantKey`，需要时明确 `mappingEnvironment`，其余身份和受信目标应与模板一致。三个凭据分别在同目录 `secrets/feishu`、`secrets/execution`、`secrets/openmetadata`，用受控渠道写入、chmod 600，不通过命令行明文、ZIP、日志、配置 JSON 或版本库分发。已有旧版绑定在不存在新环境目录时保留兼容读取。测试应用仍受固定会话/发送人与能力范围限制。不要在两台机器同时启用同一飞书机器人身份。

Gateway 与 OpenMetadata 目标受身份和地址校验。`query-agent-test` 的测试绑定可以将 `gateway` 设置为 `http://127.0.0.1:8080`，并将该本地 Gateway 签发的 SQL 执行令牌写入权限为 `600` 的 `secrets/execution-local`。切换地址后重启 Desktop。生产地址继续读取 `secrets/execution`。日志及工作区状态在各分析师自己的 `~/.local/state/<state>/`。绘图配置为 `DSH_PRESENTATION_PYTHON=/绝对路径/bin/python`，或 `<DSH_HOME>/venvs/data-analysis-viz/bin/python`。20 分钟授权、重试及业务工具权限由源码控制。

## 3. 注册启用

```sh
npm run desktop:enable -- --analyst query-agent-test --apply --desktop-stopped
npm run desktop:verify -- --analyst query-agent-test
```

`desktop:register` 与 `desktop:enable` 同义：目前宿主对这个 Profile 的注册值就是启动加载名单，所以不伪造一个可独立于启用的 DSH 注册状态。验证身份、凭据、官方 IM 版本、Bundle 及运行依赖后排序写入 Profile。打开 Desktop 后仍需验收真实加载、平台身份、回执及受限只读查询。`desktop:disable` 只移出所选分析师的加载名单；不改凭据或历史。如需停止对应连接器已持久化的飞书连接，在确认没有其他使用者后用宿主 UI 单独管理，不通过此工具删除机器人。

## 4. 离线

解压 `Data-Agent-1.1.0-Offline-macOS-arm64.zip` 后，使用同一版本 Desktop、自带 pnpm 和包含 npm 缓存索引的 `pnpm-seed/`：

```sh
npm run desktop:install -- --all --offline-seed "$PWD/pnpm-seed" --apply --desktop-stopped
```

种子与平台、Desktop 版本、pnpm 版本和全部插件摘要绑定。已有其他插件的 Profile 可能还需要它们自己的缓存；缺失依赖应当失败而不是联网回退。不覆盖其他 Profile 的 pnpm 缓存。`--offline` 可独立使用已有套件缓存，但未准备 registry 元数据时不能解析未安装依赖。

此包不包含 DSH 应用、Python 解释器、企业连接凭据或字体。绘图需要受支持的 Python、Pillow、Matplotlib 和中文字体；如交付含 `python-wheels/`，可按其中的锁安装。离线指插件和依赖安装，业务 SQL、元数据、飞书消息仍需访问各自服务。卸载需联网以保留 pnpm 的供应链策略检查；回滚上一次套件事务不依赖网络。

离线绘图（适用于 macOS 14+ ARM64、CPython 3.11）：

```sh
python3.11 -m venv ~/.dsh/venvs/data-analysis-viz
~/.dsh/venvs/data-analysis-viz/bin/python -m pip install --no-index \
  --find-links "$PWD/python-wheels" --require-hashes -r "$PWD/python-wheels/requirements.txt"
```
