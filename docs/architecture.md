# 架构地图

> 定位：本项目的**有序地图**。读它了解组成、核心包、主循环、seam 与扩展点；改代码前先读。 不写：类型定义（→ `subsystems/`）、单包细节（→ 包 README）、决策理由（→ Agent Notes）。

## 1. 组成

| 目录 | 作用 |
|---|---|
| `packages/llm/` | 统一模型网关进程，以及它依赖的目录、价格、余额与 Agent 上游 |
| `packages/storage/` | 词表、块引擎、存储端口与唯一 SQLite provider |
| `packages/pm/`、`packages/kb/` | 项目、工单、保存视图；文档、引用边与仓库文档索引 |
| `packages/identity/` | 授权内核、身份、团队与 DSH 认证宿主 |
| `packages/interaction/` | 评论、事件读侧与内存 presence |
| `packages/agent/` | Agent Channel、Worker、MCP 与两个原生工具 |
| `packages/integration/` | 工单到 GitHub 的单向同步 |
| `packages/api/` | Matter 控制器、独立数据服务与 HTTP 客户端 |
| `packages/client/` | DSH 客户端 bundle 与唯一客户端数据 seam |
| `plugins/` | 宿主侧扩展（DSH、OpenCode、Orca）；不在 workspace，不被 `matter-server` 装配 |
| `apps/web/` | 静态模型设置样张，只被 `build:web` 与门禁构建 |
| `contracts/`、`compat/` | provider 契约源与消费者快照 |
| `scripts/` | 门禁运行器、门禁实现与自测、smoke 与生成脚本 |
| `native/`、`data/`、`design/` | 原生工具链夹具、门禁样例数据、静态设计稿 |
| `default-workspace/` | DSH 上游依赖图查询入口，不是运行时 |

## 2. 核心包

按依赖方向；每个包的配置、语义与限制见其 README。

**存储与业务域**：`@matter/vocab`（值集）→ `@matter/storage`（端口与事务句柄）→ `@matter/storage-sqlite`（唯一 provider）。`@matter/blocks` 是块树权威。`@matter/authorize` → `@matter/identity`、`@matter/team`、`@matter/auth-host`。`@matter/events`、`@matter/comment`、`@matter/presence`；`@matter/references` → `@matter/document`；`@matter/issue`、`@matter/project`、`@matter/saved-view`；`@matter/repo-docs`；`@matter/sync-github`。

**Agent 与 API**：`@matter/agent-channel`（频道域）、`@matter/agent-channel-worker`、`@matter/mcp`、`@matter/tool-issue`、`@matter/tool-project`；控制器 `@matter/{project,issue,document,references,comment,identity,team,realtime,agent-channel}-controller`；`@matter/matter-server`、`@matter/matter-http-client`。

**模型网关**：`@matter/llm-catalog-kit`（契约与键归一）→ `@matter/llm-pricing`（价格解析）、`@matter/llm-catalog`（目录总线）、`@matter/llm-balance`（余额适配器）、`@matter/llm-agent`（Agent 上游骨架）与 `@matter/llm-agent-{qoder,trae,workbuddy}`（三家 vendor 上游）；`@matter/llm-accounting` 只提供本地凭据解析；`@matter/llm-gateway` 是独立进程，没有 Cordis 插件。

**客户端**：`@matter/client-data`（`matterData` 缓存）、`@matter/ui-matter`、`@matter/ui-gateway`、`@matter/ui-agent-channel`、`@matter/ui-workspace-hub`、`@matter/ui-appearance`、`@matter/ui-right-rail`。

## 3. 主循环

**网关目录链**：`createGatewayCatalogSources` 的 `liveSource`（七家标准供应商读 live `/models`，部分失败回退静态种子）与 `agentSource`（三家私有路由经 `AgentCatalogCache`）→ `GatewayCatalog` 内的 `LlmCatalogBus` → `GatewayCatalogStore` 持久化；刷新失败保留上次快照并标 `stale`。

**网关数据面**：`/v1/models` 用 `<provider>/<model>` 命名空间暴露目录；`/v1/chat/completions` 与 `/v1/messages` 先校验虚拟 key，再 `GatewayCatalog.resolveModel`，按供应商类型走字节级 SSE 透传、Anthropic ↔ OpenAI 转换，或 `AgentUpstream.stream()` 转 OpenAI SSE。

**网关治理面**：`/admin/*` 只回环并受 adminKey 与 Origin 约束，覆盖 key、供应商、模型、目录刷新、概览、用量与余额；每次调用追加到按天 JSONL，`PriceCatalog` 按 `gateway.json` 的价格册与手动 FX 写 `cost`，`BalanceAggregator` 聚合七家余额。

**网关消费方**：`@matter/ui-gateway` 把同源 `/matter/gateway/*` 白名单代理到 `/admin/*`；`plugins/oc-model-gateway` 用虚拟 key 拉 `GET /v1/models` 注册 OpenCode provider；`scripts/llm-gateway-dsh-project.ts` 把 `/v1/models` 投影进 DSH profile。契约见 [`subsystems/llm.md`](subsystems/llm.md) 与 `packages/llm/llm-gateway/README.md`。

**Matter 事务链**：`MatterDb.transaction(fn)` → 域包在同一事务写业务表、`activity`、每事件一行 `outbox`、搜索索引、幂等记录与关注/通知；`@matter/references` 同事务刷新 `entity_edge`，创建项目在同一顶层事务嵌套 `createDocument`。`@matter/identity` 不写 `activity` 与 `outbox`，审计由 `identity-controller` 另起事务。正文真相与投影规则见 [`subsystems/pm.md`](subsystems/pm.md)。

**实时链**：outbox → `@matter/events` 游标轮询 → `RealtimeService.follow`（默认 500ms）→ Remote stream、`GET /api/v1/events`、MCP `matter_watch`；可见性按团队、私有文档与频道参与关系过滤。`MatterDb.onCommitted` 无生产订阅者。见 [`subsystems/realtime.md`](subsystems/realtime.md)。

**Agent 通道**：Channel 事务写消息、Handoff 与 outbox 摘要；HTTP、MCP 与 Worker RPC 共用 `createAgentChannelService`；Worker 只收带 `channel.work` scope 的 Bearer PAT。`ChannelScheduler` 与 Webhook 派发器只在 `scripts/agent-channel/host.ts` 装配，`matter-server` 与 `@matter/mcp` 不启动它们。见 [`subsystems/agent-channel.md`](subsystems/agent-channel.md)。

**独立数据服务**：`@matter/matter-server` 直接 `new` 各控制器 Service，注册 8 个命名空间端点、SSE、`/mcp`、Agent 面与 repo-docs 循环；每个 `/api/*` 请求先 `authenticate`，再 `actionOfEndpoint` 与 `decideRequest`。见 [`subsystems/standalone-server.md`](subsystems/standalone-server.md)。

**Bots 会话层**：`dispatch_worker` → `worker_runs` 与 `scheduler_jobs` → `BotScheduler` 租约领取 → `WorkerAdapter` 执行 → 终态写 `worker_runs` 并投影到 Matter Timeline；唤醒走 `mail_outbox` 单飞投递。见 [`subsystems/bots.md`](subsystems/bots.md)。

**插件链**：邮件以块树为真源，`renderEmailHtml` 生成待发 MIME 后经显式队列投递；日历、浏览器与代码讲解各自经宿主 `connection` 或 Typert Remote 传输。见各插件 README。

## 4. Seam

| 能力 | Service Definition | Provider | Consumer |
|---|---|---|---|
| 存储 | `MatterDb` / `MatterTransaction` | `openMatterDb`（`@matter/storage-sqlite`） | 域包、控制器、`matter-server`、MCP |
| 控制器后端 | `XxxBackend = AsyncBackend<Pick<XxxService, …>>` | 本地 `XxxService` 或 `XxxRemoteBackend` | 各 `@Remote` 服务 |
| 独立服务传输 | `MatterHttpClient` / `MatterResult` | `createMatterHttpClient` | `*RemoteBackend`、SSE 代理 |
| 授权 | `decideRequest` / `actionOfEndpoint` | `@matter/authorize` | `matter-server`、MCP、`auth-host`、控制器 |
| Agent Channel | `createAgentChannelService` | `@matter/agent-channel` | 控制器、`matter-server`、`@matter/mcp` |
| Worker | `WorkerChannelClient` / `ChannelWorkerRuntime` | `RemoteWorkerChannelClient`、ACP 运行时 | `ChannelWorker` |
| 事件流 | `createEventStream(db).poll()` | `@matter/events` | `RealtimeService`、SSE、`matter_watch` |
| 实时后端 | `RealtimeBackend` | `RealtimeService` / `RealtimeRemoteBackend` | `matterEvents/follow` |
| 客户端数据 | `MatterTransport` / `MatterClient` | `client-data` 发布 `matterData` | `ui-matter` |
| 面板数据源 | `MatterIssueSource` | Remote 缓存源或样例源 | `ui-matter` |
| 详情块 | `matterDetailBlocks` | `ui-matter` | 功能插件（如 `dsh-bots`） |
| 网关目录源 | `CatalogSource` | 网关 `liveSource` / `agentSource` | `GatewayCatalog` 内的 `LlmCatalogBus` |
| 网关目录存储 | `CatalogStore` | `GatewayCatalogStore` | `GatewayCatalog` |
| Agent 上游 | `AgentUpstream` / `AgentRouteDescriptor` | 三家 vendor 包 | 网关私有路由 |
| 余额 | `BalanceAdapter` | 七家适配器 | 网关 `BalanceAggregator` |
| 价格解析 | `quotePrice` / `PriceBook` | `@matter/llm-pricing` | 网关 `PriceCatalog` |
| 本地凭据 | `resolveOpenCodeKey` / `resolveCommandCodeKey` | `@matter/llm-accounting` | 网关 `CredentialResolver` |
| 网关管理代理 | `registerGatewayProxy` 的 `ROUTES` 白名单 | `@matter/ui-gateway` Host | 网关面板 |
| 服务装配 | `apply(ctx, options)` | 各包 `plugin.ts` 或 `host.ts` | Cordis `Context`；网关与 `matter-server` 不用 |
| 插件传输 | `connection.fetch.register` / `connection.rpc.handle` / Typert Remote | 各插件 Host | 各插件 Client |
| Bot 工具与执行 | `matterBotsToolkit` / `WorkerAdapter` | `dsh-bots` | Bot Home 会话、`WorkerRuns` |

## 5. 扩展点

- 新增网关供应商：扩 `config.ts` 的 provider 联合、`sources.ts` 的解析器与 `server.ts` 的 `providerKind` 分派。
- 新增 Agent 上游：实现 `AgentUpstream` 与 `AgentRouteDescriptor`，vendor 包只翻译 wire 协议；网关侧加 `PRIVATE_PROVIDER_IDS` 与 `private.ts` 映射。
- 新增余额源：实现 `BalanceAdapter`，加入网关的 `defaultBalanceAdapters()`。
- 新增网关价格：改 `gateway.json` 的 `pricing.books` 与 `pricing.fx`，重启后生效。
- 新增网关管理面：加 `/admin/*` 路由，并在 `ui-gateway` 的白名单与面板里开放。
- 新增网关消费方：用虚拟 key 读 `GET /v1/models`，参考 `plugins/oc-model-gateway`。
- 新增业务域：在 `@matter/storage` 加端口、在 `@matter/storage-sqlite` 加迁移与仓储、写域包，再加控制器四件套与 `ENDPOINT_ACTIONS` 映射；SQL 与驱动只在 provider。
- 新增 MCP 工具：在 `tools()` 加 `ToolDefinition`、在 handler 加分派，权限按 action 映射。
- 新增客户端面板：注册 `main` 与 `sidebar.panellist` 槽位，数据经 `matterData` 或自定义 source；详情块走 `matterDetailBlocks`。
- 新增 DSH 插件：写 `cordis.patch.yml` 与 `dsh.client`，Host 用 `ctx.effect` 与 `ctx.inject` 装配，Client 注册槽位与 locale；进 Web profile 要加 `sync-web-profile.mjs` 的白名单。
- 新增 OpenCode 或 Orca 插件：OpenCode 用 `Plugin.define` 或 `gui/plugin.toml` 并登记 `opencode.json`；Orca 在 `orca-plugin.json` 声明贡献，在 worker 注册 panel 与 command。
- 新增 Bot 工具或执行方式：工具进 `toolkit.ts` 的 `homeTools` 并维护所有权索引；执行方式实现 `WorkerAdapter` 并在 `worker-types.ts` 声明。

## 6. 包地图

包清单与 1-hop 依赖用 `node default-workspace/dsh-deps.mjs impact <group/dir>` 查询；本仓新包尚未进入 DSH 上游图，不要手写第二份清单。生成物：[依赖目录](dependency-catalog.md)、[模块图](module-graph.md)。`plugins/` 不在 workspace，依赖图不含它们。

## 维护规则

- 改 `packages/` 前先读本页与目标包 README。
- 类型进 `docs/subsystems/` 对应页，理由进 Agent Notes。
- 不写实现状态标注；仓库布局与包 manifest 是权威。
