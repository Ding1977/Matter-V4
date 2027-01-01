# @matter/plugin-notifications

## Summary

通知插件：独立 DSH 插件包提供只读决策队列 watcher（挂载扫描 + 定时轮询 `ctx.item.readEvents`）、`Notification` 记录与 ack、`NotificationAdapter` 接口与内置 `memory` 适配器、`MemoryNotificationStore`、`NotificationService`、`matterNotifications` 2 个 Remote 方法与 `notification/*` 2 个错误码、Cordis host 插件与 bundle patch。只读 Item，不改决策、不写内核事件。

## Configuration

插件配置为 `{ now?: () => number; pollIntervalMs?: number }`（`now` 默认 `Date.now`，`pollIntervalMs` 默认 `100` 毫秒）。bundle patch `cordis.patch.yml` 插入一行 `id: matter-plugin-notifications`、`name: '@matter/plugin-notifications/host'`、`config: {}`。插件依赖 `item` 服务读取 Item 快照与内核事件；挂载后 `ctx.matterNotifications` 是 `NotificationService`，Remote 命名空间为 `matterNotifications`（宿主服务键 `matterNotificationsRemote`）。内置 `memory` 通道始终成功投递并留下记录；自定义适配器经 `ctx.matterNotifications.registerAdapter(adapter)` 注册，重复 channel 抛 `notification/invalid`，返回 disposer 注销。插件在 `matterAccess` 存在时不注册成员动作（成员不可读或 ack 通知）；卸载清理轮询定时器、适配器与服务。

## Contract

- `matterNotifications` 2 个方法（owner-only）：`list(request?: { limit?; cursor? }) → { notifications, next? }`（按 `createdAt` / `id` 升序，默认 100、最大 500，opaque base64url 游标）、`ack(notificationId) → Notification`（写 `ackAt`，已 ack 幂等返回当前记录，不存在或非法 id 为 `notification/not-found`）。
- `Notification` = `{ id: 'NTF-<n>', decisionItemId, kind: 'decision-open', channel, status: 'delivered' | 'failed', createdAt, ackAt?, error? }`；每次投递写一条记录，同一决策对每个已注册 channel 各一条；适配器抛错记 `status: 'failed'` 与 `error`，不重试、不阻塞内核写。
- 触发：挂载时扫描 `list({ capability: 'decision', where: [{ path: 'decision.state', op: 'eq', value: 'open' }] })`，记录事件流当前末尾 `seq` 后按 `pollIntervalMs` 轮询新增的 `item/created` / `item/updated` / `capability/attached` 事件；每个候选经 `ctx.item.get` 读快照并判定挂了 `decision` 且 `fields.decision.state === 'open'`；按 `(decisionItemId, channel)` 去重，答复后不再投递，不撤回、不重开。轮询读取、快照读取与适配器失败均被隔离，不向宿主抛出。
- `NotificationStore` 端口：`allocateNotificationId`、`insertNotification`、`getNotification`、`hasNotification`、`ackNotification`、`listNotifications`；`MemoryNotificationStore` 分配 `NTF-<n>`、拒绝重复 id 与重复 `(decisionItemId, channel)`、按游标分页。
- 错误码 `notification/invalid`、`notification/not-found` 经 `RemoteErrorDetailsMap` 声明合并并映射为 `RemoteError`；DTO 为纯 JSON 值。M6 不实现桌面 / 邮件 / Webhook 适配器，不复用 DSH 账号通知条 / schedule / action-cards。

## Model Experience

#### What the model sees

None（插件不向模型注入提示词、工具或会话内容）。

#### Token effect

None.

#### KV Cache effect

None.

## Known Limitations and Deferred Work

- 内存 provider，无持久化与跨进程恢复；宿主重启后通知记录与去重回执清空。
- 轮询而非同步事件订阅：发现延迟最多约一个 `pollIntervalMs`；不提供撤回、重开、优先级、静默或重试退避。
- 只读消费内核事件；不修改决策状态机，也不调用 `answer`。
- 不实现桌面 / 邮件 / Webhook 真实通道；成员不可用 `matterNotifications`（拒绝由权限插件与 Gateway 完成）。
- `lib/` 契约产物（`typert.host.*`、`typert.remote-client.*`、`host.*`）由 `build` 生成，不提交进 git。
