# external

## 职责

`@matter/external` 是外部执行体领域包：`ExternalExecutor` 与 `ExternalTask` 实体、存储端口与内存 provider、`ExecutorService` / `TaskService` / `ReceiptService`、回执 token 哈希、幂等与乱序状态机、逾期扫描与升级纯函数、共享外部事件流与 `external/*` 错误码。领域包依赖 `@matter/item`（Item 校验、状态推进与升级 decision 创建）与 `@matter/bot`（复用 `EvidenceRef` / `EVIDENCE_KINDS` / 截断纯函数），不依赖 DSH、Cordis 或 zod。

## 类型定义

### 实体与 DTO

- `ExternalExecutor`：`{ id, name, type, description?, endpoint?, owner, createdAt, updatedAt }`；`id` 为 `EXT-<n>`，`type` 为 `human | robot | system`，`owner` 固定 `user:owner`。
- `ExternalTask`：`{ id, itemId, executorId, status, instructions?, deadlineAt, lastReceiptSeq, summary?, evidence, escalationItemId?, createdAt, updatedAt }`；`id` 为 `TASK-<n>`，`instructions` ≤ 2000，`deadlineAt` 默认 `now + 86400000`，`summary` ≤ 4096 UTF-8 字节，`evidence` ≤ 20 条且单条字段 ≤ 1000 字符。
- `ExternalTaskStatus`：`dispatched | accepted | in_progress | completed | rejected | failed | overdue`；`isActiveTask` / `isTerminalTask` / `canTransitionTask` 与 `EXTERNAL_TASK_TRANSITIONS` 声明合法转换；`ReceiptStatus` 为 `accepted | in_progress | completed | rejected | failed`。
- `DispatchInput`：`{ executorId, instructions?, deadlineAt? }`；`DispatchExternalResult`：`{ task, receiptToken }`；`ReceiptInput`：`{ taskId, seq, status, summary?, evidence? }`；`ExternalTaskQuery`：`{ itemId?, executorId?, status?, limit?, cursor? }`；`ExternalTaskPage`：`{ tasks, next? }`。
- 事件：`ExternalEventKind` 取 `external/dispatched`、`external/accepted`、`external/progress`、`external/completed`、`external/rejected`、`external/failed`、`external/overdue`、`external/escalated`；`NewExternalEvent` 为 `{ kind, taskId, itemId, executorId, payload }`，`ExternalStoredEvent`（别名 `ExternalEvent`）为按 `kind` 判别的联合并追加 `seq`；`ExternalEventQuery`：`{ itemId?, taskId?, executorId?, since?, limit? }`；`ExternalEventPage`：`{ events, next? }`。各 payload 带 `actor` 与 `at`（`dispatched`：`executorId`、`deadlineAt`、`instructions?`；`accepted`：`receiptSeq`；`progress`：`receiptSeq`、`summary?`；`completed`：`receiptSeq`、`summary?`、`evidence`；`rejected` / `failed`：`receiptSeq`、`summary?`、`escalationError?`；`overdue`：`deadlineAt`、`escalationError?`；`escalated`：`decisionItemId`、`reason`）。

### 端口

- `ExternalStore`：`insertExecutor(executor)`、`getExecutor(id)`、`listExecutors()`；`MemoryExternalStore` 是内存 provider。
- `ExternalTaskStore`：`insertTask(task, events)`、`putTask(task, events)`（任务与事件原子写入）、`getTask(id)`、`listTasks(query?)`、`appendEvent(event)`、`readEvents(query?)`、`putTokenHash(hash, taskId)`、`getTaskIdByTokenHash(hash)`；`MemoryExternalTaskStore` 持有共享 `external_events`（`seq` 单调只追加）与 token 哈希索引。
- `ExternalItems`：服务所需 Item 操作（`get`、`update`、`create`），`ItemService` 满足该形状。

### 服务、纯函数与错误

- `ExecutorService`：`createExecutor(input)`（校验 name / type / description / endpoint，分配 `EXT-<n>`，写 `owner`）、`getExecutor`（不存在或格式非法返回 `null`）、`listExecutors`（`createdAt`、`id` 升序）。
- `TaskService`：`dispatch(itemId, input, actor)`（校验 Item、执行体、同 Item 活跃任务与参数，写入 `dispatched` 任务、token 哈希与 `external/dispatched`，Item `todo | backlog → in_progress`）、`getTask`（不存在或格式非法返回 `null`）、`listTasks`、`events`。
- `ReceiptService`：`applyReceipt(token, input, { now? }?)`（token → 字段 → `taskId` 匹配 → `seq` 幂等 → 终态 / 逾期 / 转换合法性 → 原子写入 → Item 推进与升级）、`sweepOverdue(now?)`（扫描并标记逾期任务）。
- `buildExternalEscalationDecision(item, task, reason)`：返回 `{ title, capabilities ['decision'], fields { kind: 'decision', prompt, options ['retry','cancel'], recommended: 'retry' }, actor: 'system' }`；无 `sessionId` 与 `parentId`。
- token：`generateReceiptToken()` 生成 32 字节随机 base64url（43 字符）；`hashReceiptToken(token)` 返回 SHA-256 hex。
- 错误：`ExternalError` `{ code, message, details }`、`isExternalError` 与 `httpStatus` getter；`EXTERNAL_ERROR_CODES` 9 个：`external/invalid`、`external/executor-not-found`、`external/task-not-found`、`external/task-active`、`external/task-closed`、`external/transition-invalid`、`external/unauthorized`、`external/token-mismatch`、`external/internal`。

### Controller 契约（`@matter/external-controller`）

- `matterExternal` 7 个 owner-only Remote 方法：`createExecutor(request: CreateExecutorRequest)`、`getExecutor(executorId)`、`listExecutors()`、`dispatch(itemId, request: DispatchRequest)`、`getTask(taskId)`、`listTasks(request?)`、`events(request)`；`CreateExecutorRequest` / `DispatchRequest` 无 `actor` / `owner`；`dispatch` 返回 `{ task, receiptToken }`（明文 token 唯一出口）；DTO 见 `@matter/external-controller/types`。
- 错误映射：`external/*` 9 码与 `ItemError` 经 `RemoteErrorDetailsMap` 声明合并并映射为 `RemoteError`；`resolveCaller` 无 invocation / `owner` → `user:owner`，预留 `member` / `bot`，未知 principal 抛 `UnknownPrincipalError`。
- 回调路由：`POST /api/matterExternal/callback`，exact + `auth: 'anonymous'`；五步为方法（405 + `allow: POST`）→ Bearer token（401 `missing-token` / `invalid-token`）→ body ≤ 65536 字节（413）与 JSON（400）→ 字段/绑定（400 / 403 `token-mismatch`）→ `ReceiptService.applyReceipt`（200 `{ task }`，409 `task-closed` / `transition-invalid`）；错误体 `{ code, message, details }`，响应 `cache-control: no-store`。
- Host 插件 `matter-external-controller`（`inject ['item']`）：内存 store 与三服务、`matterExternal` Remote、`startOverdueSweeper({ intervalMs?, now?, onError? })`（默认 1000ms，`unref()`）与回调路由；`webServer` 缺失或注册失败仅告警；插件释放移除路由并停定时器；`Config` 为 `{ defaultDeadlineMs?, overdueSweepMs?, now? }`。

### 客户端契约（`@matter/ui-matter`）

- `contract/index.ts` 重导出 `@matter/external` 类型；`MatterExternalClient`（`listExecutors` / `getTask` / `listTasks` / `events`）走 `POST /api/matterExternal/<method>` 并复用 `RemoteClientError`；`createMockExternalClient` 含内存执行体 / 任务 / 事件与 `advanceTask`；`toExternalTaskViewModel` / `toExternalExecutionViewModel` 解析执行体名与活跃 / 最新任务。
- `toItemTimelineViewModel` 第四源 `externalEvents` 默认空且旧三参兼容，同刻 `item → run → external → session`；`ItemTimelineEntry` 增 `taskId` / `executorId` / `receiptSeq` / `reason`；`TimelinePanel` 折叠 `external/completed` 证据，`ExecutionPanel` 在活跃外部任务时禁用 Bot 派活，`DocumentDetailPage` 并行拉取并在活跃外部任务期间 1s 轮询到终态停止。

## 语义

- **状态机**：活跃态（`dispatched` / `accepted` / `in_progress`）可跳级进入 `completed` / `rejected` / `failed`，`in_progress → in_progress` 允许进度更新；终态新 `seq` 抛 `external/task-closed`，活跃态回退抛 `external/transition-invalid` 且不更新 `lastReceiptSeq`。
- **派单与 Item 推进**：`dispatch` 按 Item 存在、执行体存在、无活跃任务、参数合法顺序校验；`external/task-active` details 带 `{ itemId, taskId }`；`external/dispatched` 事件 payload 含 `actor`、`at`、`executorId`、`deadlineAt`、`instructions?`，不含 token；Item `todo | backlog → in_progress` actor 为调用人，`in_review` / `done` / `canceled` / `duplicate` 派单只建任务不改状态；不修改 `assignment`、不创建 Run。
- **回执幂等与乱序**：`seq <= task.lastReceiptSeq` 返回当前任务 no-op，不改状态、`lastReceiptSeq` 或事件流；更大 `seq` 回执 actor 固定 `external:<executorId>`；`summary` 截断到 4096 UTF-8 字节；`evidence` 仅 `completed` 允许且逐项校验 `kind` / `label` / `value`；未知字段拒绝 `external/invalid`；`taskId` 与 token 绑定不符抛 `external/token-mismatch`。
- **逾期与回执前检查**：`deadlineAt <= now` 且任务活跃即逾期；回执到达时先转 `overdue` 并升级，再以 `external/task-closed`（details `status: 'overdue'`）拒绝；`sweepOverdue(now?)` 扫描所有活跃任务并标记逾期；逾期判定使用可注入时钟。
- **升级**：`rejected` / `failed` / `overdue` 各触发一次 `decision` Item 创建（actor `system`、`options ['retry','cancel']`、`recommended 'retry'`、prompt 含 Item、结果、`taskId`、`executorId` 与摘要）；成功记 `escalationItemId` 并追加 `external/escalated`；失败在终态事件 payload 记 `escalationError`；已有 `escalationItemId` 不重复创建；`rejected` / `failed` / `overdue` 不改 Item 状态。
- **完成推进**：`completed` 回执把 Item 从 `in_progress` 推进到 `done`（actor `external:<executorId>`）；Item 不在 `in_progress` 或不存在时不更新；升级 decision Item 默认 `todo`。
- **原子与分页**：`insertTask` / `putTask` 先校验目标 ids 与 `updatedAt` 再原子写任务与事件，失败不追加事件；`listTasks` 按 `createdAt`、`id` 降序，游标为 base64url JSON；`readEvents` 按 `seq` 升序，`since` 取 `seq > since`，`next` 为末条 `seq`；token 哈希索引拒绝重复哈希。

## 已知限制

- 只有内存 provider，无 SQLite 持久化与跨进程恢复。
- 单宿主进程内同步串行处理，无锁、无并发竞争；多进程/多实例一致性留后续。
- 上层 `@matter/external-controller` 提供 Remote、回调路由、sweeper 与 host 插件；内存 provider 与单进程 sweeper，无跨进程恢复；回调路由按本地回环部署，token 轮换/撤销与非 owner Peer 留 M6；UI 投影由客户端适配层提供。