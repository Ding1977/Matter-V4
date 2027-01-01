# @matter/bot-controller

## Summary

Bot 执行域的远程契约适配层：`matterBots` 8 个 Remote 方法、`bot/*` 7 个错误码映射、`actor` 推导、Bot home 目录布局、DSH agent worker（`DshBotWorker` / `UnavailableBotWorker`）、Cordis host 插件与 Typert 生成契约。

## Contract

- Remote 命名空间 `matterBots` 共 8 个方法：`createBot(request)`、`getBot(botId)`、`listBots()`、`assign(itemId, request)`、`dispatch(itemId, request?)`、`getRun(runId)`、`listRuns(request?)`、`events(request)`；请求 DTO 见 `@matter/bot-controller/types`，全部不含 `actor`，`dispatch` 不接受 `botId`。
- 写方法的 `actor` 由 `resolveCaller(ctx.invocation)` 推导（无 invocation 与 `owner` → `user:owner`；`member` → `user:<id>`；`bot` → `bot:<id>`；未知 principal 抛 `UnknownPrincipalError`）；Bot 运行时的 Item 写入只用落盘 `Run.botId` 派生 `bot:<id>`。
- 错误：`@matter/bot` 的 7 个 `bot/*` 错误码通过 `declare module` 合并进 `RemoteErrorDetailsMap` 并映射为带 `details` 的 `RemoteError`；`ItemError` 沿用同样规则映射；其他错误原样交 Gateway。
- Bot home：`<botsRoot>/<folder>/` 含 `AGENTS.md`（缺失时写入模板，不覆盖已有文件）与 `skills/` 目录；`botsRoot` 默认为 `<os.homedir()>/.dsh/matter/bots`；文件系统失败映射 `bot/home-failed`。
- Worker：`DshBotWorker` 每次尝试调用 `ctx.agents.create({ sessionId: 'matter-<runId>-<attempt>', meta: { cwd: botHome }, agentOptions })`，`followup` 派活 prompt，`whenIdle()` 等待结束，超时或 `signal` 中止时 `agent.cancel` 并返回 `worker/timeout`；结束后读会话事件，取最终 assistant 文本为 `summary`（≤ 4096 UTF-8 字节），把 `deliverables/presented` 文件映射为 `kind: 'deliverable'` 证据并追加 `kind: 'session'`（label `会话记录`），与会话内 `turn/end` 失败或无 assistant 消息时分别返回 `worker/failed` / `worker/invalid-result`；每次尝试结束都 `dispose()`。
- Host 插件：`src/host.ts` 导出 `name = 'matter-bot-controller'`、`inject = ['item']`、`Config` 与 `apply`；内存 `MemoryBotStore` / `MemoryRunStore` + `BotService` / `RunService` / `BotRuntime` + `BotRemoteService`；`ctx.get('agents')` 存在时用 `DshBotWorker`（宿主默认模型取 `ctx.get('agentDefaultModel')`），缺失时用 `UnavailableBotWorker`（失败码 `worker/unavailable`）；插件释放时调用 `BotRuntime.stop()` 停止队列。
- `Config`：`{ botsRoot?, maxConcurrentRuns? (默认 1), runTimeoutMs? (默认 120000), retryDelayMs? (默认 0，M4 无退避保留) }`。不新增 SSE 路由；挂载用 overlay `insert` 加 `typert-loader.config.packages` 显式列出本包。

## Model Experience

#### What the model sees

Bot 会话收到的派活 prompt 由 `buildDispatchPrompt` 拼装：Item id 与标题、指派 Bot id、可选 `instructions`，以及「完成后用一段文字总结结果与证据，并列出交付物路径」；不包含 token、Cookie 或宿主路径机密。Bot home 的 `AGENTS.md` 模板随会话 cwd 生效。

#### Token effect

Prompt 长度与 `instructions`（≤ 2000 字符）和 Item 标题线性相关。

#### KV Cache effect

None.

## Known Limitations and Deferred Work

- 内存 provider，无 SQLite 持久化与跨进程恢复；`retryDelayMs` 仅接受配置，M4 重试无退避。
- `preset` 仅记录为字段，不挂 DSH agent preset；bot 会话不注入技能与记忆文件。
- 不提供 Bot 更新/删除与 Run 取消；模型没有 Matter 工具，不能直接改 Item。
- `lib/` 契约产物（`typert.host.*`、`typert.remote-client.*`、`host.*`）由 `build` 生成，不提交进 git。
