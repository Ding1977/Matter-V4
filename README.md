# Matter V4

**agent 工作台 + 人的决策台。** 人提出想法/意图，bots 在 Matter 里拆解、管理、协调、监督；需要判断的地方升级到人，人只拍板。

- 设计笔记：[`docs/design/agent-first.md`](docs/design/agent-first.md)（从 linmo 的 memory/matter-agent-first-design.md 提炼）
- 底座：DSH（Cordis 微内核），Matter V4 走**插件**开发，不 fork。
- 核心：**Item**（唯一实体）+ **capability 插件**（children / cycle / phase / milestone / acceptance / progress / …）+ **呈现层**（7 种视图 + 文档详情）+ **Matter-Bots**。
- 旧版 v3（`Ding1977/Matter-V3`）冻结为 legacy，测试数据不迁移。

## 目录

- `docs/` — 架构地图（`docs/architecture.md`）、设计稿（`docs/design/`）、DSH 14 层文档架构与门禁
- `.agents/skills/` — 22 个 DSH skill（本地化）
- `scripts/run-gates.ts` — 门禁运行器（`pnpm run check:docs` / `check-all`）
- `packages/` `apps/` `plugins/` — 待建
