# @matter/external

## Summary

外部执行体领域包：`ExternalExecutor` / `ExternalTask` 实体、`ExternalStore` / `ExternalTaskStore` 端口与内存 provider、`ExecutorService` / `TaskService` / `ReceiptService`、回执 token 哈希、幂等与乱序状态机、逾期扫描与升级纯函数、共享外部事件流与 `external/*` 错误码。

## Contract

- `ExternalExecutor`：`EXT-<n>`，`name` 1–64 字符去首尾空白且拒绝控制字符，`type` 为 `human` / `robot` / `system` 且创建后不可改，`description` / `endpoint` ≤ 500，`owner` 固定 `user:owner`，`createdAt` / `updatedAt`；`listExecutors` 按 `createdAt`、`id` 升序，`getExecutor` 不存在或格式非法返回 `null`。
- `ExternalTask`：`TASK-<n>`，`status` 为 `dispatched | accepted | in_progress | completed | rejected | failed | overdue`；`instructions` ≤ 2000，`deadlineAt` 缺省 `now + 86400000` 且必须为大于当前时间的有限整数，`lastReceiptSeq` 初始 0，`summary` ≤ 4096 UTF-8 字节，`evidence` ≤ 20 条且单条字段 ≤ 1000 字符（复用 `@matter/bot` 的 `EvidenceRef` / `EVIDENCE_KINDS` / 截断纯函数）。
- 回执 token：每次 `dispatch` 生成 32 字节随机 base64url（43 字符）；store 只保存 `sha256` hex → `taskId` 索引；明文只在 `dispatch` 结果返回一次，不写入任务记录、事件或查询 DTO。
- 状态机：`dispatched → accepted → in_progress → completed | rejected | failed | overdue`，允许跳级与 `in_progress → in_progress` 进度更新；`overdue` 仅由宿主 sweeper 或回执前检查产生；活跃态回退抛 `external/transition-invalid`，终态新 `seq` 抛 `external/task-closed`。
- 回执：严格字段 `{ taskId, seq, status, summary?, evidence? }`，未知字段拒绝 `external/invalid`；`seq <= lastReceiptSeq` 返回当前任务 no-op；合法写入任务与回执事件同一次原子写入；`completed` 时 Item `in_progress → done`（actor `external:<executorId>`），派单时 Item `open → in_progress`（actor 调用人）。
- 升级：`rejected` / `failed` / `overdue` 各创建一次 `decision` Item（`buildExternalEscalationDecision`：`title` 截断 500、`options ['retry','cancel']`、`recommended 'retry'`、无 `sessionId` / `parentId`、actor `system`）；成功记 `escalationItemId` 并追加 `external/escalated`，失败在终态事件 payload 记 `escalationError`，已有 `escalationItemId` 不重复创建。
- 事件流由 `ExternalTaskStore` 持有（共享 `external_events`）：`external/dispatched`、`external/accepted`、`external/progress`、`external/completed`、`external/rejected`、`external/failed`、`external/overdue`、`external/escalated`；每条 `{ seq, kind, taskId, itemId, executorId, payload }`，`seq` 单调只追加。
- `ExternalStore` / `ExternalTaskStore` 的内存 provider 为 `MemoryExternalStore` / `MemoryExternalTaskStore`；`TaskService.dispatch` 校验 Item、执行体、同 Item 活跃任务与参数后创建任务并记录 token 哈希；`ReceiptService.sweepOverdue(now?)` 扫描并升级逾期任务，全部时间判定使用可注入时钟。
- 错误码共 9 个：`external/invalid`、`external/executor-not-found`、`external/task-not-found`、`external/task-active`、`external/task-closed`、`external/transition-invalid`、`external/unauthorized`、`external/token-mismatch`、`external/internal`；`ExternalError` 形状为 `{ code, message, details }` 与 `toJSON()`，另提供 `httpStatus` getter。

## Model Experience

#### What the model sees

No model-visible surface.

#### Token effect

None.

#### KV Cache effect

None.

## Known Limitations and Deferred Work

- 只提供内存 provider，无 SQLite 持久化与跨进程恢复。
- 单宿主进程内同步串行处理，无锁、无并发竞争；多进程/多实例一致性留后续。
- 不做出站投递、重试队列、取消/撤回，也不存执行体级长期 secret；回调路由、定时 sweeper 与 Remote 方法由上层 controller 适配层提供。