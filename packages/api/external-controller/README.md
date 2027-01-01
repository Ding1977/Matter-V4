# @matter/external-controller

## Summary

外部执行体接口适配层：`matterExternal` 7 个 owner-only Remote 方法、`external/*` 9 个错误码映射与 `RemoteErrorDetailsMap` 声明、`POST /api/matterExternal/callback` 回执路由、逾期 sweeper、Cordis host 插件与 Typert 生成契约。

## Contract

- Remote 命名空间 `matterExternal` 共 7 个方法：`createExecutor(request)`、`getExecutor(executorId)`、`listExecutors()`、`dispatch(itemId, request)`、`getTask(taskId)`、`listTasks(request?)`、`events(request)`；请求 DTO 见 `@matter/external-controller/types`，全部不含 `actor` / `owner` / token，`dispatch` 返回 `{ task, receiptToken }` 且明文 token 只在此处出现。
- `resolveCaller(ctx.invocation)` 沿用 owner-only 规则：无 invocation 与 `owner` → `user:owner`，预留 `member` → `user:<id>`、`bot` → `bot:<id>`，未知 principal 抛 `UnknownPrincipalError`；`createExecutor` 的 `owner` 固定 `user:owner`。
- 错误：`@matter/external` 的 9 个 `external/*` 错误码通过 `declare module '@deepseek-ai/dsh-typert-protocol'` 合并进 `RemoteErrorDetailsMap`，`ExternalError` 与 `ItemError` 映射为带 `details` 的 `RemoteError`，其他错误原样交 Gateway。
- 回调路由：`registerCallbackRoute` 以 `kind: 'exact'`、`path: '/api/matterExternal/callback'`、`auth: 'anonymous'` 注册；handler 依次校验 POST（405 + `allow: POST`）、`Authorization: Bearer <token>`（缺 token 401 `missing-token`，格式错/未知/未匹配 401 `invalid-token`）、body ≤ 65536 字节（超限 413 `external/invalid` `field: 'body'`）与 JSON 解析（400）、严格回执字段与 `taskId` 绑定（403）、`ReceiptService.applyReceipt`（幂等/乱序 200 no-op、终态与逾期 409 `external/task-closed`、非法回退 409 `external/transition-invalid`、成功 200 `{ task }`）；错误响应 `{ code, message, details }`，响应一律 `cache-control: no-store`，token 不写入响应或日志。
- Sweeper：`startOverdueSweeper` 用 `unref()` 定时器按 `intervalMs`（默认 1000ms）调用 `ReceiptService.sweepOverdue(now)`，异常交 `onError`；返回 disposer 清除定时器。
- Host 插件：`src/host.ts` 导出 `name = 'matter-external-controller'`、`inject = ['item']`、`Config` 与 `apply`；构造 `MemoryExternalStore` / `MemoryExternalTaskStore` + `ExecutorService` / `TaskService` / `ReceiptService` 并注册 `matterExternal`；`ctx.get('webServer')` 存在时注册回调路由，缺失或注册失败只记 warning 不阻断 owner RPC；插件释放移除路由并停 sweeper。
- `Config`：`{ defaultDeadlineMs? (默认 86400000), overdueSweepMs? (默认 1000), now? (默认 Date.now) }`；`defaultDeadlineMs` 在请求省略 `deadlineAt` 时由 Remote 补成 `now + defaultDeadlineMs`。五份 exports（`.` / `./types` / `./host` / `./typert` / `./remote`）由 `generate:typert` 与 `build` 产出；隔离宿主通过 `assemble.mjs` 的 `withExternal` 选项挂载。

## Model Experience

#### What the model sees

No model-visible surface.

#### Token effect

None.

#### KV Cache effect

None.

## Known Limitations and Deferred Work

- 只有内存 provider 与进程内 sweeper，无 SQLite 持久化、跨进程恢复或多实例一致性。
- 回调路由按本地回环部署设计，未接入 `trustedHosts` / 反向代理配置、token 轮换与撤销；非 owner Peer 与权限 policy 留 M6。
- 不做执行体更新/删除、出站投递或重试队列；前端只读投影与派单表单不在本包。
- `lib/` 契约产物（`typert.host.*`、`typert.remote-client.*`、`host.*`）由 `build` 生成，不提交进 git。
