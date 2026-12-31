# 插件源码维护

`analyst/` 是五个独立分析师 Bundle 的唯一装配模板，版本由根工程提供；业务身份由 `profiles/` 维护。`shared-feishu-card/` 是独立的共享输出插件，按其自身版本演进；`sanitize-label.js` 由构建从公共展示包注入。禁止复制业务核心或把平台缓存、机器人账号、会话写进此目录。
