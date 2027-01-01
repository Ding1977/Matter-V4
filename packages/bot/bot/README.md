# @matter/bot

## Summary

Bot 领域包：Bot 与 Run 实体、`BotStore` / `RunStore` 端口与内存 provider、`BotService` / `RunService`、进程内 `BotRuntime`、失败重试与升级纯函数、共享事件流与 `bot/*` 错误码。

## Contract

- `Bot`：`BOT-<n>`，`name` 1–64 字符去首尾空白且拒绝控制字符，`description` ≤ 500，`owner` 固定 `user:owner`，`folder` 为 `[a-z0-9]+(?:-[a-z0-9]+)*` 且 ≤ 64 且唯一，`preset` 默认 `default`，`provider` / `model` 必须成对。
- `Run`：`RUN-<n>`，状态机 `queued → running → succeeded | queued | failed → escalated`；同一 Item 同时只允许一个 `queued` / `running` Run；每次状态写入与事件追加同一次原子写；`summary` 截断到 4096 UTF-8 字节，`evidence` ≤ 20 条且单条字段 ≤ 1000 字符。
- 事件流由 `RunStore` 持有（共享 `bot_events`）：`bot/created`、`run/queued`、`run/started`、`run/failed`、`run/succeeded`、`run/escalated`，`seq` 单调只追加。
- actor：人调用写 `user:owner`；运行时只按落盘 `Run.botId` 派生 `bot:<botId>` 推进 Item 状态与创建升级 decision。
- 重试：`attempts < maxAttempts`（默认 2，1–5）回 `queued` 重排；耗尽创建 decision Item（`options: ['retry','cancel']`、`recommended: 'retry'`、`sessionId` 为失败会话、无 `parentId`），成功后转 `escalated` 记 `escalationItemId`，失败停在 `failed` 并在 `run/failed` 记 `escalationError`。
- `BotStore` / `RunStore` 的内存 provider 为 `MemoryBotStore` / `MemoryRunStore`；`MemoryBotStore` 接收共享事件写入者以原子记录 `bot/created`；`BotRuntime.stop()` 停止接收新 Run 并清空排队，进行中的尝试继续完成。
- 错误码共 7 个：`bot/not-found`、`bot/invalid`、`bot/conflict`、`bot/not-assigned`、`bot/run-not-found`、`bot/run-active`、`bot/home-failed`。Worker 失败码：`worker/failed`、`worker/timeout`、`worker/unavailable`、`worker/invalid-result`。

## Model Experience

#### What the model sees

No model-visible surface.

#### Token effect

None.

#### KV Cache effect

None.

## Known Limitations and Deferred Work

- 只提供内存 provider，无 SQLite 持久化与跨进程恢复。
- 进程内 FIFO 队列，`maxConcurrentRuns` 默认 1；无取消、暂停与重试退避。
- 不支持 Bot 更新与删除；Bot home 目录创建与 DSH 会话驱动由上层 controller 适配层提供。
