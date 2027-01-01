# Matter V4 · Item 内核与 capability 机制 · 技术规格

- 状态：已实现（M1）
- 日期：2026-12-31
- 基线：matter-v4 `main`（2026-12-31）
- 相关文档：[产品规划](product-plan.md)、[Matter V4 定位](agent-first.md)、[架构地图](../architecture.md)
- 标注约定：「已定」= 本规格拍板的决定；全部决策见 §12，取舍理由见 Agent Notes。

## 0. 结论摘要

Matter V4 只有一个核心实体 **Item**。Item 的能力（children / cycle / phase / milestone / acceptance / progress / health …）由 **capability 插件**提供：capability 注册进 registry，Item 按需挂/摘。**PRJ / ISS 不是两种实体**，而是同一个 Item 挂了不同 capability 之后的形状。

首批交付 `@matter/item` 包：纯内存实现、capability registry、attach/detach、6 个内置 capability 骨架、事件、错误码、测试、文档与终端入口脚本。本规格同时定义**持久化模型**（下一包实现，不阻塞本包）与**对 DSH 的挂载面**（后续包实现）。

## 1. 范围与边界

**范围**：Item 的类型与状态机；capability 的定义、注册、依赖、挂载与卸载；字段的存放与校验；变更事件；错误码；内存实现。

| 维度 | 本规格覆盖 | 不在本规格 | 权威出处 |
|---|---|---|---|
| 领域 | Item、Capability、ItemEvent | 视图、文档、Decision、Bots、外部执行体 | [产品规划](product-plan.md) §3–§4 |
| 存储 | 内存实现的语义；持久化表结构设计（§6） | SQLite provider 实现、迁移 | — |
| 契约 | 内存 API 方法表、错误码、事件负载（§5、§7） | HTTP/Remote/Typert 生成物、MCP 工具面 | — |
| 集成 | 与 DSH 的挂载面设计（§9，后续包） | Cordis 插件实现、client 视图 | [Matter V4 定位](agent-first.md) §11–§12 |
| 交付 | `@matter/item` 包 + 测试 + 文档 + 终端入口脚本 | UI、bots、决策队列 | — |

**边界规则**：Item 内核不感知 PRJ/ISS、不感知视图、不感知 bot；它只提供「一个可挂能力的对象」与「能力如何挂/摘/派生」。任何 PRJ/ISS 语义都来自 capability。

## 2. 架构

### 2.1 分层

```
┌──────────────────────────────────────────────────────────────┐
│ 呈现层（视图 / 文档）· Decision · Bots · 外部执行体（后续包）      │
└──────────────────────────────────────────────────────────────┘
                              │ 只经 @matter/item 的公开 API
┌──────────────────────────────────────────────────────────────┐
│ 远程契约层（M2a）：DTO（JSON-safe）· Typert RPC · SSE 事件流    │
└──────────────────────────────────────────────────────────────┘
                              │ 服务端进程内调用；actor 由认证上下文推导
┌──────────────────────────────────────────────────────────────┐
│ @matter/item · 领域内核                                        │
│  ┌────────────────┐  ┌──────────────────┐  ┌───────────────┐ │
│  │ ItemService     │  │ CapabilityRegistry │  │ EventBus      │ │
│  │ create/get/     │  │ register/unregister │  │ item/*       │ │
│  │ update/attach/  │  │ get/list            │  │ capability/* │ │
│  │ detach/list     │  └──────────────────┘  └───────────────┘ │
│  └────────────────┘              │                            │
│            │                     ▼                            │
│            │          ┌──────────────────────┐               │
│            │          │ Capability（定义）     │               │
│            │          │ id · fields · deps    │               │
│            │          └──────────────────────┘               │
│            ▼                                                 │
│  ┌──────────────────────────────────────────────────────┐    │
│  │ Item（唯一实体）：id · title · status · rev ·          │    │
│  │   parentId? · capabilities[] · fields{capabilityId}   │    │
│  └──────────────────────────────────────────────────────┘    │
└──────────────────────────────────────────────────────────────┘
                              │ 存储端口（§4.3；本包用内存实现）
┌──────────────────────────────────────────────────────────────┐
│ @matter/item-store · 端口（后续包：SQLite provider）            │
└──────────────────────────────────────────────────────────────┘
```

### 2.2 包与模块

| 包 / 模块 | 职责 | 本批交付 |
|---|---|---|
| `@matter/item`（`packages/item/item`） | 领域内核：类型、状态机、ItemService、CapabilityRegistry、存储端口与内存 provider、事件、错误、校验、内置 capability | ✅ |
| `@matter/item-store`（`packages/item/store`） | 端口的 SQLite provider；端口接口与内存 provider 留在 `@matter/item` | ⏳ 后续 |
| 内置 capability 定义（`src/capabilities.ts`） | 内置 capability；并入 `@matter/item`，与内核的校验和派生同包 | ✅ |
| `@matter/item-controller`（`packages/api/item-controller`） | HTTP/Remote/Typert 契约 | ⏳ 后续 |

### 2.3 依赖方向

- `@matter/item` 只依赖 zod 与 node 标准库；**不依赖 DSH、不依赖 Cordis、不依赖 SQLite**（与 v3 `@matter/vocab` 同一立场：浏览器/客户端可安全 import）。
- 上层（controller / client / bots）依赖 `@matter/item`；内核不反向依赖。
- capability 定义由插件通过公开 API 注入，内核不 import 具体 capability。
- **字段校验用 zod**（`src/validate.ts`）：版本与 DSH 一致（4.6.6）；`@matter/item` 的运行时依赖只有 zod。
- **id 由内核分配**：端口不生成 id，避免多个 provider 之间冲突。
- **事件总线手写**（`src/events.ts`）：同步投递，不引入事件库。
- 测试与构建用仓库既有的 vitest 与 tsc，见 [M1 实施计划](m1-kernel-plan.md)。
- **公开契约 JSON-safe**：`Item`、`CapabilityDescriptor`、`ItemQuery`、错误与事件负载只允许 string / number / boolean / null / 数组 / 普通对象；禁止函数、`Date`、`Map`、`Set` 与类实例。`Capability.derive` 不过远程边界（§3.2）。

## 3. 领域模型

### 3.1 Item（唯一实体）

| 字段 | 类型 | 必填 | 语义 |
|---|---|---|---|
| `id` | `string` | 是 | 唯一标识；形式 `ITM-<n>`，由内核分配（§12 Q1）；用户可见编号显示为 `#<n>` |
| `title` | `string` | 是 | 标题，1–500 字符 |
| `status` | `ItemStatus` | 是 | 见 §3.4 状态机 |
| `rev` | `number` | 是 | 修订号，每次写入 +1，从 1 起 |
| `createdAt` | `number` | 是 | epoch ms |
| `updatedAt` | `number` | 是 | epoch ms |
| `parentId` | `string \| null` | 否 | 父 Item；形成 Item 树，见 §3.3 |
| `capabilities` | `string[]` | 是 | 已挂 capability id，去重、保序 |
| `fields` | `Record<string, Record<string, unknown>>` | 是 | 按 capability id 命名空间的字段；见 §3.5 |

**不写入 Item 的**：PRJ/ISS 专有语义（lead、member、dates、progress、health），一律属 capability；派生值（progress 等）不落库。

### 3.2 Capability（定义）

能力分两层：**描述**可序列化、客户端可见；**实现**留在服务端、含派生函数。

**CapabilityDescriptor**（可序列化）：

| 字段 | 类型 | 必填 | 语义 |
|---|---|---|---|
| `id` | `string` | 是 | 如 `children`、`cycle`、`phase`、`milestone`、`acceptance`、`progress`；插件自定义 capability 用 `<plugin>:<name>`（§12 Q3） |
| `label` | `string` | 是 | 展示名 |
| `description` | `string` | 否 | 说明 |
| `fields` | `Record<string, FieldDef>` | 是 | 字段定义（可空对象） |
| `dependsOn` | `string[]` | 否 | 依赖的 capability id；挂载时校验 |
| `version` | `number` | 是 | capability 契约版本；变更字段语义时 +1 |

**Capability**（服务端）：`CapabilityDescriptor & { derive?: (item, ctx) => unknown }`。`ctx` 给出只读 `get` / `list`，因为 `children` 与 `progress` 的派生要读别的 Item；**派生值不进 `fields`、不落库**，由服务端计算后随响应返回（§5.5）。`derive` 不出现在任何远程 DTO 里。

**FieldDef**：`{ type: 'string' | 'number' | 'boolean' | 'date' | 'enum' | 'string[]' | 'ref' | 'object'; required?: boolean; enum?: string[]; ref?: 'item' | 'member'; min?: number; max?: number; default?: unknown }`；`min` / `max` 仅用于 `number` 闭区间，非 `number`、非有限数或 `min > max` 在注册时拒绝 `capability/invalid`，越界拒绝 `item/field-invalid`。

### 3.3 Item 树（parentId）

- `parentId` 指向另一个 Item；同一 workspace 内构成树（无环：写入时校验，成环拒绝）。
- `parentId` 与 `children` capability 的关系：`parentId` 是**结构事实**（属于谁），`children` 是**能力声明**（「这个 Item 可以有子项」）。**已定**：允许不带 `children` 的 Item 有子项（§12 Q5）。
- 删除策略：删除带子项的 Item 需显式 `cascade` 或先改 `parentId`（本包不实现 delete，实现时定）。

### 3.4 状态机（ItemStatus）

七态词表（**已定**，顺序固定）：`ITEM_STATUSES = ['backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled', 'duplicate']`；新建 Item 默认 `todo`（[M7 规格](m7-list-view-spec.md) §4.1）。

| from \ to | backlog | todo | in_progress | in_review | done | canceled | duplicate |
|---|---|---|---|---|---|---|---|
| `backlog` | — | ✅ | ✅ | — | — | ✅ | ✅ |
| `todo` | ✅ | — | ✅ | — | — | ✅ | ✅ |
| `in_progress` | — | ✅ | — | ✅ | ✅ | ✅ | ✅ |
| `in_review` | — | ✅ | ✅ | — | ✅ | ✅ | ✅ |
| `done` | — | ✅ | ✅ | — | — | — | — |
| `canceled` | ✅ | ✅ | — | — | — | — | — |
| `duplicate` | — | ✅ | — | — | — | — | — |

- 重开直接 `update` 改状态，无单独动作（§12 Q17）：`done → todo | in_progress`、`canceled → backlog | todo`、`duplicate → todo`。
- 未列出的转换拒绝 `item/transition-invalid`（details `{ itemId, from, to }`）；同状态 `update` 是 no-op、不报错。不设 `done` 的交付物 close gate（§12 Q2）。

**分层（已定）**：内核 `status` 只表达生命周期，七态写死、不接受插件扩展；业务状态（等谁拍板、卡在哪、评审中）仍由 capability 字段承载（如 `decision.state`），内核不预留、不校验。

### 3.5 fields 命名空间与校验

- `fields` 的键是 capability id；`fields[capabilityId]` 是该 capability 的字段对象。
- **不变量 I-1**：`fields` 只允许出现已挂 capability 的命名空间（attach 后才有；detach 时清除）。
- **不变量 I-2**：`fields[c]` 只能含 `Capability.fields` 声明的键；未声明的键写入拒绝 `item/field-unknown`。
- **不变量 I-3**：`required` 字段在 attach 后必须给值，否则 `item/field-required`。
- 派生值（`derive`）永远不进 `fields`，读取时现算。

## 4. 数据模型（持久化设计）

本包用内存实现；持久化（下一包）按此设计，**不等于已实现**。

### 4.1 表结构（设计）

| 表 | 主键 | 字段 | 说明 |
|---|---|---|---|
| `items` | `id` | `id, title, status, rev, parent_id, created_at, updated_at, capabilities_json, fields_json` | 一行一个 Item；`capabilities_json` 是 id 数组，`fields_json` 是能力字段 |
| `item_events` | `seq`（自增） | `seq, item_id, kind, actor, data_json, at` | 只追加事件流（`item/created`、`item/updated`、`capability/attached`、`capability/detached`） |
| `item_capabilities` | `(item_id, capability_id)` | `item_id, capability_id, attached_at, rev` | 可选：把 capabilities 拆表以支持查询「哪些 Item 挂了 X」；若不拆，则 `items.capabilities_json` 为唯一存储 |

**已定**：能力字段存 `fields_json` + 索引按需（§12 Q6）：capability 是可插拔的，拆表会让插件需要 DDL。

### 4.2 不变量

- I-1/I-2/I-3（§3.5）在写入时校验。
- `rev` 乐观锁：更新带 `expectedRev`，不匹配 → `item/conflict`。
- 事件与主数据同事务写入（持久化时）。
- 派生值不落库。

### 4.3 存储端口（`ItemStore`）

`ItemService` 只经端口读写，不直接接触内存结构。端口接口与内存 provider 都在本包（`src/store.ts`）；SQLite provider 由 `@matter/item-store` 提供。

| 方法 | 语义 |
|---|---|
| `insert(item, events)` | 写入新 Item 与对应事件；id 已由内核分配 |
| `put(item, events)` | 按 `rev` 覆盖既有 Item 并追加事件；`rev` 不大于当前值 → `item/conflict` |
| `get(id)` | 读单个 Item |
| `query(query)` | 按 §5.4 的 `ItemQuery` 返回 `{ items, next? }` |
| `readEvents(query)` | 按 `seq` 升序读事件：`{ since?, limit?, itemId? }` → `{ events, next? }`，供远程订阅重放（§8） |
| `attachedItemIds(capabilityId)` | 已挂该 capability 的 Item id 列表，供 `unregister` 判定 in-use 与填 `details.usedBy` |

**端口不变量**：

- 每个写方法**原子**：Item 与事件一起成功或一起失败。
- 端口不分配 id、不生成事件、不校验字段、不解释 `fields` 内容：这些属于内核。
- 事件按写入顺序追加，端口为每条事件分配单调递增的 `seq`；事件一旦写入不可改。
- 端口不提供 `delete`：事件流只追加。

## 5. 契约与接口

### 5.1 `ItemService` 方法表（内存实现；`@matter/item` 导出）

| 方法 | 输入 | 输出 | 失败（错误码） | 说明 |
|---|---|---|---|---|
| `create(input)` | `{ title, status?, parentId?, capabilities?, fields?, actor, requestId? }` | `Item` | `item/invalid`、`item/parent-not-found`、`item/cycle` | 默认 `status: todo`；`rev: 1`；发 `item/created` |
| `get(id, options?)` | `id`、`{ include? }` | `ItemView \| undefined` | — | `include` 附带派生值（§5.5） |
| `list(query?)` | `ItemQuery`（§5.4） | `{ items: ItemView[], next? }` | `item/invalid` | 条件 AND；缺省按 `createdAt` + `id` 升序 |
| `update(id, patch)` | `{ title?, status?, parentId?, expectedRev?, actor }` | `Item` | `item/not-found`、`item/conflict`、`item/transition-invalid`、`item/cycle`、`item/invalid` | `rev+1`；发 `item/updated` |
| `attach(id, capabilityId, values?)` | `{ values?, actor }` | `Item` | `item/not-found`、`capability/unknown`、`capability/dependency-missing`、`capability/already-attached`、`item/field-invalid` | 校验依赖（§7.2）；写 `fields[capabilityId]`；发 `capability/attached` |
| `detach(id, capabilityId)` | `{ actor }` | `Item` | `item/not-found`、`capability/not-attached`、`capability/in-use`（被其他已挂能力依赖） | 清 `fields[capabilityId]`；发 `capability/detached` |
| `setFields(id, capabilityId, values)` | `{ values, actor }` | `Item` | `item/not-found`、`capability/not-attached`、`item/field-unknown`、`item/field-invalid` | 只改该能力命名空间；`rev+1` |
| `derive(id, capabilityId)` | — | `unknown` | `item/not-found`、`capability/not-attached`、`capability/no-derive` | 调用 `Capability.derive`；不写库 |

**全部写操作**：`rev+1`、`updatedAt = now`、发对应事件。**`actor`**：每个写方法必填，取 `bot:<id>` / `user:<id>` / `system` 之一，进入事件负载（§8）；`actor` 是**服务端输入**，远程契约的 DTO 不暴露它，由 controller 从认证上下文推导后传入（§9）。**`requestId`**：`create` 支持幂等（同 `requestId` 重试返回首次结果）。

### 5.2 `CapabilityRegistry` 方法表

| 方法 | 输入 | 输出 | 失败 | 说明 |
|---|---|---|---|---|
| `register(def)` | `Capability` | `void` | `capability/invalid`、`capability/duplicate` | 重复 id 拒绝；`dependsOn` 必须指向已注册 capability，否则 `capability/invalid`（§12 Q4） |
| `unregister(id)` | `id` | `void` | `capability/unknown`、`capability/in-use` | 有 Item 已挂 / 被其他能力依赖时拒绝 |
| `get(id)` | `id` | `Capability \| undefined` | — | — |
| `list()` | — | `Capability[]` | — | 按注册顺序 |

### 5.3 错误码

| code | 含义 | details |
|---|---|---|
| `item/not-found` | Item 不存在 | `{ itemId }` |
| `item/invalid` | 输入非法（空 title、越界等） | `{ field?, reason? }` |
| `item/conflict` | `expectedRev` 不匹配 | `{ itemId, rev }` |
| `item/transition-invalid` | 状态转换不允许 | `{ itemId, from, to }` |
| `item/cycle` | parentId 成环 | `{ itemId, parentId }` |
| `item/parent-not-found` | parentId 指向不存在的 Item | `{ parentId }` |
| `item/field-unknown` | 写了未声明字段 | `{ capabilityId, field }` |
| `item/field-invalid` | 字段类型/枚举不合法 | `{ capabilityId, field, reason }` |
| `item/field-required` | 必填字段缺失 | `{ capabilityId, field }` |
| `capability/unknown` | capability 未注册 | `{ capabilityId }` |
| `capability/duplicate` | 重复注册 | `{ capabilityId }` |
| `capability/invalid` | 定义非法 | `{ capabilityId?, reason }` |
| `capability/dependency-missing` | 依赖未挂 | `{ capabilityId, missing: string[] }` |
| `capability/already-attached` | 重复挂载 | `{ itemId, capabilityId }` |
| `capability/not-attached` | 摘未挂的能力 | `{ itemId, capabilityId }` |
| `capability/in-use` | 被依赖，不能摘/注销 | `{ capabilityId, usedBy: string[] }` |
| `capability/no-derive` | 该能力无派生 | `{ capabilityId }` |
| `capability/derive-failed` | 派生函数抛错 | `{ itemId, capabilityId, reason }` |

错误遵循 `{ code, message, details? }`；调用方按 `code` 路由，不解析 `message`。`details` 必须可 JSON 序列化，远程层把它映射成 `RemoteError` 的 details（§9）。

### 5.4 查询表达式（`ItemQuery`）

M3 的表格排序、看板分组、日历按日期都依赖按 capability 字段查询；内核在 M1 固定表达式形状，由 provider 实现。

| 字段 | 类型 | 语义 |
|---|---|---|
| `parentId` | `string \| null` | `null` 表示只查根 Item |
| `status` | `ItemStatus \| ItemStatus[]` | 生命周期状态 |
| `capability` | `string \| string[]` | 已挂 capability；数组表示全部满足 |
| `where` | `FieldPredicate[]` | 字段谓词，AND 组合 |
| `orderBy` | `OrderKey[]` | 排序键；缺省 `createdAt` + `id` 升序 |
| `include` | `string[]` | 附带这些 capability 的派生值（§5.5） |
| `limit` | `number` | 1–500，默认 100 |
| `cursor` | `string` | 上一页返回的 `next` |

**FieldPredicate**：`{ path: string; op: 'eq' | 'ne' | 'gt' | 'gte' | 'lt' | 'lte' | 'in' | 'contains'; value: unknown }`。`path` 形如 `cycle.start`，即 `<capabilityId>.<field>`；字段必须在 `Capability.fields` 中声明，否则 `item/invalid`。

**OrderKey**：`{ path: string; dir: 'asc' | 'desc' }`。`path` 可以是 `createdAt`、`updatedAt`、`title`、`status`，或 `<capabilityId>.<field>`。

**语义**：顶层条件与 `where` 是 AND；`orderBy` 末位隐含 `id` 升序，保证 cursor 稳定。

### 5.5 派生值的返回

派生值不进 `fields`、不落库，但随读取响应返回，避免远程客户端逐条调用 `derive`：

- `ItemView = Item & { derived?: Record<string, unknown> }`；`derived` 只在请求了 `include` 时出现，键是 capability id，值必须可 JSON 序列化（§2.3）。
- `include` 里的 capability 未挂或没有 `derive` 时省略该键；`derive` 抛错 → `capability/derive-failed`。
- `derive(id, capabilityId)` 保留，供服务端与单条调试使用。

## 6. 内置 capability 骨架（`已定`，字段可增补）

| capability | 字段（最小） | dependsOn | 派生 | 语义 |
|---|---|---|---|---|
| `children` | — | — | `children: Item[]`（按 parentId 查） | 「这个 Item 可以有子项」 |
| `cycle` | `start: date`、`end: date` | — | — | 时间盒；挂了的 Item 可以当「项目形状」看 |
| `phase` | `name: string`、`start: date`、`end: date` | — | — | 阶段（时间段） |
| `milestone` | `title: string`、`targetDate: date` | — | — | 里程碑（时间点） |
| `acceptance` | `criteria: string[]` | — | — | 验收标准 |
| `progress` | — | `children` | `{ done, total, ratio }`；`done` 只数 `status === 'done'` 的子项，`total` 含全部子项 | 进度（派生值，不落库） |
| `dependency` | `blockedBy: string[]` | — | — | 被哪些 Item 阻塞（单方向，元素为 Item id） |
| `geo` | `lat: number(-90..90)`、`lng: number(-180..180)`、`label: string` | — | — | 经纬度坐标与可选展示名 |
| `schedule` | `start: date`、`end: date` | — | — | Item 自身的计划起止 |
| `assignment` | `assignee: string` | — | — | 该 Item 当前归哪个 Bot 负责（Bot id） |
| `priority` | `level: enum(none / low / medium / high / urgent)`，缺省 `none` | — | — | 优先级（Linear / v3 五档） |

**验收判据**：一个 Item 挂上 `children` + `milestone` 后，数据形态上「当项目形状看」成立（不要求 UI）。

## 7. capability 机制

### 7.1 生命周期

```
register(def) ──► 可用（registry 里） ──► attach(item, id) ──► 已挂（item.capabilities 含 id）
                     │                                            │
                     └──── unregister(id) ◄── 被拒绝（in-use）◄── detach(item, id)
```

### 7.2 依赖校验（`已定`）

- **attach**：先检查 `def.dependsOn` 全部已在 `item.capabilities` 中，缺一 → `capability/dependency-missing`。
- **detach**：检查是否有**已挂**能力的 `dependsOn` 含该 id；有 → `capability/in-use`。
- **unregister**：检查是否有已挂 Item 或已注册能力依赖它；有 → `capability/in-use`。
- 依赖是**直接依赖**；传递依赖由直接依赖的检查传导（A 依赖 B、B 依赖 C：挂 A 时 B 须已挂，B 已挂意味着 C 已挂）。

### 7.3 挂载时的字段校验

- attach 带 `values`：按 `def.fields` 校验类型（§3.2 FieldDef）、必填（`required`）、枚举；不合 → `item/field-invalid` / `item/field-required`。
- attach 不带 `values`：`required` 字段缺失 → `item/field-required`；非必填留空。

### 7.4 派生值

- `derive(item, ctx)` 在 `derive()` 调用时执行；**不入 `fields`**、不落库。
- 派生结果不应可由写入修改；写入 `fields[capabilityId]` 时不接受派生键（若与字段同名的，字段优先——实现时校验）。

### 7.5 capability 与「形状」

- 「项目形状」= 挂了 `children` + `milestone` / `cycle` / `progress` 等；本包只提供 `list({ capability })`，不提供 `shapeOf`（§12 Q7）。
- 「PRJ/ISS 互转」= 加/摘能力；**id 不变**、`parentId` 不变、`timeline` 不变。

## 8. 事件

| 事件 | 负载 | 触发 |
|---|---|---|
| `item/created` | `{ item, actor, at, requestId? }` | `create` |
| `item/updated` | `{ item, changed: string[], actor, at, requestId? }` | `update`、`setFields` |
| `capability/attached` | `{ itemId, capabilityId, actor, at, requestId? }` | `attach` |
| `capability/detached` | `{ itemId, capabilityId, actor, at, requestId? }` | `detach` |

- 事件在端口写入成功之后**同步**投递，按写入顺序。
- 订阅：`on(event, handler, onError?)` 返回取消函数。
- 订阅者抛错被隔离：写入不回滚，异常交给 `onError`，未提供时丢弃。订阅者异常不进 §5.3 错误码表。
- 事件只带 `item` 快照或 `itemId`/`capabilityId`——**不含**派生值。
- 负载与 §4.1 的 `item_events` 对齐：`kind` 是事件名，`actor` 与 `at` 落列，其余进 `data_json`。
- 负载必须可 JSON 序列化（§2.3）。
- 服务端内部用 `on()` 同步订阅；远程客户端走 SSE，按 `seq` 重放（`readEvents`，§4.3），行级可见性由 controller 过滤（§9）。

## 9. 对 DSH 的挂载面（设计，M2a）

- 本包是**纯库**（不 import Cordis）；`@matter/item-controller` 作为 DSH 插件提供 `ctx.item` 服务、Typert 契约与 SSE 事件流。
- `actor` 由 controller 从认证上下文推导；错误 `details` 映射成 `RemoteError`。
- 挂载用 `cordis.patch.yml` 的 `insert`；不 fork DSH。DTO 规则、SSE 重放、端口远程 provider 与行级可见性见 [远程契约设计](remote-contract.md)。

## 10. 测试计划

| 类 | 用例 |
|---|---|
| Item 基本 | create（默认 `todo`、显式七态、rev=1、事件）；get/list（过滤）；update（title、status 合法/非法、expectedRev 冲突、rev 递增） |
| 状态机 | 穷举 7×7 转换矩阵：表内成功，表外拒绝 `item/transition-invalid`，同状态 no-op；终态重开路径 |
| Item 树 | parentId 设置；成环拒绝 `item/cycle`；不存在父 `item/parent-not-found` |
| Capability registry | register/get/list；重复注册拒绝；unregister（在用拒绝、未用通过）；invalid def |
| attach/detach | 依赖缺失拒绝；已挂重复拒绝；摘被依赖拒绝；摘后清字段；事件 |
| 字段校验 | required 缺失；类型错误；枚举错误；未声明键；`fields` 命名空间隔离 |
| 派生 | progress 由 children 计算；派生不落 `fields`；无 derive 报 `capability/no-derive` |
| 事件 | 4 类事件触发与负载；退订；订阅者抛错不影响写入 |
| 幂等 | 同 `requestId` create 返回首次结果 |
| 端口 | insert / put 原子（Item 与事件同成功）；`rev` 不递增 → `item/conflict`；端口不分配 id |
| 查询 | 字段谓词与排序；未知字段路径拒绝 `item/invalid`；cursor 分页稳定；缺省排序 |
| actor | 写方法缺 `actor` 拒绝；`actor` 进入事件负载 |
| 契约序列化 | 公开 DTO 的 JSON round-trip；无函数 / `Date` / `Map` / `Set`；错误 `details` 可序列化 |
| 派生返回 | `include` 附带派生值；未挂或无 `derive` 的 capability 省略；`derive` 抛错报 `capability/derive-failed` |
| 事件读取 | `readEvents` 按 `seq` 升序；`since` 重放不重不漏；`limit` 分页 |

## 11. 交付物清单

| 项 | 路径（建议） |
|---|---|
| 包 | `packages/item/item/`（`@matter/item`） |
| 源码 | `src/index.ts`（类型/常量/错误码）、`src/service.ts`（ItemService）、`src/registry.ts`（CapabilityRegistry）、`src/store.ts`（端口 + 内存 provider）、`src/query.ts`（`ItemQuery` 类型）、`src/validate.ts`（字段校验）、`src/capabilities.ts`（内置 6 个）、`src/events.ts` |
| 测试 | `tests/*.spec.ts` |
| 配置 | `tsconfig.json`、`tsconfig.test.json`（`typecheck:packages` 要求每个包都有 test 配置） |
| 入口 | `scripts/demo.ts`：创建 Item、挂/摘 capability、打印形状与派生值，作为 M1 的可验收入口 |
| README | `packages/item/item/README.md`（Summary / Configuration / Model Experience / Known Limitations） |
| 子系统页 | 新增子系统 reference 页（`docs/subsystems/` 下，名字 item）（类型定义与语义） |
| 索引 | 更新 `docs/architecture.md`、`docs/subsystems/README.md` |

## 12. 已定决策

| # | 决策 | 决定 |
|---|---|---|
| Q1 | id 形式 | `ITM-<n>`，由内核单调计数器分配；端口不分配 id；用户可见编号显示为 `#<n>`（如 `#12`） |
| Q2 | 状态词表 | 七态 `backlog / todo / in_progress / in_review / done / canceled / duplicate`，新建默认 `todo`；显式转换矩阵，不设 `done` close gate；内核不扩展，业务状态放 capability 字段 |
| Q3 | capability id 命名空间 | 内置用裸 id；插件用 `<plugin>:<name>` |
| Q4 | 依赖注册顺序 | `dependsOn` 必须指向已注册 capability |
| Q5 | parentId 与 children | 允许不带 `children` 的 Item 有子项 |
| Q6 | 能力字段存储 | `fields_json` + 索引按需 |
| Q7 | 形状查询 | 只提供 `list({ capability })`，不提供 `shapeOf` |
| Q8 | 内置能力必填字段 | 全部无必填，允许先挂后填 |
| Q9 | 事件语义 | 同步投递、按写入顺序、订阅者异常隔离 |
| Q10 | `list` 排序 | 缺省 `createdAt` + `id` 升序 |
| Q11 | `requestId` 幂等 | 同 id 不同内容 → `item/conflict`；内存实现保留最近 1024 条 |
| Q12 | `delete` | 不提供；取消用 `canceled` |
| Q13 | `date` 字段格式 | ISO 8601 字符串 |
| Q14 | `actor` | 每个写方法必填，取 `bot:<id>` / `user:<id>` / `system` |
| Q15 | 端口写操作 | 原子：Item 与事件同成功同失败 |
| Q16 | 查询表达式 | `where` + `orderBy` + `<capabilityId>.<field>` 路径（§5.4） |
| Q17 | 重开语义 | `update` 直接改状态，无单独动作：`done → todo | in_progress`、`canceled → backlog | todo`、`duplicate → todo` |
| Q18 | M1 的远程范围 | 契约 JSON-safe + 序列化测试；Typert 契约生成、SSE、controller 包在 M2a |
| Q19 | 事件远程通道 | SSE + `since` 重放；行级可见性由 controller 过滤 |
| Q20 | `actor` 来源 | 服务端从认证上下文推导；远程 DTO 不暴露 `actor` 输入 |
| Q21 | FieldDef 范围约束 | 可选 `min` / `max` 仅用于 `number` 闭区间，越界拒绝 `item/field-invalid`（[M3b 规格](m3b-presentation-spec.md) §13 Q2） |
| Q22 | M3b 内置能力 | 追加 `dependency`、`geo`、`schedule`（第 9–11 个，§6；[M3b 规格](m3b-presentation-spec.md) §4.1） |
| Q23 | M4 指派能力 | 追加 `assignment`（第 12 个，§6；[M4 规格](m4-bots-spec.md) §4.3） |
| Q24 | M7 优先级能力 | 追加 `priority`（第 13 个，§6；[M7 规格](m7-list-view-spec.md)） |

取舍理由见 Agent Notes；实施影响见 [M1 实施计划](m1-kernel-plan.md)。

## Dev Note

本节非权威。本规格第一版写于 2026-12-31；跨期接口（存储端口、事件 `actor`、查询表达式）在同日的规划评审中补齐，Q1–Q17 已全部拍板。
