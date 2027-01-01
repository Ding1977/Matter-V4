# 架构地图（Matter V4）

> 定位：本项目的**有序地图**。读它了解组成、核心包、主循环、seam 与扩展点；改代码前先读。 不写：类型定义（→ `subsystems/`）、单包细节（→ 包 README）、决策理由（→ Agent Notes）。

## 0. 现状

**当前阶段**：仓库骨架（DSH 的 14 层文档架构、门禁脚本、22 个 DSH skill）已就位；M1 已交付 `@matter/item`（内存内核）与 `@matter/ui-matter`（客户端外壳骨架）；M2a 已交付 `@matter/item-controller` 的 `matterItems` Remote 服务、host 插件与 Typert 契约，SSE 事件流在后续工作包；M5 已交付 `@matter/external` 外部执行体领域、`@matter/external-controller` 的 `matterExternal` Remote / 回调路由与只读 UI 投影（活动 Timeline 四源、执行区外部任务）；M6 WP1 已交付 `@matter/plugin-team` 团队插件（`matterTeams` Remote、`TeamService`、bundle patch 与官方离线挂摘通道）；M6 WP2 已交付 `@matter/plugin-access` 权限插件（`member` 主体、Bearer `mat_` 认证 Provider、Peer 缓存与吊销、`member` policy、`matterAccess` Remote 与成员动作注册 seam）；M6 WP3 已交付 `@matter/plugin-comments` 评论插件（`Comment`、独立 `comment_events` 流、`matterComments` Remote 与可选成员动作注册）；M6 WP4 已交付 `@matter/plugin-notifications` 通知插件（只读轮询决策 watcher、`NotificationAdapter` 与内置 `memory` 适配器、`Notification` 记录与 ack、`matterNotifications` Remote）；M6 WP5 已交付 `@matter/plugin-integration` 集成示例插件（通用 `IntegrationLink` / `IntegrationProvider`、内置 `example` 提供方与 `matterIntegrations` Remote）；M6 WP6 已交付隔离宿主插件挂摘对比验证（`run-m6.mjs` 与证据）；M7 WP1–WP3 已交付七态状态模型、列表视图重做与隔离宿主浏览器真机验收（`run-m7-browser.mjs` 与证据）。

- 设计：`docs/design/agent-first.md`（agent 工作台 + 人的决策台）
- 外部参照：`docs/design/prj-iss-boundary-external-reference.md`（Linear / PMBOK，不是目标模型）
- 底座：DSH（Cordis 微内核）；Matter V4 是 **DSH 插件**，不 fork。

## 1. 目标组成（规划）

| 目录 | 作用（规划） |
|---|---|
| `packages/item/` | 已建：Item 内核（实体、capability、存储端口、事件、查询、派生；内存实现） |
| `packages/item/store/` | 存储端口与 provider（后续） |
| `packages/capability-*/` | capability 插件：children / cycle / phase / milestone / acceptance / progress / … |
| `packages/view-*/` | 呈现层：7 种视图 + 文档详情（client 插件，走 DSH `ui-slots`） |
| `packages/client/ui-matter/` | 客户端外壳（三层、路由、槽位、locale）与视图原型 |
| `packages/bot/bot/` | `@matter/bot`：Bot / Run 实体、存储端口、服务、运行时、重试与升级 |
| `packages/api/bot-controller/` | `@matter/bot-controller`：`matterBots` Remote、Bot home、DSH worker 与 host 插件 |
| `packages/external/external/` | `@matter/external`：外部执行体与任务实体、存储端口、回执状态机、逾期扫描与升级 |
| `packages/api/external-controller/` | `@matter/external-controller`：`matterExternal` Remote、`POST /api/matterExternal/callback` 回执路由、逾期 sweeper 与 host 插件 |
| `packages/plugins/team/` | `@matter/plugin-team`：Team 与成员 actor 插件，`matterTeams` Remote、`ctx.matterTeams`、bundle patch 与可选 `matterAccess` 只读动作注册 |
| `packages/plugins/access/` | `@matter/plugin-access`：`member` 主体与成员目录插件，Bearer `mat_` 认证 Provider、`member` policy、`matterAccess` Remote、`ctx.matterAccess` 与 bundle patch |
| `packages/plugins/comments/` | `@matter/plugin-comments`：Item 评论与独立 `comment_events` 流插件，`matterComments` Remote、`ctx.matterComments`、bundle patch 与可选 `matterAccess` 成员动作注册 |
| `packages/plugins/notifications/` | `@matter/plugin-notifications`：决策队列只读轮询 watcher、`NotificationAdapter` 与内置 `memory` 适配器、`Notification` 记录与 ack 插件，`matterNotifications` Remote、`ctx.matterNotifications` 与 bundle patch |
| `packages/plugins/integration/` | `@matter/plugin-integration`：通用 `IntegrationLink` / `IntegrationProvider`、`IntegrationStore`、内置 `example` 提供方与 `matterIntegrations` Remote 插件，`ctx.matterIntegrations` 与 bundle patch |
| `plugins/` | DSH 宿主侧插件 row（`cordis.patch.yml` insert 一行挂上） |
| `apps/` | 空（Web 用 DSH 的 Web；桌面用 DSH 桌面壳） |

**架构决定见 `docs/design/agent-first.md` §10（底座 DSH）、§11（插件不 fork）、§12（bots 与 agent runtime 分层）。**

## 2. 文档地图

| 文档 | 内容 |
|---|---|
| `docs/design/agent-first.md` | Matter V4 目标形态 + 分层图 |
| `docs/design/product-plan.md` | Matter V4 产品规划（定位、范围、分期 M0–M7、风险） |
| `docs/design/m1-kernel-plan.md` | M1 实施计划（包骨架、接线、工作包、验收、开工前确认清单） |
| `docs/design/remote-contract.md` | M2a 远程契约层技术规格（DTO、Typert RPC、错误映射、SSE 重放、host 挂载） |
| [`docs/design/m2b-decision-spec.md`](design/m2b-decision-spec.md) | M2b 技术规格（`decision` capability、Needs-you 队列、Timeline/Evidence 复用） |
| [`docs/design/m3a-presentation-spec.md`](design/m3a-presentation-spec.md) | M3a 技术规格（列表 / 表格 / 看板、文档详情、线框与 token 表、客户端结构） |
| [`docs/design/m3b-presentation-spec.md`](design/m3b-presentation-spec.md) | M3b 技术规格（进度 / 日历 / 卡片 / 地图四视图、依赖关系 / geo / 排期能力、地图离线方案） |
| [`docs/design/m4-bots-spec.md`](design/m4-bots-spec.md) | M4 技术规格（Bot 实体、`assignment` 能力、派单与 Run 状态机、失败重试与升级、Timeline 回写） |
| [`docs/design/m5-external-spec.md`](design/m5-external-spec.md) | M5 技术规格（外部执行体实体、派单与回执状态机、回调路由与 token 鉴权、证据引用、逾期升级、最小 UI 投影） |
| [`docs/design/m6-plugins-spec.md`](design/m6-plugins-spec.md) | M6 技术规格（插件包与 DSH profile 挂摘、`member` 权限最小通路、团队 / 评论 / 通知 / 集成示例插件、内核不变性与挂摘前后对比验证） |
| [`docs/design/m7-list-view-spec.md`](design/m7-list-view-spec.md) | M7 技术规格（v3 七态状态模型、列表视图重做与真机验收） |
| `docs/design/frontend-plan.md` | 前端规划（客户端三层、槽位、视图分批、数据同步、约束） |
| `docs/cookbook/stage-verification.md` | 每期真机验证步骤与证据要求 |
| `docs/design/item-kernel-spec.md` | Item 内核 + capability 机制的技术规格 |
| `docs/subsystems/item.md` | Item 内核子系统页（类型定义、语义、已知限制） |
| `docs/subsystems/bots.md` | Bot 领域子系统页（Bot / Run 类型、端口、运行时与升级） |
| `docs/subsystems/external.md` | 外部执行体子系统页（Executor / Task 类型、端口、回执状态机与升级） |
| `docs/design/prj-iss-boundary-external-reference.md` | Linear/PMBOK 的 PRJ/ISS 定义（外部参照） |
| `docs/dsh-14-tier-doc-architecture.md` | DSH 的 14 层文档架构（来源） |
| `docs/dsh-gate-parity.md` | 与 DSH 门禁的对齐表 |
| `docs/dsh-gates-adoption-plan.md` | 门禁采用计划 |
| `docs/AGENTS.md` | 文档标准（14 层归属、tutorial/reference、字数预算） |
| `docs/development.md` | 开发说明 |
| `docs/module-graph.md` | 模块图（待填） |
| `docs/dependency-catalog.md` | 依赖目录（待填） |
