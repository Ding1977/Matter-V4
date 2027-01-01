# bots

## 职责

`@matter/bot` 是 Bot 领域包：Bot 与 Run 实体、存储端口与内存 provider、BotService / RunService、进程内 FIFO BotRuntime、失败重试与升级纯函数、共享 Bot 事件流与 `bot/*` 错误码；`@matter/bot-controller` 在其上提供 `matterBots` Remote、Bot home 与 DSH worker。领域包只依赖 `@matter/item`，不依赖 DSH、Cordis 或 zod。

## 类型定义

### 实体与 DTO

- `Bot`：`{ id, name, description?, owner, folder, preset, provider?, model?, createdAt, updatedAt }`；`id` 为 `BOT-<n>`，`owner` 固定 `user:owner`，`folder` 唯一，`provider` 与 `model` 成对。
- `Run`：`{ id, itemId, botId, status, attempts, maxAttempts, instructions?, sessionId?, summary?, error?, evidence, escalationItemId?, createdAt, updatedAt }`；`id` 为 `RUN-<n>`，`maxAttempts` 1–5 默认 2，`summary` ≤ 4096 UTF-8 字节，`evidence` ≤ 20 条且单条字段 ≤ 1000 字符。
- `RunStatus`：`'queued' | 'running' | 'succeeded' | 'failed' | 'escalated'`；`RunError`：`{ code, message }`，`code` 取 `worker/failed | worker/timeout | worker/unavailable | worker/invalid-result`；`EvidenceRef`：`{ kind: 'deliverable' | 'session' | 'text', label, value }`。
- `RunQuery`：`{ itemId?, botId?, status?, limit?, cursor? }`；`RunPage`：`{ runs, next? }`；`RunEventQuery`：`{ itemId?, botId?, runId?, since?, limit? }`；`RunEventPage`：`{ events, next? }`。
- 事件：`RunEventKind` 取 `bot/created`、`run/queued`、`run/started`、`run/failed`、`run/succeeded`、`run/escalated`；`NewBotEvent` 为 `{ kind, itemId?, runId?, botId, payload }`，`RunStoredEvent` 追加 `seq`，`BotEvent` 为全事件联合。各 payload 带 `actor` 与 `at`（`run/queued`：`attempt`；`run/started`：`attempt`、`sessionId`；`run/failed`：`attempt`、`sessionId`、`error`、`willRetry`、`escalationError?`；`run/succeeded`：`attempt`、`sessionId`、`summary`、`evidence`；`run/escalated`：`decisionItemId`；`bot/created`：`name`、`folder`、`preset`）。

### 端口

- `BotStore`：`insertBot(bot, event?)`、`putBot(bot)`、`getBot(id)`、`getBotByFolder(folder)`、`listBots()`；`MemoryBotStore` 是内存 provider，构造时接收共享事件写入者以原子记录 `bot/created`。
- `RunStore`：`insertRun(run, events)`、`putRun(run, events)`（记录与事件原子写入）、`getRun(id)`、`listRuns(query?)`、`appendEvent(event)`、`readEvents(query?)`；`MemoryRunStore` 持有共享 `bot_events`，`seq` 单调只追加。
- `RuntimeItems`：运行时所需 Item 操作（`get`、`update`、`create`），`ItemService` 满足该形状。

### 服务、运行时与错误

- `BotService`：`createBot(input)`（校验并写 `owner`、`bot/created` 事件）、`getBot`、`listBots`（按 `createdAt`、`id` 升序）。
- `RunService`：`dispatch(itemId, input)`（校验 Item、assignee、Bot、instructions / maxAttempts 与活跃 Run 后创建 `queued` Run）、`getRun`（格式非法抛 `bot/run-not-found`，不存在返回 undefined）、`listRuns`、`events`；`onQueued` 回调通知运行时入队。
- `assignBot(items, bots, input)`：校验 Item 与 Bot 后未挂 `assignment` 则 `attach`、已挂则 `setFields` 写 `assignee = botId`，`actor` 为调用人。
- `BotRuntime`：进程内 FIFO 队列（`maxConcurrentRuns` 默认 1）、`BotWorker` 端口（`run(request)` 返回 `WorkerOutcome`，工厂 `succeed` / `fail`）、`runTimeoutMs` 默认 120000、`enqueue(runId)`、`whenIdle()`、`stop()`（停止接收新 Run 并清空排队，进行中的尝试继续完成）。
- 错误：`BotError` `{ code, message, details }` 与 `isBotError`；`BOT_ERROR_CODES` 7 个：`bot/not-found`、`bot/invalid`、`bot/conflict`、`bot/not-assigned`、`bot/run-not-found`、`bot/run-active`、`bot/home-failed`。
- Controller（`@matter/bot-controller`）：`BotRemoteService` 的 `matterBots` 8 个方法 `createBot` / `getBot` / `listBots` / `assign` / `dispatch` / `getRun` / `listRuns` / `events`；请求 DTO `CreateBotRequest` / `AssignRequest` / `DispatchRequest` 不含 `actor`，wire `Item` 字段为 JSON 值；7 个 `bot/*` 码经 `BotErrorDetailMap` 合并进 `RemoteErrorDetailsMap`。`DshBotWorker` 以 `sessionId = matter-<runId>-<attempt>`、`meta.cwd = <botsRoot>/<folder>`、Bot 覆盖或宿主默认模型调用 `ctx.agents.create`，`followup` 派活 prompt 后 `whenIdle`，超时或中止用 `cancel({ kind: 'hook', reason: 'matter-bot-controller: run timeout' })` 并返回 `worker/timeout`；结束后读会话事件产出 `summary`（最终 assistant 文本，≤ 4096 UTF-8 字节）与 `evidence`（`deliverables/presented` → `deliverable`，追加 `session`）并 `dispose()`。`UnavailableBotWorker` 固定返回 `worker/unavailable`。

## 语义

- **状态机**：`queued → running → succeeded | queued（重试）| failed`，`failed → escalated`；`RUN_TRANSITIONS` 与 `canTransitionRun` 声明合法转换；同一 Item 同时只允许一个 `queued` / `running` Run（`dispatch` 拒绝 `bot/run-active`）。
- **运行推进**：每次尝试 `sessionId = matter-<runId>-<attempt>`，`attempts` 启动时 +1；首次尝试启动时 Item `todo | backlog → in_progress`，成功时 `in_progress → done`，`actor` 均为 `bot:<botId>`；失败与 `retry` 不改 Item 状态；`in_review` 与终态不自动推进；升级 decision Item 默认 `todo`。
- **重试与升级**：`willRetry(attempts, maxAttempts)` 为 `attempts < maxAttempts`；未耗尽回 `queued` 发 `run/failed` 与 `run/queued`；耗尽由 `buildEscalationDecision` 构造 decision Item（`title` 截断 500、`options ['retry','cancel']`、`recommended 'retry'`、`sessionId` 为失败会话、无 `parentId`、`actor bot:<botId>`），成功转 `escalated` 记 `escalationItemId`，失败停在 `failed` 并在 `run/failed` 记 `escalationError`。
- **原子与分页**：`insertRun` / `putRun` 先校验再同时写 Run 与事件，失败时不追加事件；`listRuns` 按 `createdAt`、`id` 降序，游标为 base64url JSON；`readEvents` 按 `seq` 升序，`since` 取 `seq > since`，`next` 为末条 `seq`。
- **Worker 结果校验**：摘要截断到 4096 UTF-8 字节；非法结果、越界 evidence（>20 条或字段 >1000 字符）与未知结果类型按失败码 `worker/invalid-result` 处理；Worker 抛错或拒绝映射 `worker/failed`；超时中止 `AbortSignal` 并记 `worker/timeout`。
- **Remote 与 host**：`resolveCaller` 规则同 item-controller；`assign` 的 `actor` 为调用人、`dispatch` 取 `assignment.assignee` 且不接 `botId`；`ItemError` 与 `bot/*` 映射为带 `details` 的 `RemoteError`；host 插件 `matter-bot-controller`（`inject = ['item']`，`Config { botsRoot?, maxConcurrentRuns?, runTimeoutMs?, retryDelayMs? }`）在 `ctx.get('agents')` 存在时用 `DshBotWorker`，否则 `UnavailableBotWorker`，释放时调用 `BotRuntime.stop()`。
- **Bot home**：`<botsRoot>/<folder>/` 含缺失时写入的 `AGENTS.md` 模板与空 `skills/` 目录，不覆盖已有文件；文件系统失败映射 `bot/home-failed`。

## 已知限制

- 只有内存 provider，无 SQLite 持久化与跨进程恢复。
- 进程内 FIFO 队列，无取消、暂停与重试退避；重启后队列丢失。
- 不支持 Bot 更新与删除；重启后未开始的 Run 不自动恢复；真实 DSH 会话驱动由 `@matter/bot-controller` 的 `DshBotWorker` 提供。
