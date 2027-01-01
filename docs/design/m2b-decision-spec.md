# M2b · 决策与时间线 · 技术规格

- 状态：已实现（M2b）
- 日期：2026-12-31
- 基线：matter-v4 `main`（2026-12-31）；依赖 M1 内核（[Item 内核规格](item-kernel-spec.md)）与 M2a 远程契约层（[M2a 技术规格](remote-contract.md)）
- 依据：[产品规划](product-plan.md) §3–§6；[Item 内核规格](item-kernel-spec.md) §3.2、§3.4、§5.4、§6；[前端规划](frontend-plan.md) §6；DSH 源码 `~/projects/dsh-src`（0.4.0-alpha.1）的 session / deliverables / interaction 包
- 标注约定：「已定」= 本规格拍板的决定；全部决策见 §8。

## 0. 结论摘要

M2b 交付「人只看决策队列就能拍板，每个决策与状态变更可回溯到 actor 与证据」的最小闭环。**Decision 不是独立实体，而是挂在 Item 上的 `decision` capability**：待拍板的事本身是一个 Item，挂上 `decision` 后具备「待你决定」的形状；决策队列是 `list({ capability: 'decision', where: [...] })` 的一个投影。

M2b 只做基础：三种类型（`decision` / `question` / `approval`）、选项、推荐、回答与 `open → answered` 单向状态机；不做超时、升级链、撤回。Timeline 由 Item 事件流（Matter 自己的账）与 DSH session 事件（bot 活动）承担，Evidence 由 DSH 的 `deliverables/presented`、`workspace/changes`、`attachments` 承担；Matter 不自建 timeline / evidence 存储。

## 1. 范围与边界

| 维度 | 本规格覆盖 | 不在本规格 | 权威出处 |
|---|---|---|---|
| 领域 | `decision` capability 定义、字段、状态机（§2） | 独立 Decision 实体、Decision 表 | [产品规划](product-plan.md) §3 |
| 队列 | Needs-you 查询：未回答的 decision Item（§3） | 优先级算法、SLA、通知 | — |
| 时间线 | Item 事件流 + DSH session 事件（§4） | 自建 Timeline 存储、不可变审计 | [产品规划](product-plan.md) §9 |
| 证据 | DSH 交付物事件与附件引用（§4） | 自建 Evidence 实体、证据采集与快照 | — |
| 契约 | 复用 M2a 方法 + 新增 `answer`、`events`（§5） | 新的错误码表 | [M2a 技术规格](remote-contract.md) §4、§6 |
| 阶段边界 | 类型、选项、推荐、回答、两态状态机 | 超时、升级链、撤回/重开、多轮追问、多回答者 | — |

**边界规则**：决策的业务语义靠 capability 字段与 `answer` 方法的规则承载；Item 内核不新增 Decision 专用类型、不改事件词表、不改错误码表。

## 2. 领域模型：`decision` capability

「Decision 是挂在 Item 上的 capability」：它没有独立 id、独立路由或独立存储，ID 就是所属 Item 的 `id`（`ITM-<n>`）；Item 的生命周期 `status`（七态 `backlog / todo / in_progress / in_review / done / canceled / duplicate`，默认 `todo`）保持不变，业务状态放 `decision.state`（符合内核状态分层，[Item 内核规格](item-kernel-spec.md) §3.4）；决策队列仍按 `decision.state === 'open'`，与 Item 状态无关。一个决策 Item 可以同时挂 `acceptance`、`children` 等其它 capability，互不影响。

**capability 定义（`已定`）**：

| 属性 | 值 |
|---|---|
| `id` | `decision`（内置 capability，裸 id） |
| `label` | `决策` |
| `description` | 需要人拍板、回答或批准的事项 |
| `version` | `1` |
| `dependsOn` | 无 |
| `derive` | 无（队列靠 `list` 查询，不派生） |

**字段（全部无必填，与 M1 约定一致）**：

| 字段 | `FieldDef` | 语义 |
|---|---|---|
| `kind` | `{ type: 'enum', enum: ['decision', 'question', 'approval'], default: 'decision' }` | 类型：`decision` 多选一、`question` 自由回答、`approval` 批准/拒绝 |
| `state` | `{ type: 'enum', enum: ['open', 'answered'], default: 'open' }` | 业务状态；创建/挂载时缺省由内核 `default` 写入 `open` |
| `prompt` | `{ type: 'string' }` | 要人拍板或回答的问题 |
| `options` | `{ type: 'string[]' }` | 可选答案（展示文本）；`question` 可为空；`approval` 约定 `['approve', 'reject']` |
| `recommended` | `{ type: 'string' }` | bot 的推荐选项（应为 `options` 之一；不强制校验） |
| `answer` | `{ type: 'string' }` | 人的回答：所选选项文本（`decision` / `approval`）或自由文本（`question`） |
| `sessionId` | `{ type: 'string' }` | 提出该决策的 DSH 会话 id，作为 Timeline / Evidence 的引用入口（§4） |

- **回答者用 actor**：`fields.decision` 不存回答者与回答时间；权威出处是写入事件 `item/updated` 的 `actor` 与 `at`（内核事件负载），读 Timeline 时回溯，不冗余落字段。
- **状态机（`已定`）**：

```
open ──answer──► answered
```

- 仅 `open` 可回答；`answered` 是终态，再次 `answer` 拒绝 `item/invalid`（`{ field: 'state' }`）；不提供撤回或重开。
- **选项与回答规则（`answer` 方法执行）**：`answer` 非空；`kind` 为 `decision` 或 `approval` 时，`answer` 必须是 `options` 成员，否则 `item/field-invalid`（`{ capabilityId: 'decision', field: 'answer', reason }`）；`kind` 为 `question` 时接受任意非空字符串。
- **挂载与创建**：复用 M2a 的 `create` / `attach` / `setFields`，如 `create({ title, capabilities: ['decision'], fields: { decision: { kind: 'approval', prompt, options: ['approve', 'reject'], recommended: 'approve', sessionId } } })`；`state` 缺省自动为 `open`。
- **不做**：超时、升级链（escalation）、撤回（`answered → open`）、多轮追问、多回答者签署。

## 3. 队列查询（Needs-you）

队列是查询投影，不新增存储或队列 RPC：

```text
list({
  capability: 'decision',
  where: [{ path: 'decision.state', op: 'eq', value: 'open' }],
  orderBy: [{ path: 'createdAt', dir: 'asc' }],
})
```

- 过滤未回答的 decision Item；`state` 由 `default: 'open'` 落盘，缺失的旧数据不在队列内（不靠读取端补默认）。
- 排序：缺省 `createdAt` 升序（先提出先处理）；客户端可切 `updatedAt` 或 `title`；末位隐含 `id` 升序保证 cursor 稳定。
- 分页：`limit` 默认 100、最大 500，`cursor` 传上一页 `next`。
- 响应 `QueryResult.items` 即决策卡列表（`ItemView`，含 `fields.decision`）；`answer` 后 `state = 'answered'`，自动离开队列。
- 其它投影：历史队列 = `where decision.state eq answered`；全部决策 = 仅 `capability: 'decision'`。

## 4. Timeline / Evidence（复用 DSH 已有能力）

DSH 0.4（`~/projects/dsh-src`）没有名为 timeline 或 evidence 的独立包；两者由已有机制组合承担，Matter 不新建表、不新建实体。

| 层 | 采用的能力 | 模型 / 事件 | 写入方 | 读取路径 |
|---|---|---|---|---|
| Item 事件流（Matter 的账） | 内核已有 `item_events` | `StoredEvent { seq, kind, itemId, payload }`；`payload` 带 `actor`、`at` | `ItemService` 写方法（含 `answer`） | 新增 `matterItems/events`；SSE `since` 重放 |
| bot 活动（会话记录） | `@deepseek-ai/dsh-session` 的 `SessionEvent` 日志（`seq` 单调、持久；`ctx.sessions` / `ctx.sessionQuery`；浏览器经 `api/session-controller` 的 `session` namespace Remote：`events`、`observeEvent`、`follow`） | `SessionEvent { type, seq, time, data }`；`tool/call`、`tool/result`、`deliverables/presented`、`workspace/changes`、`approval/asked`、`approval/decided`、`job/registered`、`job/settled`、`todo/write` 等 | DSH 各插件（`session.append`） | 客户端调 DSH 已有 `ctx.remote.session.events(sessionId, …)`；Host 内 `ctx.sessionQuery.filterEvents(sessionId, { type })`；Matter 只读 |
| Evidence（交付物/证据） | `@deepseek-ai/dsh-tool-present` 的 `deliverables/presented`；`@deepseek-ai/dsh-workspace-changes` 的 `workspace/changes`；`@deepseek-ai/dsh-attachment` 的 `ctx.attachments` | `PresentedFile { path, description? }`；`WorkspaceChangedFile { path, display, added, deleted, binary?, oversized? }`；`FileAttachmentRef`（`attachmentId` = sha256） | `present` 工具、workspace-changes recorder、附件服务 | 从关联 session 的事件取引用；二进制原件按 `attachmentId` 读 |

**接法**：

- **关联**：`decision.sessionId` 指向提出该决策的 DSH 会话（M4 的 bot 自动填；M2b 由创建方填）；不建独立关联表。
- **Timeline 视图**：客户端按 `itemId` 调 `matterItems/events` 得 Matter 自己的账（含 `actor`、`at`）；若 `decision.sessionId` 存在，再调 DSH 已有的 `session.events(sessionId, …)` 得会话事件；两路按时间归并展示，均为只读引用。
- **Evidence 视图**：从同一 session 的事件中筛 `deliverables/presented` 与 `workspace/changes`，字段形状直接使用 DSH 类型；二进制证据引用 `FileAttachmentRef.attachmentId`；Matter 不复制文件、不建 evidence 表。
- **证据锚点**：回答决策写入 `item/updated`，带 `actor`（回答者）、`at`、`changed: ['fields.decision']`，事件 `item` 快照含 `answer` 与 `state = 'answered'`；回答可回溯到人。
- **不复用**：`todo`（会话内无 id、整表覆盖）、`goal` / `plan-mode`（会话内单值状态机）、`jobs`（进程内，stream 只适合实时观察）、`approval`（工具权限语义，无多选项与业务状态机）。
- **约束**：DSH session 的已知事件词汇是持久化重建的校验依据，跨仓插件不能安全追加自定义事件；Matter 事件只进 Item 事件流，不写 DSH session。`workspace/changes` 的摘要仅保存在 Host 内存，宿重启后按事件里的 `WorkspaceChangedFile` 列表回溯，不依赖内存摘要。

**开放问题**：

1. 一个 Item 关联多个 DSH 会话（M4 bots 多次运行）时，是加 `sessions: string[]` 还是独立关联；M2b 先单 `sessionId`。
2. 宿主重启后 diff 摘要丢失：M4 是否把证据快照复制进 Matter。
3. `session.events` 的可见性与 Item 可见性对齐（M6 权限插件）。

## 5. 契约（DTO / 远程方法）

- **复用 M2a**：`create`、`attach`、`setFields`、`get`、`list`、`capabilities` 承载决策的创建、字段修改、队列查询、详情与表单渲染；DTO 复用内核类型，`CapabilityDescriptor` 经 `capabilities()` 返回第 7 个内置 `decision`。
- **新增 1 个写方法 `matterItems/answer`**：

| 方法 | 输入 | 输出 | 失败错误码 |
|---|---|---|---|
| `answer(itemId, request)` | `itemId: string`、`request: { answer: string }` | `Item`（`state = 'answered'`、`answer`、`rev + 1`） | `item/not-found`、`capability/not-attached`、`item/field-invalid`、`item/invalid` |

- `answer` 的 `actor` 由 controller 从 principal 推导（无 `actor` 入参）；规则校验在 controller 的 decision 规则里，写入委托内核 `setFields`（单次 `rev + 1`、单个 `item/updated` 事件）；不新增错误码。
- **新增 1 个读方法 `matterItems/events`**（Timeline 读取）：

| 方法 | 输入 | 输出 | 失败错误码 |
|---|---|---|---|
| `events(request)` | `request: EventQuery`（`{ itemId?, since?, limit? }`，内核 `@matter/item` 类型） | `EventPage`（`{ events: StoredEvent[]; next?: number }`） | `item/invalid`（`limit` 越界） |

- 不复用 `list` 或 SSE 读历史：`list` 查 Item 快照，SSE 是实时流（`since` 重放为全局流，不按 `itemId` 过滤）；`events` 直接暴露内核端口 `readEvents`，按 `seq` 升序、不重不漏。
- DTO 沿用 M2a 规则：复用内核类型、JSON-safe、无函数 / `Date` / `Map` / `Set`。

## 6. 测试计划

| 类 | 用例 |
|---|---|
| capability 定义 | `decision` 进内置 registry（共 7 个）；`version: 1`、7 字段无 `required`；`kind` 缺省 `decision`、`state` 缺省 `open`；`capabilities()` 含 `decision` |
| 状态机 | 缺省 `state = open`；`answer` 写 `state = answered` + `answer`，`rev + 1` 且只发一个 `item/updated`；`answered` 再回答拒绝 `item/invalid`；未挂拒绝 `capability/not-attached`；不存在 `item/not-found` |
| 选项校验 | `decision` 的 `answer` 不在 `options` → `item/field-invalid`；空 `answer` → `item/field-invalid`；`approval` 只接受 `approve` / `reject`；`question` 接受任意非空文本 |
| 队列查询 | `list({ capability: 'decision', where: [state eq open] })` 只返回未回答；回答后离开队列；`orderBy createdAt` 稳定；`cursor` 分页不重不漏 |
| 回答者 actor | 经 Remote `answer` 的 `actor` 来自 principal（`user:owner`），请求带 `actor` 被剥离；事件 `item/updated` 的 `actor` 为回答者 |
| Timeline | `events({ itemId })` 返回该 Item 全部事件（`seq` 升序）；回答事件含 `actor` / `at` / `changed`；`since` 分页不重不漏；`limit` 越界 `item/invalid` |
| Evidence 引用 | `decision.sessionId` 关联 DSH 会话；按 DSH session 事件形状核对 `deliverables/presented` 与 `workspace/changes` 可按类型筛选；Matter 无新存储表 |
| 契约 | 两个新方法的 DTO JSON round-trip；无 `actor` 入参；`EventPage` / `StoredEvent` 可序列化 |
| 端到端（L2） | 创建 decision / question / approval 各一条；Needs-you 队列列出；逐条回答；历史队列；Timeline 回溯 `actor`；证据引用 |

## 7. 交付物清单

| 项 | 路径 |
|---|---|
| capability 定义 | `packages/item/item/src/capabilities.ts`（新增 `decisionCapability` 并注册为第 7 个内置） |
| 内核测试 | `packages/item/item/tests/decision.spec.ts` |
| 回答规则 | `packages/api/item-controller/src/decision.ts`（状态机与选项校验） |
| Remote 方法 | `packages/api/item-controller/src/remote.ts`（新增 `answer`、`events`） |
| controller 测试 | `packages/api/item-controller/tests/decision.spec.ts`、`events.spec.ts`（补充） |
| 前端投影 | `packages/client/ui-matter/src/client/domain/decision-views.ts`（`toDecisionQueueViewModel`、`toTimelineViewModel`、`toEvidenceViewModel` 纯 TypeScript 投影；React 决策卡与 Timeline / Evidence 页签归 M3a） |
| 验证证据 | `default-workspace/verification/M2b/`（`run-m2b.mjs` Node 真机：三条决策、队列、回答、历史、Timeline / Evidence 投影；浏览器渲染归 M3a） |
| 文档 | `docs/subsystems/item.md`（`decision` capability）；本规格 |

## 8. 已定决策

| # | 决策 | 决定 |
|---|---|---|
| Q1 | Decision 建模 | 挂在 Item 上的 `decision` capability，不是独立实体；id 即 Item id |
| Q2 | capability 契约 | id `decision`、`version: 1`、7 字段全部无必填、`kind` 缺省 `decision`、`state` 缺省 `open`、无 `derive` |
| Q3 | 状态机 | `open → answered` 单向；不做超时、升级链、撤回、重开 |
| Q4 | 回答者 | 用事件 `actor` 与 `at`；字段不存回答者与回答时间 |
| Q5 | 回答契约 | 新增 `matterItems/answer`（规则校验 + 委托 `setFields`）；不新增错误码 |
| Q6 | 队列 | 复用 `list` 查询投影；不新增队列 RPC 或存储 |
| Q7 | Timeline | Item 事件流（新增 `matterItems/events` 读取）+ DSH `session` Remote 读取会话事件；不自建 timeline 存储 |
| Q8 | Evidence | 复用 DSH `deliverables/presented`、`workspace/changes`、`attachments`；Matter 不建 evidence 表；`decision.sessionId` 做关联 |
| Q9 | 不复用的 DSH 机制 | `todo`、`goal`、`plan-mode`、`jobs`、`approval`（理由见 §4） |
| Q10 | 自定义事件 | Matter 不往 DSH session 追加事件；Matter 事件只在 Item 事件流 |

## Dev Note

本节非权威。本规格在 M2a 规格与 DSH 0.4 源码调研（`~/projects/dsh-src` 的 `session`、`session-query`、`deliverables`、`interaction`、`attachment`、`api/session-controller` 包）之后写成；M2b 范围限定为决策基础与 Timeline / Evidence 的复用接法，DSH 会话关联与证据快照留作 M4/M6 的开放问题。
