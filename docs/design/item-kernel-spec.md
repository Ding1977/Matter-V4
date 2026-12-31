# Matter V4 · Item 内核与 capability 机制 · 技术规格

- 状态：评审稿（待评审）
- 日期：2026-12-31
- 基线：matter-v4 `main`（`ef4330a`，2026-12-31）
- 相关文档：[产品规划](product-plan.md)、[Matter V4 定位](agent-first.md)、[架构地图](../architecture.md)
- 标注约定：「已定」= 本规格拍板的决定；「待定」= 依赖后续调研或评审，不写成已定事实。

## 0. 结论摘要

Matter V4 只有一个核心实体 **Item**。Item 的能力（children / cycle / phase / milestone / acceptance / progress / health …）由 **capability 插件**提供：capability 注册进 registry，Item 按需挂/摘。**PRJ / ISS 不是两种实体**，而是同一个 Item 挂了不同 capability 之后的形状。

首批交付 `@matter/item` 包：纯内存实现、capability registry、attach/detach、6 个内置 capability 骨架、事件、错误码、测试与文档。本规格同时定义**持久化模型**（下一包实现，不阻塞本包）与**对 DSH 的挂载面**（后续包实现）。

## 1. 范围与边界

**范围**：Item 的类型与状态机；capability 的定义、注册、依赖、挂载与卸载；字段的存放与校验；变更事件；错误码；内存实现。

| 维度 | 本规格覆盖 | 不在本规格 | 权威出处 |
|---|---|---|---|
| 领域 | Item、Capability、ItemEvent | 视图、文档、Decision、Bots、外部执行体 | [产品规划](product-plan.md) §3–§4 |
| 存储 | 内存实现的语义；持久化表结构设计（§6） | SQLite provider 实现、迁移 | — |
| 契约 | 内存 API 方法表、错误码、事件负载（§5、§7） | HTTP/Remote/Typert 生成物、MCP 工具面 | — |
| 集成 | 与 DSH 的挂载面设计（§9，待定） | Cordis 插件实现、client 视图 | [Matter V4 定位](agent-first.md) §11–§12 |
| 交付 | `@matter/item` 包 + 测试 + 文档 | UI、bots、决策队列 | — |

**边界规则**：Item 内核不感知 PRJ/ISS、不感知视图、不感知 bot；它只提供「一个可挂能力的对象」与「能力如何挂/摘/派生」。任何 PRJ/ISS 语义都来自 capability。

## 2. 架构

### 2.1 分层

```
┌──────────────────────────────────────────────────────────────┐
│ 呈现层（视图 / 文档）· Decision · Bots · 外部执行体（后续包）      │
└──────────────────────────────────────────────────────────────┘
                              │ 只经 @matter/item 的公开 API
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
                              │ 存储端口（§6；本包用内存实现）
┌──────────────────────────────────────────────────────────────┐
│ @matter/item-store · 端口（后续包：SQLite provider）            │
└──────────────────────────────────────────────────────────────┘
```

### 2.2 包与模块

| 包 / 模块 | 职责 | 本批交付 |
|---|---|---|
| `@matter/item`（`packages/item/item`） | 领域内核：类型、状态机、ItemService、CapabilityRegistry、事件、错误、内存实现 | ✅ |
| `@matter/item-store`（`packages/item/store`） | 存储端口 + 内存 provider；SQLite provider 后续 | ⏳ 后续 |
| `@matter/item-capabilities`（`packages/item/capabilities`） | 内置 capability 定义（children / cycle / phase / milestone / acceptance / progress） | 并入本包或独立，实现时定 |
| `@matter/item-controller`（`packages/api/item-controller`） | HTTP/Remote/Typert 契约 | ⏳ 后续 |

### 2.3 依赖方向

- `@matter/item` 只依赖 node 标准库；**不依赖 DSH、不依赖 Cordis、不依赖 SQLite**（与 v3 `@matter/vocab` 同一立场：浏览器/客户端可安全 import）。
- 上层（controller / client / bots）依赖 `@matter/item`；内核不反向依赖。
- capability 定义由插件通过公开 API 注入，内核不 import 具体 capability。

## 3. 领域模型

### 3.1 Item（唯一实体）

| 字段 | 类型 | 必填 | 语义 |
|---|---|---|---|
| `id` | `string` | 是 | 唯一标识；形式 `ITM-<n>`（待定，见 §12） |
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

| 字段 | 类型 | 必填 | 语义 |
|---|---|---|---|
| `id` | `string` | 是 | 如 `children`、`cycle`、`phase`、`milestone`、`acceptance`、`progress`；插件自定义 capability 用 `x-<name>` 或 `<plugin>:<name>`（待定，见 §12） |
| `label` | `string` | 是 | 展示名 |
| `description` | `string` | 否 | 说明 |
| `fields` | `Record<string, FieldDef>` | 是 | 字段定义（可空对象） |
| `dependsOn` | `string[]` | 否 | 依赖的 capability id；挂载时校验 |
| `derive` | `(item) => unknown` | 否 | 派生值（如 progress）；**派生值不进 `fields`、不落库** |
| `version` | `number` | 是 | capability 契约版本；变更字段语义时 +1 |

**FieldDef**：`{ type: 'string' | 'number' | 'boolean' | 'date' | 'enum' | 'string[]' | 'ref' | 'object'; required?: boolean; enum?: string[]; ref?: 'item' | 'member'; default?: unknown }`。

### 3.3 Item 树（parentId）

- `parentId` 指向另一个 Item；同一 workspace 内构成树（无环：写入时校验，成环拒绝）。
- `parentId` 与 `children` capability 的关系：`parentId` 是**结构事实**（属于谁），`children` 是**能力声明**（「这个 Item 可以有子项」）。**待定**：是允许不带 children 的 Item 有子项，还是强制要求父 Item 挂 children（§12）。
- 删除策略：删除带子项的 Item 需显式 `cascade` 或先改 `parentId`（本包不实现 delete，实现时定）。

### 3.4 状态机（ItemStatus）

首版最小词表（**已定**，可扩展）：

```
open ──► in_progress ──► done
  │           │             ▲
  │           ▼             │
  └──────► canceled ◄───────┘
```

| 转换 | 允许 |
|---|---|
| `open → in_progress` · `open → canceled` | ✅ |
| `in_progress → done` · `in_progress → canceled` | ✅ |
| `done → in_progress`（重开） | ✅ 需显式「重开」语义（待定：直接改 or 单独动作） |
| `canceled → open` | ✅ 重开 |
| 其余 | 拒绝 `item/transition-invalid` |

**待定**：是否沿用 v3 的七态（backlog/todo/in_progress/in_review/done/canceled/duplicate）。本规格取最小四态，理由：状态应由 capability / 流程插件决定，内核只保底。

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

**待定**：能力字段是否拆表（每 capability 一表 vs `fields_json`）。本规格推荐 **`fields_json` + 索引按需**：capability 是可插拔的，拆表会让插件需要 DDL。

### 4.2 不变量

- I-1/I-2/I-3（§3.5）在写入时校验。
- `rev` 乐观锁：更新带 `expectedRev`，不匹配 → `item/conflict`。
- 事件与主数据同事务写入（持久化时）。
- 派生值不落库。

## 5. 契约与接口

### 5.1 `ItemService` 方法表（内存实现；`@matter/item` 导出）

| 方法 | 输入 | 输出 | 失败（错误码） | 说明 |
|---|---|---|---|---|
| `create(input)` | `{ title, status?, parentId?, capabilities?, fields?, requestId? }` | `Item` | `item/invalid`、`item/parent-not-found`、`item/cycle` | 默认 `status: open`；`rev: 1`；发 `item/created` |
| `get(id)` | `id` | `Item \| undefined` | — | — |
| `list(query?)` | `{ parentId?, capability?, status?, limit?, cursor? }` | `{ items, next? }` | `item/invalid` | 过滤为 AND；`capability` 过滤已挂该能力的 Item |
| `update(id, patch)` | `{ title?, status?, parentId?, expectedRev? }` | `Item` | `item/not-found`、`item/conflict`、`item/transition-invalid`、`item/cycle`、`item/invalid` | `rev+1`；发 `item/updated` |
| `attach(id, capabilityId, values?)` | `{ values? }` | `Item` | `item/not-found`、`capability/unknown`、`capability/dependency-missing`、`capability/already-attached`、`item/field-invalid` | 校验依赖（§7.2）；写 `fields[capabilityId]`；发 `capability/attached` |
| `detach(id, capabilityId)` | — | `Item` | `item/not-found`、`capability/not-attached`、`capability/in-use`（被其他已挂能力依赖） | 清 `fields[capabilityId]`；发 `capability/detached` |
| `setFields(id, capabilityId, values)` | `values` | `Item` | `item/not-found`、`capability/not-attached`、`item/field-unknown`、`item/field-invalid` | 只改该能力命名空间；`rev+1` |
| `derive(id, capabilityId)` | — | `unknown` | `item/not-found`、`capability/not-attached`、`capability/no-derive` | 调用 `Capability.derive`；不写库 |

**全部写操作**：`rev+1`、`updatedAt = now`、发对应事件。**`requestId`**：`create` 支持幂等（同 `requestId` 重试返回首次结果）。

### 5.2 `CapabilityRegistry` 方法表

| 方法 | 输入 | 输出 | 失败 | 说明 |
|---|---|---|---|---|
| `register(def)` | `Capability` | `void` | `capability/invalid`、`capability/duplicate` | 重复 id 拒绝；校验 `dependsOn` 指向已注册（或允许先注册后依赖？**待定** §12） |
| `unregister(id)` | `id` | `void` | `capability/unknown`、`capability/in-use` | 有 Item 已挂 / 被其他能力依赖时拒绝 |
| `get(id)` | `id` | `Capability \| undefined` | — | — |
| `list()` | — | `Capability[]` | — | 按注册顺序 |

### 5.3 错误码

| code | 含义 |
|---|---|
| `item/not-found` | Item 不存在 |
| `item/invalid` | 输入非法（空 title、越界等） |
| `item/conflict` | `expectedRev` 不匹配 |
| `item/transition-invalid` | 状态转换不允许 |
| `item/cycle` | parentId 成环 |
| `item/parent-not-found` | parentId 指向不存在的 Item |
| `item/field-unknown` | 写了未声明字段 |
| `item/field-invalid` | 字段类型/枚举不合法 |
| `item/field-required` | 必填字段缺失 |
| `capability/unknown` | capability 未注册 |
| `capability/duplicate` | 重复注册 |
| `capability/invalid` | 定义非法 |
| `capability/dependency-missing` | 依赖未挂 |
| `capability/already-attached` | 重复挂载 |
| `capability/not-attached` | 摘未挂的能力 |
| `capability/in-use` | 被依赖，不能摘/注销 |
| `capability/no-derive` | 该能力无派生 |

错误遵循 `{ code, message }`；调用方按 `code` 路由，不解析 `message`。

## 6. 内置 capability 骨架（`已定`，字段可增补）

| capability | 字段（最小） | dependsOn | 派生 | 语义 |
|---|---|---|---|---|
| `children` | — | — | `children: Item[]`（按 parentId 查） | 「这个 Item 可以有子项」 |
| `cycle` | `start: date`、`end: date` | — | — | 时间盒；挂了的 Item 可以当「项目形状」看 |
| `phase` | `name: string`、`start: date`、`end: date` | — | — | 阶段（时间段） |
| `milestone` | `title: string`、`targetDate: date` | — | — | 里程碑（时间点） |
| `acceptance` | `criteria: string[]` | — | — | 验收标准 |
| `progress` | — | `children` | `{ done, total, ratio }`（由 children 的 status 计算） | 进度（派生值，不落库） |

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

- `derive(item)` 在 `derive()` 调用时执行；**不入 `fields`**、不落库。
- 派生结果不应可由写入修改；写入 `fields[capabilityId]` 时不接受派生键（若与字段同名的，字段优先——实现时校验）。

### 7.5 capability 与「形状」

- 「项目形状」= 挂了 `children` + `milestone` / `cycle` / `progress` 等（**待定**：定义一种「shape」查询：`item.capabilities` 含某集合即视为某形状；本包只提供 `list({ capability })`）。
- 「PRJ/ISS 互转」= 加/摘能力；**id 不变**、`parentId` 不变、`timeline` 不变。

## 8. 事件

| 事件 | 负载 | 触发 |
|---|---|---|
| `item/created` | `{ item }` | `create` |
| `item/updated` | `{ item, changed: string[] }` | `update`、`setFields` |
| `capability/attached` | `{ itemId, capabilityId }` | `attach` |
| `capability/detached` | `{ itemId, capabilityId }` | `detach` |

- 事件发在**持久层写入之后**（内存实现同序）。
- 订阅：`on(event, handler)` 返回取消函数。
- 事件只带 `itemId`/`capabilityId`（或 `item` 快照）——**不含**派生值。

## 9. 对 DSH 的挂载面（设计，待定/后续包）

- 本包是**纯库**（不 import Cordis）；后续 `@matter/item-controller` 作为 DSH 插件向 `ctx` 提供 `ctx.item` 服务（`provide('item', service)`），并暴露 Typert Remote / MCP 工具。
- 挂载：`cordis.patch.yml` 里 `insert` 一行（照 v3 `@matter/ui-matter` 的写法）；插件包 `engines.dsh` 约束在实现时定。
- 不 fork DSH；不引入 DSH 之外依赖。

## 10. 测试计划

| 类 | 用例 |
|---|---|
| Item 基本 | create（默认值、rev=1、事件）；get/list（过滤）；update（title、status 合法/非法、expectedRev 冲突、rev 递增） |
| 状态机 | 所有合法转换；所有非法转换拒绝 `item/transition-invalid` |
| Item 树 | parentId 设置；成环拒绝 `item/cycle`；不存在父 `item/parent-not-found` |
| Capability registry | register/get/list；重复注册拒绝；unregister（在用拒绝、未用通过）；invalid def |
| attach/detach | 依赖缺失拒绝；已挂重复拒绝；摘被依赖拒绝；摘后清字段；事件 |
| 字段校验 | required 缺失；类型错误；枚举错误；未声明键；`fields` 命名空间隔离 |
| 派生 | progress 由 children 计算；派生不落 `fields`；无 derive 报 `capability/no-derive` |
| 事件 | 4 类事件触发与负载；退订 |
| 幂等 | 同 `requestId` create 返回首次结果 |

## 11. 交付物清单

| 项 | 路径（建议） |
|---|---|
| 包 | `packages/item/item/`（`@matter/item`） |
| 源码 | `src/index.ts`（类型/常量/错误码）、`src/service.ts`（ItemService）、`src/registry.ts`（CapabilityRegistry）、`src/capabilities.ts`（内置 6 个）、`src/events.ts` |
| 测试 | `tests/*.spec.ts` |
| README | `packages/item/item/README.md`（Summary / Configuration / Model Experience / Known Limitations） |
| 子系统页 | 新增子系统 reference 页（`docs/subsystems/` 下，名字 item）（类型定义与语义） |
| 索引 | 更新 `docs/architecture.md`、`docs/subsystems/README.md` |

## 12. 开放问题（待评审拍板）

| # | 问题 | 备选 | 影响 |
|---|---|---|---|
| Q1 | id 形式 | `ITM-<n>` / `cuid` / 自定义 | 持久化、引用格式 |
| Q2 | 状态词表 | 最小四态 / v3 七态 | 所有上层 UI/bot |
| Q3 | capability id 命名空间 | 裸 id（`cycle`）/ `x-` 前缀 / `<plugin>:<name>` | 插件冲突 |
| Q4 | 依赖注册顺序 | 允许先 register 后补依赖 / 必须依赖已注册 | registry 行为 |
| Q5 | parentId 与 children | 允许无 children 有子项 / 强制父挂 children | 树语义 |
| Q6 | 能力字段存储 | `fields_json` / 每 capability 拆表 | 持久化、插件 DDL |
| Q7 | describe/转义「形状」 | 提供 `shapeOf(item)` / 只靠 `list({capability})` | 上层使用 |

## Dev Note

本节非权威。规格中的「待定」项在实现前由评审拍板；本规格第一版写于 2026-12-31，随 `docs/design/product-plan.md` 一同评审。
