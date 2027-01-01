# @matter/plugin-integration

## Summary

集成示例插件：独立 DSH 插件包提供通用 `IntegrationLink` / `IntegrationProvider` 接口、内存 `IntegrationStore`、提供方注册表与内置 `example` 提供方（本地回环端点同步状态）、`IntegrationService`、`matterIntegrations` 4 个 Remote 方法与 `integration/*` 5 个错误码、Cordis host 插件与 bundle patch。链接只经 `ctx.item.get` 校验 Item 存在，不改 Item、不写内核事件、不写外部系统。

## Configuration

插件配置为 `{ exampleEndpoint?: string; syncTimeoutMs?: number; now?: () => number }`（`syncTimeoutMs` 默认 5000 毫秒，`now` 默认 `Date.now`）。`exampleEndpoint` 指向本地回环模拟外部系统（如 `http://127.0.0.1:<port>/issue`）；未配置时内置 `example` 提供方的每次同步返回 `integration/provider-failed`。bundle patch `cordis.patch.yml` 插入一行 `id: matter-plugin-integration`、`name: '@matter/plugin-integration/host'`、`config: {}`；profile patch 可按 id 覆盖该行的 `config`。插件依赖 `item` 服务；挂载后 `ctx.matterIntegrations` 是 `IntegrationService`，Remote 命名空间为 `matterIntegrations`（宿主服务键 `matterIntegrationsRemote`）。

## Contract

- `matterIntegrations` 4 个方法（owner-only）：`linkItem(itemId, { provider, externalId, url? }) → IntegrationLink`（Item 不存在 `integration/item-not-found`，provider 未注册 `integration/provider-not-found`，参数非法或同 Item+provider+externalId 重复 `integration/invalid`）；`listLinks({ itemId?, provider?, limit?, cursor? }) → { links, next? }`（默认 50、最大 200，按 `createdAt` / `id` 升序，opaque base64url 游标）；`syncLink(linkId) → IntegrationLink`（调用提供方并更新 `state` / `summary` / `lastSyncedAt` / `updatedAt`，失败保留原记录）；`unlinkLink(linkId) → IntegrationLink`（删除并返回原记录；不存在 `integration/link-not-found`）。
- `IntegrationLink` = `{ id: 'LNK-<n>', itemId, provider, externalId, url?, state?, summary?, lastSyncedAt?, createdAt, updatedAt }`；`provider` 匹配 `^[a-z][a-z0-9-]{0,31}$`，`externalId` 1–200 字符，`url` ≤1000 字符，同步结果 `state` ≤100、`summary` ≤1000。无插件自有事件流。
- `IntegrationProvider` = `{ id: string; sync({ link }) → Promise<{ state, summary? }> | { state, summary? } }`；经 `ctx.matterIntegrations.registerProvider(provider)` 注册，重复或非法 id 抛 `integration/invalid`，返回幂等 disposer，卸载清理全部注册。
- 内置 `example` 提供方对 `GET <exampleEndpoint>?provider=<provider>&externalId=<externalId>` 发起真实请求（`AbortSignal.timeout(syncTimeoutMs)`），期望 200 JSON `{ state, summary? }`；未配置、非法端点、网络、超时、非 200、非法 JSON、字段超限统一映射 `integration/provider-failed`（details `{ linkId, provider, reason }`）。
- `IntegrationStore` 端口：`allocateLinkId`、`insertLink`、`getLink`、`putLink`、`deleteLink`、`findLink`、`listLinks`；`MemoryIntegrationStore` 分配 `LNK-<n>`、拒绝重复 id 与重复三元组、按游标分页。
- 错误码 `integration/invalid`、`integration/item-not-found`、`integration/link-not-found`、`integration/provider-not-found`、`integration/provider-failed` 经 `RemoteErrorDetailsMap` 声明合并并映射为 `RemoteError`；DTO 为纯 JSON 值。真实 GitHub / Linear / 日历 / 邮件提供方、OAuth、webhook 与写回外部系统不在 M6。

## Model Experience

#### What the model sees

None（插件不向模型注入提示词、工具或会话内容）。

#### Token effect

None.

#### KV Cache effect

None.

## Known Limitations and Deferred Work

- 内存 provider，无持久化与跨进程恢复；宿主重启后链接清空。
- 仅内置 `example` 提供方（本地回环端点）；真实第三方适配器、OAuth、webhook、双向写与附件同步推后。
- 同步是显式 `syncLink` 调用，无定时轮询、无并发锁、无重试退避。
- 成员不可用 `matterIntegrations`（拒绝由权限插件与 Gateway 完成）。
- `lib/` 契约产物（`typert.host.*`、`typert.remote-client.*`、`host.*`）由 `build` 生成，不提交进 git。
