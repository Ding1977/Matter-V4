# Matter V4

**agent 工作台 + 人的决策台。** 人提出想法/意图，bots 在 Matter 里拆解、管理、协调、监督；需要判断的地方升级到人，人只拍板。

- 设计笔记：[`docs/design/agent-first.md`](../docs/design/agent-first.md)（从 linmo 的 memory/matter-agent-first-design.md 提炼）
- 底座：DSH（Cordis 微内核），Matter V4 走**插件**开发，不 fork。
- 核心：**Item**（唯一实体）+ **capability 插件**（children / cycle / phase / milestone / acceptance / progress / …）+ **呈现层**（7 种视图 + 文档详情）+ **Matter-Bots**。
- 旧版 v3（`Ding1977/Matter-V3`）冻结为 legacy，测试数据不迁移。

下面先空着——等第一版初始化完成再写。
