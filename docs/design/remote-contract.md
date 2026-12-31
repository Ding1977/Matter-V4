# M2a · 远程契约层 · 技术规格

- 状态：已定（M2a 技术规格；实现待交付）
- 日期：2026-12-31
- 基线：matter-v4 `main`（2026-12-31）；DSH 宿主 `0.4.0-rc.1`
- 依据：[Item 内核规格](item-kernel-spec.md) §2.3、§4.3、§5.3、§5.5、§8、§9；[产品规划](product-plan.md) §6；[前端规划](frontend-plan.md) §3；[M2a 调研报告](../../default-workspace/m2a-spike.md)
- 标注约定：「已定」= 本规格拍板的决定；全部决策见 §12。

## 0. 结论摘要

Matter 前后端分离：客户端（Web / 桌面）不 import 内核实现，只经远程契约读写。M2a 交付 `@matter/item-controller`：一个薄的 DSH 插件适配层，把 `@matter/item` 的 `ItemService` 暴露为 Typert RPC（9 个方法）、SSE 事件流（`GET /api/v1/events?since=<seq>`）与 18 个错误码的 `RemoteError` 映射。

controller 不自建身份与权限：`actor` 由服务端从 DSH principal（`ctx.invocation.peer.principal`）推导，DTO 不含 `actor`；M2a 只服务 owner（`actor` 恒为 `user:owner`），可见性钩子默认放行。挂载用 `cordis.patch.yml` overlay 的 `insert` 行，不 fork DSH、不另做 bundle。本阶段不交付 Typert stream、不交付远程 provider、不做权限模型。

## 1. 范围与边界

| 维度 | 本规格覆盖 | 不在本规格 | 权威出处 |
|---|---|---|---|
| 契约 | 9 个 Remote 方法、DTO 复用、错误映射（§4–§6） | Typert stream 方法、`ItemClient` 的客户端实现 | [前端规划](frontend-plan.md) §3 |
| 传输 | SSE 帧格式、`since` 重放、心跳、断线（§7） | 离线写队列、远程 provider | — |
| 身份 | `actor` 推导与防伪造（§5） | 非 owner 身份、权限模型、行级过滤规则 | [产品规划](product-plan.md) §8 |
| 宿主 | host 插件、五份 exports、overlay 挂载（§8） | 前端 `@matter/ui-matter` 的 client 插件化 | [前端规划](frontend-plan.md) §9 |
| 验证 | L0 单测 → L1 隔离宿主 → L2 跨进程（§10） | L3 两机器、L4 浏览器录屏（后续增量） | [阶段真机验证](../cookbook/stage-verification.md) |

**边界规则**：controller 只做传输适配（DTO 校验、`actor` 推导、错误映射、可见性钩子）；业务校验、`requestId` 幂等、`expectedRev` 乐观锁、事件 `seq` 全部留在内核，controller 不复制第二套规则。

## 2. 架构与分层

```
客户端（Web / 桌面）
   │  ItemClient 端口 → Typert remote client → POST /api/matterItems/<method>
   │  EventSource → GET /api/v1/events?since=<seq>
   ▼
DSH Web 宿主（dsh-base + dsh-web-app bundles；overlay insert controller）
   │  connection：Host/Origin + Cookie/Token 认证，Peer 固定 principal
   ▼
@matter/item-controller（Cordis host 插件）
   │  DTO 校验 · actor 推导 · 错误映射 · 可见性钩子
   ▼
ItemService（@matter/item，进程内调用）
   ▼
ItemStore 端口（M2a：MemoryItemStore 本地 provider）
```

| 模块 | 职责 |
|---|---|
| `@matter/item-controller`（`packages/api/item-controller`） | DTO、`ItemRemoteService`、host 插件、SSE 路由、错误映射、`actor` 推导 |
| `@matter/item` | 领域内核；本阶段不改 |
| DSH Web 宿主 | 认证、Gateway 参数校验、Typert loader 注册、webserver 路由分发 |
| `@matter/ui-matter` | 前端 `ItemClient` 端口；mock 与 remote 适配层（`createRemoteItemClient`）、SSE 订阅与三视图 view model |

**依赖方向**：controller 依赖 `@matter/item`（进程内）；内核不依赖 controller、DSH 或 Cordis。controller 通过 `peerDependencies` 使用宿主同一份 `cordis` 与 `@deepseek-ai/dsh-typert-protocol`（DSH linked-directory peer 规则），不打包第二份。

**部署形态**：M2a 只交付单机（local）形态，客户端连本机宿主；分离（remote）形态需要远程 provider 与配置（`{ url, tokenEnv }`），不在本期（决策 Q7）。

## 3. DTO 与 wire 形状

**已定**：DTO 复用内核类型，不另写一套 wire 类型；controller 的 `./types` 只补请求包装与事件帧：

| 类型 | 定义 | 用途 |
|---|---|---|
| `Item`、`ItemView`、`QueryResult`、`GetOptions` | `@matter/item` 原样 | 读接口 |
| `ItemQuery`、`FieldPredicate`、`OrderKey` | `@matter/item` 原样 | 查询 |
| `CapabilityDescriptor`、`FieldDef` | `@matter/item` 原样 | `capabilities()` |
| `CreateItemRequest` | `Omit<CreateInput, 'actor'>` | `create` 入参 |
| `UpdateItemRequest` | `Omit<UpdatePatch, 'actor'>` | `update` 入参 |
| `AttachRequest` | `Omit<AttachInput, 'actor'>`（`{ values? }`） | `attach` 入参 |
| `DetachRequest` | `Omit<DetachInput, 'actor'>`（空对象） | `detach` 入参，可省略 |
| `SetFieldsRequest` | `Omit<SetFieldsInput, 'actor'>`（`{ values }`） | `setFields` 入参 |
| `ItemEventFrame` | `{ seq, type, itemId, payload }`（取自 `StoredEvent`） | SSE `data` |

**wire 约束**：
- 只允许 JSON 安全值：string / number / boolean / null / 数组 / 普通对象；禁止函数、`Date`、`Map`、`Set`、类实例。`CapabilityDescriptor` 不带 `derive`（派生不过边界，派生值由服务端算好放进 `ItemView.derived`）。
- 时间：Item 时间戳用 epoch 毫秒；capability 的 `date` 字段用 ISO 8601 字符串。
- 结构化内容（文档块树）以序列化文本过边界，不传对象图。
- 顶层 `undefined` 归一为 `null`：`get` 未命中返回 `null`；可选字段省略而非 `undefined`。
- `unknown` 字段（`fields`、`derived`、`FieldPredicate.value`、`values`）：复用内核类型，生成器把 `unknown` 投影为 `z.unknown()`；WP1 做首个生成实验确认。若生成器或 loader 拒绝 `unknown`，改为 `JsonValue`（`string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue }`）别名或 `payloadJson: string`，内核类型不变（决策 Q8）。

## 4. Remote 方法表

namespace `matterItems`，端点路径 `/api/matterItems/<method>`；方法名与前端 [`ItemClient`](../../packages/client/ui-matter/src/client/contract/index.ts) 一一对应。

| Remote 方法 | `ItemClient` | 输入 | 输出 | 失败错误码 |
|---|---|---|---|---|
| `get(id, options?)` | `get` | `id: string`、`options?: GetOptions` | `ItemView \| null` | `capability/derive-failed` |
| `list(query?)` | `list` | `query?: ItemQuery` | `QueryResult` | `item/invalid`、`capability/derive-failed` |
| `create(request)` | `create` | `request: CreateItemRequest` | `Item` | `item/invalid`、`item/conflict`、`item/parent-not-found`、`capability/unknown`、`capability/dependency-missing`、`item/field-invalid`、`item/field-required` |
| `update(id, request)` | `update` | `id: string`、`request: UpdateItemRequest` | `Item` | `item/not-found`、`item/conflict`、`item/transition-invalid`、`item/parent-not-found`、`item/cycle`、`item/invalid` |
| `attach(id, capabilityId, request?)` | `attach` | `id`、`capabilityId: string`、`request?: AttachRequest` | `Item` | `item/not-found`、`capability/unknown`、`capability/dependency-missing`、`capability/already-attached`、`item/field-invalid`、`item/field-required` |
| `detach(id, capabilityId, request?)` | `detach` | `id`、`capabilityId`、`request?: DetachRequest` | `Item` | `item/not-found`、`capability/not-attached`、`capability/in-use` |
| `setFields(id, capabilityId, request)` | `setFields` | `id`、`capabilityId`、`request: SetFieldsRequest` | `Item` | `item/not-found`、`capability/not-attached`、`item/field-unknown`、`item/field-invalid` |
| `derive(id, capabilityId)` | `derive` | `id`、`capabilityId` | `unknown`（JSON-safe） | `item/not-found`、`capability/not-attached`、`capability/no-derive`、`capability/derive-failed` |
| `capabilities()` | `capabilities` | — | `CapabilityDescriptor[]` | — |

- 每个写方法在 controller 内拼出带 `actor` 的内核入参；`requestId`（`create`）与 `expectedRev`（`update`）随请求传递，幂等与乐观锁由内核负责。
- 输入参数名即 wire `args` 键名（Gateway `assertExactArguments` 严格校验）；`create` 的 body 形状是 `payload.args = { request: {...} }`。
- `attach` 的 `request` 省略等价于 `{}`。
- 成功与失败响应都经 Gateway 的生成 codec 校验；未知错误交给 Gateway 收敛（§6）。

## 5. `actor` 推导与防伪造

- `resolveCaller(invocation)` 只读 `ctx.invocation.peer.principal`：无 invocation 或 `principal.kind === 'owner'` → `user:owner`；预留 `member` / `bot` principal 分支；未知 kind 抛错拒绝，不静默降级（决策 Q2）。
- 请求 DTO 不含 `actor` 字段。Gateway 的 `assertExactArguments` 拒绝顶层多余参数（`gateway/arguments-invalid`）；生成 codec 剥离对象内未声明的字段（`request.actor = "user:fake"` 到不了 controller）。
- `principal` 只在 Host 创建 Peer 时固定，wire 无字段可写（`PeerScope.principal`）。
- M2a 只做 owner-only：非 owner Peer 的 Gateway 调用强制走 `remoteAccess.decide`，无 policy 即拒绝；非 owner 身份与 policy 留给 M4 bots / M6 权限。
- 写入事件的 `actor` 来自 resolver 输出（`user:owner`），不是请求输入。

## 6. 错误映射

- 内核 `ItemError`（`{ code, message, details }`）经 `itemFailureOf(error)` 识别，映射为 `RemoteError`；非 `ItemError` 原样抛，由 Gateway 收敛成 `gateway/*`。
- 用 `declare module '@deepseek-ai/dsh-typert-protocol'` 扩展 `RemoteErrorDetailsMap`：优先 `interface RemoteErrorDetailsMap extends ItemErrorDetailMap {}` 复用内核 details 形状（单一事实来源）；若声明合并或生成链路不接受则逐条展开 18 条，并用测试断言键集与 `ITEM_ERROR_CODES` 一一对应（决策 Q5）。
- 18 个错误码与内核 `ITEM_ERROR_CODES` 一一对应（`item/not-found` … `capability/derive-failed`，形状见 [Item 内核规格](item-kernel-spec.md) §5.3）；不新增、不重命名。
- 客户端按 `code` 路由，读 `details`；不解析 `message`。
- controller 与宿主必须解析到同一份 `@deepseek-ai/dsh-typert-protocol`（`peerDependencies` + linked-directory 规则），避免声明合并失效。

## 7. SSE 事件流

- 路由：`GET /api/v1/events?since=<seq>`，注册到 DSH webserver 的 exact 路由，`auth: 'required'`（DSH connection 做 Host/Origin 与 Cookie/Token 认证并传 `peer`；浏览器 `EventSource` 自动带同源 Cookie，进程外客户端用 `/connect` 换 API Cookie）。
- 帧格式（一帧一个事件）：

```text
id: <seq>
event: <type>
data: {"seq":<seq>,"type":"<kind>","itemId":"<id>","payload":{...}}

```

- `type` 取 `item/created`、`item/updated`、`capability/attached`、`capability/detached`；`payload` 与内核事件负载一致（含 `actor`、`at`、`requestId?`），不含派生值。
- `since`：缺省/非有限/`<= 0` 归 0；返回 `seq > since` 的事件，按 `seq` 升序、不重不漏。数据源是内核端口 `ItemStore.readEvents({ since, limit })`，controller 以轮询循环（`pollMs` 默认 500）增量读取并逐帧写出。
- 心跳：15 秒一次注释帧 `: ping\n\n`（`unref`）；写背压等待 `drain`。
- 断线：`res.on('close')` 触发 `AbortSignal`，轮询与写出停止，无泄漏。
- 可见性：controller 暴露 `visible(frame, caller)` 钩子，每帧调用一次；M2a 默认放行（单用户 owner），M6 权限插件替换实现。
- 不做 retention/reset 帧；不提供 Typert stream 方法（决策 Q4）。

## 8. host 插件与挂载

- `packages/api/item-controller/package.json` 的 `exports` 五份：`.`（`src/index.ts`）、`./types`（`src/dto.ts`）、`./host`（`lib/host.js`）、`./typert`（`lib/typert.host.js`）、`./remote`（`lib/typert.remote-client.js`）；`files` 含 5 个生成产物（`lib/typert.host.{js,d.ts}`、`lib/typert.remote-client.{js,d.ts,d.ts.map}`）与 `lib/host.{js,d.ts}`。
- `src/host.ts`：Cordis 函数插件 `name = 'matter-item-controller'`、`inject = []`；本地模式组装 `MemoryItemStore` + `CapabilityRegistry` + 内置 capability + `ItemService`，`ctx.provide('item', service)`；注册 `ItemRemoteService`（namespace `matterItems`）；`ctx.inject(['webServer'], webCtx => webCtx.effect(...))` 注册 SSE 路由。不实现 remote provider（决策 Q7）。
- 生成：根 `pnpm run generate:typert`（`scripts/generate-typert.mjs`）；根 `tsconfig.host.json` 增加 controller 的 `references`、`@matter/item-controller` 的 `paths` 与 protocol shim 的 `paths`（shim 只供 analyzer 识别 `@Remote` 等符号，运行仍用 npm 包）。
- 挂载：用 overlay 的 `insert` 行插入 `name: '@matter/item-controller/host'`，并用 `id: typert-loader` 的 `config.packages` 显式列出 `@deepseek-ai/dsh-file-reference` 与 `@matter/item-controller`（决策 Q6）；profile 的 `dsh.profile.bundles` 为 `['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app']`，不把 controller 做成 bundle。
- 干净树顺序：`pnpm install` → `pnpm run generate:typert` → `tsc -b packages/api/item-controller` → 门禁；`lib/` 保持 gitignore。

## 9. DSH 依赖与版本

| 包 | 版本 | 用途 |
|---|---|---|
| 宿主（DSH CLI） | `0.4.0-rc.1` | 验证基线；`cordis 4.3.0`、`dsh-typert-protocol 0.4.0-rc.1` |
| `@deepseek-ai/cordis` | `~4.3.0`（peer + dev） | `Context` 类型与测试 |
| `@deepseek-ai/dsh-typert-protocol` | peer `>=0.3.0-rc.2 <0.5.0`；dev `0.4.0-rc.1` | `Remote`、`TypertRemoteService`、`RemoteError`、`RemoteErrorDetailsMap` |
| `@deepseek-ai/dsh-typert-generator` | `0.3.0-rc.2`（dev，与根一致） | 生成契约产物 |
| `zod` | `4.6.6`（经 protocol 传递） | 生成 codec |
| `@matter/item` | `workspace:*` | 内核 |

- 不新增：`@deepseek-ai/dsh-api-gateway`、`dsh-api-remote-access`、`dsh-host-webserver`（controller 用结构化 slice，不 import 宿主实现类型）、`@matter/matter-http-client`。
- 不引第二份 protocol：controller 的 peer 依赖让 DSH linked-directory 规则解析到宿主副本。

## 10. 测试计划

| 类 | 用例 |
|---|---|
| 契约生成 | `pnpm run generate:typert` 产出 5 个产物；`./typert` / `./remote` 导出目标存在且通过 `verify-package-exports` |
| RPC 往返（L0） | `new Context()` + `ItemRemoteService`：create / get / list / update / attach / detach / setFields / derive / capabilities；字段与派生值正确；可选字段省略 |
| 错误 details | 18 码键集与 `ITEM_ERROR_CODES` 一一对应；`item/conflict`、`item/field-invalid`、`capability/unknown` 的 `RemoteError` code/details 与内核一致；未知错误透传 Gateway |
| 伪造 actor | `resolveCaller`：无 invocation / owner / 预留 kind / 未知 kind；生成 codec 剥离 `request.actor`；顶层多余 `actor` 报 `gateway/arguments-invalid` |
| 事件重放 | `since=0` 全量、`since=N` 增量、升序不重不漏、心跳与取消、断线 abort、`visible` 钩子调用、`sseFrame` 格式 |
| owner-only | 无 Cookie 的 SSE 被拒；伪造非 owner 无法进入 Remote 方法；默认可见性放行有测试说明 |
| DTO 序列化 | 公开 DTO JSON round-trip；无函数 / `Date` / `Map` / `Set`；`CapabilityDescriptor` 无 `derive` |
| L1 隔离宿主 | 临时 `HOME` / `DSH_HOME` + profile + overlay；`--dump-config` 断言 controller 行与 `typert-loader` 包列表；宿主内 probe 调用 |
| L2 跨进程 | `/connect` 换 Cookie → `fetch POST /api/matterItems/*`；SSE 断开后 `?since=<lastSeq>` 重连；注入伪造 `actor` 断言事件 `actor = user:owner` |

## 11. 交付物清单

| 项 | 路径 |
|---|---|
| controller 包 | `packages/api/item-controller/`（`@matter/item-controller`） |
| 源码 | `src/index.ts`、`src/dto.ts`、`src/errors.ts`、`src/caller.ts`、`src/remote.ts`、`src/host.ts`、`src/sse.ts`、`src/events.ts`、`typert-protocol-shim.d.ts` |
| 测试 | `tests/{dto,errors,caller,remote,host,sse,events}.spec.ts` |
| 配置 | `package.json`（五份 exports）、包内 `scripts/generate-typert.mjs`（转发根脚本）、`tsconfig.json`、`tsconfig.test.json` |
| 根配置 | `tsconfig.host.json`（references、paths、shim）；根 `scripts/generate-typert.mjs` 不动 |
| 验证脚本 | `default-workspace/verification/M2a/run-m2a.mjs`（L2 跨进程；L0 由 vitest 覆盖） |
| 验证证据 | `default-workspace/verification/M2a/`（启动日志脱敏、RPC/SSE 记录、伪造 actor 对照） |
| 文档 | 子系统页远程契约小节、`docs/cookbook/stage-verification.md` M2a 小节、本规格 |

## 12. 已定决策

| # | 决策 | 决定 |
|---|---|---|
| Q1 | 宿主基线 | DSH `0.4.0-rc.1`（cordis 4.3.0、protocol 0.4.0-rc.1）；generator 0.3.0-rc.2 |
| Q2 | `actor` 来源与身份范围 | 服务端从 `ctx.invocation.peer.principal` 推导；DTO 不含 `actor`；M2a 只 owner-only（`user:owner`） |
| Q3 | SSE 鉴权 | `auth: 'required'`（DSH connection 认证并传 `peer`）；不自建 Cookie/token 校验 |
| Q4 | 实时通道形态 | 只交付 RPC + SSE；不做 Typert stream 方法 |
| Q5 | 错误 details 复用 | 优先 `RemoteErrorDetailsMap extends ItemErrorDetailMap`；不接受则逐条展开 + 一致性测试 |
| Q6 | 挂载形态 | `cordis.patch.yml` overlay `insert` `@matter/item-controller/host`；不单独做 bundle |
| Q7 | 存储 provider | 本地 `MemoryItemStore`（进程内）；不做远程 provider |
| Q8 | DTO 形状 | 复用内核类型，不另写 wire 类型；`unknown` 投影实测不通过时改 `JsonValue`/`payloadJson` |
| Q9 | 权限与可见性 | M2a 不做权限模型；可见性钩子默认放行，M6 替换 |
| Q10 | 错误码 | 18 个与内核 `ITEM_ERROR_CODES` 一一对应；未知错误交 Gateway |

## Dev Note

本节非权威。本规格由 2026-12-31 的 M2a 只读调研（[调研报告](../../default-workspace/m2a-spike.md)）收敛而来，原设计稿升级为正式规格；决策表 Q1–Q10 为同日拍板结果。取舍理由：一个事实一个家（DTO 与错误 details 复用内核类型）、最小权限面（owner-only + auth required）、最小挂载面（overlay insert，不新增 bundle 元数据）。
