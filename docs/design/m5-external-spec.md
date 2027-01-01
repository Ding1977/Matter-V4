# M5 · 外部执行体接口层 · 技术规格

- 状态：设计稿（M5 规格；WP1–WP4 已实现外部执行体领域、controller 与回调路由、隔离宿主验证、最小只读 UI 投影）
- 日期：2027-01-01
- 基线：matter-v4 `main`（2027-01-01，M4 合并后）；DSH 宿主 `0.4.0-rc.1`（`/tmp/dsh-bots-rc1-cli/node_modules/@deepseek-ai`，cordis 4.3.0）
- 依据：[产品规划](product-plan.md) §3、§4、§6（M5 行）、§7、§8、§9；[Matter V4 定位](agent-first.md) §1、§2、§6、§12；[Item 内核规格](item-kernel-spec.md) §3、§5、§6、§12；[M2a 远程契约层](remote-contract.md)；[M2b 决策与时间线](m2b-decision-spec.md)；[M3b 呈现层](m3b-presentation-spec.md)；[M4 bots](m4-bots-spec.md)；[阶段真机验证](../cookbook/stage-verification.md) M5 小节；DSH 0.4.0-rc.1 包只读核查（`dsh-host-webserver`、`dsh-client-connection`、`dsh-api-gateway`、`dsh-api-remote-access`、`dsh-typert-protocol`、`dsh-attachment`、`dsh-experimental-liveshare`）
- 标注约定：「已定」= 本规格拍板的决定；全部决策见 §14。

## 1. 状态、依据与基线

| 项 | 值 |
|---|---|
| 状态 | 设计稿（M5 规格；接口层与最小只读 UI 投影已实现；不新增前端页面、不改现有布局与组件树） |
| 日期 | 2027-01-01 |
| 代码基线 | `main`（2027-01-01，M4 合并后）；`@matter/item` 有 12 个内置 capability（含 `assignment`）；`@matter/bot` 有 Bot / Run / 证据引用与升级纯函数；`matterBots` 8 个 Remote 方法；`@matter/ui-matter` 有七视图、文档详情四页签与 Timeline 三源合并（item / run / session） |
| DSH 调研基线 | `dsh 0.4.0-rc.1`；WebServer 路由注册、Connection 认证桥、Gateway 非 owner 判权、PrincipalMap 合并与 LiveShare 的 `share-viewer` 先例均已实际核对源码与类型（§6、§8） |
| 调研结论 | DSH 有可挂自定义 HTTP 路由的扩展点（`ctx.webServer.register`），也有完整但更重的非 owner Peer 链路（`PrincipalMap` 合并 + `createPeer` + `ConnectionAuthentication` + `remoteAccess.registerPolicy`）；外部回执选自定义 exact 路由 + 每任务一次性 token，不走 Gateway 的非 owner 机制（§6） |
| 依据 | [产品规划](product-plan.md) §6（M5 行）；[Matter V4 定位](agent-first.md) §6；[阶段真机验证](../cookbook/stage-verification.md) M5 小节；[M4 bots](m4-bots-spec.md) 的模型与验证基线 |

## 2. 结论摘要

M5 交付**外部执行体接口层**：一个 Item 能派给外部执行体（人 / 机器人 / 第三方系统）并收回状态与证据。新增两个并列于 Bot 的领域概念：`ExternalExecutor`（执行体身份，`EXT-<n>`，类型 `human` / `robot` / `system`）与 `ExternalTask`（一次派单，`TASK-<n>`，状态 `dispatched → accepted → in_progress → completed | rejected | failed | overdue`）。领域落在新包 `@matter/external`，内存端口与内存 provider 与 M4 同构；`@matter/item` 零改动——**不新增第十三个 capability、不改 `assignment` 字段或描述**，外部派单与 Item 的关联是 `ExternalTask.itemId`，不碰 M4 已发布模型与 12 个内置 capability 的断言。

owner 侧新增 Typert Remote 命名空间 `matterExternal`（7 个方法：创建/读取/列出执行体、派单、读取/列出任务、读取外部事件流），失败沿用 `external/*` 错误码与 `RemoteError` 映射。**外部回执入口是自定义 HTTP 路由** `POST /api/matterExternal/callback`（DSH `webServer.register` 的 exact 路由，`auth: 'anonymous'`，handler 自验每任务一次性 `receiptToken`）。回执通道不经过 Gateway、不创建非 owner Peer、不经过 `resolveCaller`：token 只对应一条任务，事件 `actor` 固定为 `external:<executorId>`；外部系统不能伪造 `user:owner`、`bot:*`，也不能调用 owner 的任何 RPC。回执按任务内 `seq` 幂等：重复与乱序回执按已接收最大序号 no-op，非法状态回退拒绝。

失败、拒绝与逾期统一升级为 `decision` Item（`options ['retry','cancel']`、`recommended 'retry'`、`actor system`），进入 Needs-you 队列；逾期由宿主定时扫描与回执前检查两条路径触发；回答不自动重派。证据回传只记引用：复用 M4 的 `EvidenceRef`（外部 URL、文本或路径字符串），不下载、不存文件、不上传 DSH 附件。Timeline 采用最小改动：外部事件流 `matterExternal/events` 作为第四源合入 `toItemTimelineViewModel` 与现有「活动」页签，现有「执行」区只读显示外部执行体与任务状态并禁用 Bot 派活；不新增页面、路由、侧栏或布局。

真机验证用隔离宿主挂载 `@matter/external-controller/host`，起一个**独立 Node 进程模拟外部系统**，经真实 HTTP 向回调路由发状态与证据，覆盖成功、拒绝/失败升级、逾期升级、幂等/乱序、伪造 token 五类场景；证据归档 `default-workspace/verification/M5/`。

## 3. 范围与边界

| 维度 | 本规格覆盖 | 不在本规格 | 权威出处 |
|---|---|---|---|
| 外部执行体实体 | `ExternalExecutor`（`EXT-<n>`）：name、type（human / robot / system）、description?、endpoint?、owner、时间戳；创建/读取/列出；内存 store | 执行体编辑/删除/归档、多用户 owner、执行体配额与目录市场 | [产品规划](product-plan.md) §3、§4、§8 |
| 派单 | `ExternalTask`（`TASK-<n>`）：为 Item 派给指定外部执行体、单向截止时间、状态机、同 Item 单活跃外部任务、每次派单生成一次性回执 token | 出站投递（主动 POST 执行体 endpoint）、自动重试队列、跨进程租约、取消/撤回、批量派单 | [阶段真机验证](../cookbook/stage-verification.md) M5 小节 |
| 回执入口 | 自定义 HTTP 路由 `POST /api/matterExternal/callback`；状态回执、摘要、证据引用；幂等与乱序；超时检查 | 外部系统直连 Typert RPC、非 owner Peer、权限 policy、第三方 OAuth、HMAC 密钥轮换 | [M4 bots](m4-bots-spec.md) §6；本规格 §6、§8 |
| 证据回传 | 复用 `EvidenceRef`（`deliverable` / `session` / `text`）的外部引用（URL、文本、路径）；进任务、事件与 Timeline 合并投影 | 文件上传、对象存储、下载代理、附件快照、不可变审计、DSH `ctx.attachments` 接入 | [M2b 决策与时间线](m2b-decision-spec.md) §4；[M4 bots](m4-bots-spec.md) §7 |
| 超时/升级 | `deadlineAt`、宿主定时扫描、回执到达时的逾期判定；`rejected` / `failed` / `overdue` 创建 `decision` Item 并进入 Needs-you 队列 | 自动重派、通知/提醒、SLA 分级、多升级链、回答后的自动续派 | [M2b 决策与时间线](m2b-decision-spec.md) §2；[M4 bots](m4-bots-spec.md) §5.4 |
| 契约 | `matterExternal` 7 个 Remote 方法、`external/*` 错误码、DTO JSON-safe、Typert 生成五份 exports、回调路由 HTTP 错误形状 | 新增 SSE、Typert stream、修改 `matterItems` / `matterBots` 方法或错误码 | [M2a 远程契约层](remote-contract.md) §4、§6；[M4 bots](m4-bots-spec.md) §8 |
| 前端 | 现有「活动」页签与 Timeline 投影显示外部派单/回执；现有「执行」区只读显示外部执行体与任务状态并禁用 Bot 派活；最小投影与数据拉取改动 | 新页面、新布局、组件树新增、外部派单按钮/表单、外部执行体管理界面、浏览器录屏 GIF | [M3b 呈现层](m3b-presentation-spec.md) §3；本规格 §9 |
| 验证 | 领域单测 + controller 单测 + 隔离宿主 Node 真机（独立模拟外部系统经真实 HTTP 通道）+ 最小 UI 单测 | 真实外网、真实第三方集成（GitHub / Linear / 日历 / 邮件）、真实机器人硬件、浏览器真机录屏 | [阶段真机验证](../cookbook/stage-verification.md) M5 小节 |

**边界规则**：Matter 不直接干活，也不自建 agent runtime；外部执行体由外部系统自己执行，Matter 只负责派单记录、回执认证、状态机、证据引用与升级。**只做接口层**：不新增前端页面、不改现有布局与组件树；不做第三方集成市场（归 M6 插件）；不做机器人硬件协议；不做文件存储平台；不改 `@matter/item` 的 12 个内置 capability、不改 `@matter/bot` 的 Bot / Run 模型、不改 `matterBots` / `matterItems` 的方法与错误码。**一个事实一个家**：外部执行体与任务在 `@matter/external`，回执鉴权在回调路由，Item 生命周期仍由 `ItemService` 写，升级决策仍用 `decision` capability。

## 4. 外部执行体模型

### 4.1 实体与存储取舍

- **已定**：`ExternalExecutor` 与 `ExternalTask` 是独立领域实体，落在新包 `@matter/external`（`packages/external/external`），不是 Item、不是 capability，也不并入 Bot。理由：Bot 是带 home、preset、模型路由的 DSH agent 身份；外部执行体没有 home、不跑 DSH agent、actor 是 `external:<id>` 而非 `bot:<id>`；把外部执行体塞进 Bot 会污染 Bots 面板、`bot/*` 事件、`Run.botId` 与 `resolveCaller` 的安全边界。
- **已定**：不在 `@matter/item` 上表达外部派单。**不新增第十三个内置 capability、不改 `assignment` 的字段或描述**；`assignment` 继续只表达「当前归哪个 Bot 负责」（M4 模型与 12 个内置 capability 的测试断言原样保留）。Item 与外部执行体的关联是 `ExternalTask.itemId` + `executorId`；「有没有外部派单 / 当前外部任务」用 `matterExternal/listTasks({ itemId })` 查询与客户端投影，不在 Item 上冗余第二份归属。M5 不建立 Bot 与外部执行体的跨类型并发互斥（`matterBots` 不改；同类型活跃记录仍唯一），记为已知限制。
- **已定**：持久化走两个新端口 `ExternalStore`（执行体）与 `ExternalTaskStore`（任务 + 共享外部事件流）；M5 提供内存 provider（`MemoryExternalStore`、`MemoryExternalTaskStore`）；SQLite 与跨进程恢复留后续，与 M4 口径一致。
- **已定**：`@matter/external` 依赖 `@matter/item` 与 `@matter/bot`（复用 `EvidenceRef` / `EVIDENCE_KINDS` / 证据条数与字段上限，不复制第二套证据引用模型）；内核与 Bot 包不反向依赖外部包。

### 4.2 `ExternalExecutor` 记录

| 字段 | 类型 | 必填 | 语义 |
|---|---|---|---|
| `id` | `string` | 是 | 领域分配，`EXT-<n>`；与 Bot 的 `BOT-<n>` 值空间不重叠 |
| `name` | `string` | 是 | 展示名，1–64 字符，去首尾空白，拒绝控制字符 |
| `type` | `'human' \| 'robot' \| 'system'` | 是 | 人工 / 机器人设备 / 第三方系统；创建后不可改（M5 不做 `updateExecutor`） |
| `description` | `string` | 否 | 职责说明，≤ 500 字符 |
| `endpoint` | `string` | 否 | 外部系统回调地址的记录字段（≤ 500 字符，不保证可达）；M5 只存储，不主动调用 |
| `owner` | `string` | 是 | 固定 `user:owner`，由服务端写入，请求不可传 |
| `createdAt` / `updatedAt` | `number` | 是 | epoch ms |

- `createExecutor` 校验 name / type / 长度后分配 `EXT-<n>`、写 `owner = 'user:owner'`；不要求 name 或 endpoint 全局唯一；不存任何执行体级长期 secret。
- `listExecutors` 按 `createdAt`、`id` 升序；`getExecutor` 不存在或格式非法返回 `null`。
- 外部执行体的类型是展示与路由元数据，不改变回执鉴权或状态机；三种类型共用同一接口（接口不同、模型统一）。

### 4.3 与 Bot / `assignment` 的关系

| 关系 | 规则 |
|---|---|
| Bot | 并列实体，不互转；Bot 在 `@matter/bot`，外部执行体在 `@matter/external` |
| `assignment` | 保持 M4 语义：只由 `matterBots/assign` 写 Bot id，只被 `matterBots/dispatch` 读取；外部派单不挂、不改、不摘 `assignment` |
| `Run` | 与 `ExternalTask` 并列、不互转；`Run` 是 DSH agent 的一次尝试（session / attempts / maxAttempts / retry），`ExternalTask` 是异步外部派单（回执 seq / deadline / token） |
| Item 状态 | 外部派单仍遵守内核生命周期，由 `@matter/external` 调 `ItemService.update` 推进（§5.3） |
| 同 Item 互斥 | 同 Item 同时只允许一个活跃外部任务（`dispatched` / `accepted` / `in_progress`）；与存储内已有 Bot 归属或活跃 Run 不做跨类型互斥（已知限制） |

## 5. 派单与回执状态机

### 5.1 `ExternalTask` 记录

| 字段 | 类型 | 语义 |
|---|---|---|
| `id` | `string` | `TASK-<n>`，由 `@matter/external` 分配 |
| `itemId` | `string` | 被派单的 Item |
| `executorId` | `string` | 外部执行体 id，派单时校验存在后固定 |
| `status` | `ExternalTaskStatus` | `dispatched \| accepted \| in_progress \| completed \| rejected \| failed \| overdue` |
| `instructions` | `string` | 可选派单说明，≤ 2000 字符 |
| `deadlineAt` | `number` | 截止时间 epoch ms；缺省 `now + defaultDeadlineMs`（默认 86400000），必须为有限整数且大于当前时间 |
| `lastReceiptSeq` | `number` | 已应用的最大回执序号，初始 0；回执幂等与乱序判定的依据 |
| `summary` | `string` | 最近一次回执的摘要（无回执摘要时缺省），≤ 4096 UTF-8 字节（超长截断） |
| `evidence` | `EvidenceRef[]` | 完成时回传的证据引用，最多 20 条，单条 `label` / `value` ≤ 1000 字符 |
| `escalationItemId` | `string` | 升级创建的 decision Item id；升级只发生一次 |
| `createdAt` / `updatedAt` | `number` | epoch ms |

- `receiptToken` **不属于任务记录**：派单时生成 32 字节随机数（base64url 编码），store 只保存其 SHA-256 摘要与 `taskId` 的映射；明文只在 `dispatch` 响应返回一次，之后任何读取接口、事件、日志都不再出现（§6.3）。
- 任务创建与事件同一次原子写入；记录与事件由 `ExternalTaskStore` 持有，事件流 `seq` 单调只追加（与 M4 `RunStore` 同构）；回执更新与事件写入同样先校验后原子落库。

### 5.2 状态与转换

```text
dispatched ──► accepted ──► in_progress ──► completed   (terminal)
     │              │              │
     ├──────────────┴──────────────┼──► rejected   (terminal) ──escalate──► decision
     ├─────────────────────────────┼──► failed     (terminal) ──escalate──► decision
     └─────────────────────────────┴──► overdue    (terminal) ──escalate──► decision

允许跳级：dispatched 可直接进入 accepted / in_progress / completed / rejected / failed；
accepted 可直接进入 in_progress / completed / rejected / failed；
in_progress 可同态进度更新，或进入 completed / rejected / failed。
```

- 活跃状态：`dispatched`、`accepted`、`in_progress`；终态：`completed`、`rejected`、`failed`、`overdue`。
- 外部回执允许的目标状态：`accepted`、`in_progress`、`completed`、`rejected`、`failed`；`overdue` 只由宿主判定（定时扫描或回执前检查），不接受外部直接回执。
- 允许跳级（如 `dispatched → completed`、`accepted → completed`）；`in_progress → in_progress` 允许作为进度更新（带递增 `seq` 的摘要更新，写 `external/progress` 事件）。状态回退（如 `in_progress → accepted`、`completed → in_progress`）非法：终态的新 `seq` 回执一律 `external/task-closed`（重复旧 `seq` 按 §5.4 幂等 no-op），活跃态回退 `external/transition-invalid`。
- **逾期判定**：`deadlineAt <= now` 且任务仍活跃即为逾期。两条路径触发：宿主 sweeper 按 `overdueSweepMs`（默认 1000ms，unref 定时器）周期扫描；回执到达时若任务活跃且已过截止时间，先转 `overdue` 并升级，再以 `external/task-closed`（details `status: 'overdue'`）拒绝该回执。逾期判定使用可注入的 `now`，单测不依赖真实时钟。
- **升级规则**：`rejected`、`failed`、`overdue` 终态各触发一次升级——创建 `decision` Item（`buildExternalEscalationDecision` 纯函数：`title = '升级：<item.title>'` 截断 500，`prompt` 标明 Item、结果（拒绝 / 失败 / 逾期）、`taskId`、`executorId` 与摘要，`options ['retry','cancel']`、`recommended 'retry'`、`kind 'decision'`、无 `sessionId`、无 `parentId`、`actor 'system'`）。成功记 `task.escalationItemId` 并追加 `external/escalated`（`actor 'system'`，payload 含 `decisionItemId` 与 `reason`）；创建失败则任务停在终态，触发升级的那条终态事件 payload 带 `escalationError`。已有 `escalationItemId` 不重复创建。
- **人回答**：走既有 `matterItems/answer`（`user:owner`）；`retry` 不自动重派，由 owner 再 `matterExternal/dispatch` 新任务（新 `TASK-<n>` 与新 token）。升级决策自动进入 Needs-you 队列（`decision.state eq open`）。

### 5.3 派单与 Item 推进

- `dispatch(itemId, { executorId, instructions?, deadlineAt? })` 校验 Item 存在（`item/not-found`）、外部执行体存在（`external/executor-not-found`）、同 Item 无活跃外部任务（`external/task-active`，details `{ itemId, taskId }`）、`instructions` / `deadlineAt` 合法（`external/invalid`）；写入 `TASK-<n>`（`dispatched`）、生成一次性 token、追加 `external/dispatched`（`actor 'user:owner'`，payload 含 `executorId`、`deadlineAt`、`instructions?`，不含 token）。
- **Item 状态推进**（沿用 M4 的合法转换，不强行重开）：派单成功时若 Item `status === 'todo' || status === 'backlog'` 则 `update({ status: 'in_progress', actor: 'user:owner' })`；完成回执应用时若 Item `status === 'in_progress'` 则 `update({ status: 'done', actor: 'external:<executorId>' })`；`rejected` / `failed` / `overdue` 不改 Item 状态（保持 `in_progress`，留给升级决策）。已 `in_review` / `done` / `canceled` / `duplicate` 的 Item 允许派单，但只建任务不改状态；升级 decision Item 不显式传 `status`，随默认落为 `todo`。
- 派单不修改 `assignment`、不创建 Run、不调用 DSH agent；`matterBots` 与 `Run` 完全不变。

### 5.4 回执、幂等与乱序

回执请求体（严格字段，未知字段一律拒绝 `external/invalid`）：`{ taskId, seq, status, summary?, evidence? }`。

- `seq` 为任务内回执序号，正整数，从 1 开始；允许跳号（外部可合并状态）；`status` 取 `accepted | in_progress | completed | rejected | failed`。
- **幂等与乱序（已定）**：先比较 `seq`。`seq <= task.lastReceiptSeq` 视为重复或迟到回执——返回 200 与当前任务，不改变状态、`lastReceiptSeq` 与事件流（先到先得，不比较内容差异）。这样外部重试安全，乱序旧事件不会回退状态。
- `seq > task.lastReceiptSeq`：再判终态（`external/task-closed`，409）与截止时间（活跃态且 `deadlineAt <= now` 时先转 overdue + 升级，再回 `external/task-closed`，409）；再判目标状态转换合法性（非法回 `external/transition-invalid`，409，且不更新 `lastReceiptSeq`）；合法则更新任务（`status`、`lastReceiptSeq = seq`、`summary`、终态 `completed` 时 `evidence`、`updatedAt`），对 `rejected` / `failed` 先尝试创建升级 decision Item（失败记入事件 payload 的 `escalationError`），再把任务更新、回执事件与升级成功时的 `external/escalated` 同一次原子写入；`completed` 的 Item 状态推进随后执行。
- `summary` 超 4096 UTF-8 字节截断；`evidence` 仅在 `completed` 回执允许，且最多 20 条、单条字段 ≤ 1000 字符、`kind` 合法；其他状态携带 `evidence` 或超限/非法一律拒绝 `external/invalid`。`completed` 时写入 `task.evidence` 与 `external/completed` 事件 payload。
- 回执事件 `actor` 固定 `external:<executorId>`（来自 token 对应任务，不来自请求体）；`at` 取服务端时钟；payload 字段按 §7 表（`receiptSeq`、`summary?`、`evidence?`，`completed` 带 `evidence`），`status` 只体现在事件 `kind`。
- 单宿主进程内同步串行处理（store 写方法同步且先校验后写），无锁、无并发竞争；多进程/多实例一致性留后续。

## 6. 外部身份与鉴权

### 6.1 外部入口调研结论（DSH 0.4.0-rc.1 实查）

| 候选 | 实际 API 与可行性 | 鉴权与 `resolveCaller` | 代价 | 结论 |
|---|---|---|---|---|
| (a) 自定义 HTTP 路由做 webhook | `dsh-host-webserver/src/index.ts`：`WebServer.register(route: WebRoute \| WebResourceRoute): () => void`，`WebRoute.kind = 'exact' \| 'prefix'`，`handler(req, res, peer?)`，`auth?: WebAuthenticationRule`（`'anonymous' \| 'required' \| 'deny'` 或同步选择器）；匹配顺序 exact → 最长 prefix → fallback。`webserver/authorize` 是 bail 事件；Connection 的监听先做 Host/Origin 来源检查，`anonymous` 直接放行。M2a SSE 路由已有同款先例 | handler 自己验证 `Authorization: Bearer <receiptToken>`；不经 `resolveCaller`、不创建 Peer；actor 由 token 对应任务推导 | 手写 JSON body 解析、字段校验与错误状态映射 | **采用**（M5 回执通道） |
| (b) 新 Typert Remote 命名空间供外部直连 | 可行：`PrincipalMap` 可声明合并扩展（`dsh-typert-protocol/src/types.ts`；`dsh-experimental-liveshare/src/host/viewer-principal.ts` 的 `share-viewer` 先例）；`ctx.connection.createPeer({ principal, interactions? })`；`ctx.connection.authentication.register(provider)`（`dsh-client-connection/src/authentication.ts`，`AuthenticationProvider.authenticate(request): PeerScope \| undefined`）；Gateway 对非 owner 调 `ctx.remoteAccess.decide(...)`（`dsh-api-gateway/src/index.ts`），需 `ctx.remoteAccess.registerPolicy(kind, policy)` 注册白名单 | 自定义认证 provider 验 token 换 external Peer；必须实现 PrincipalMap 条目、认证 provider、Peer 生命周期、policy；`resolveCaller` 需新增 external 分支 | 高；属于 M6 权限插件范围 | 不作为 M5 回执通道；留作 M6 演进路径 |
| (c) 复用 `matterBots` 加方法 | 不推荐：`matterBots` 是 owner-only Typert Remote；外部系统没有 owner Cookie；要让它可达仍需 (b) 的非 owner Peer 与 policy | 要么授予 owner 凭证（不可行且破坏安全底线），要么仍走非 owner 机制 | 污染 Bot 领域与 `resolveCaller` | 否 |

补充实查：`ctx.connection.fetch.register(route)` 的 exact Fetch 路由只允许 owner Peer（`dsh-client-connection/src/rpc.ts` 的 `ConnectionFetchRoute` 注释与共享 handler 对非 owner 返回 403），不能用于外部；`ctx.connection.fetch` / `connection.handle` 与 Gateway 的 `/api` 共享通道都要求 `auth: 'required'` 的存活 Peer；`webserver/request` waterfall 可拦截请求（Token 插件用于根路径登录），但注册具名 exact 路由是更正式的扩展点。DSH 0.4.0-rc.1 没有现成的 webhook / 外部回执插件。

**推荐**：M5 采用 (a)。理由：范围只做接口层；外部系统的自然集成方式是 `POST` 回调加 Bearer token，不需要 Typert envelope、Cookie 登录或 non-owner Peer 生命周期；不触碰 M4 已定的「bot/非 owner 直连留给 M6」边界；自定义路由的输入面很小（一个回执 JSON），校验与错误映射可集中测试。M6 做权限插件时，可把回执 token 接到 `AuthenticationProvider` 与 `PrincipalMap` 的 `external` principal 上，复用本规格的 token 目录与 `external:<id>` actor 语义。

### 6.2 身份与 `actor` 表示

| 主体 | 进入方式 | `actor` | 能做什么 |
|---|---|---|---|
| owner | DSH Web Cookie / API Cookie（既有 `/connect`） | `user:owner` | `matterExternal` 7 个方法（创建执行体、派单、读取任务与事件）、`matterItems/answer` 等既有 owner 动作 |
| 外部执行体 | 回执路由 + 该任务的一次性 `receiptToken` | `external:<executorId>` | 只能对 token 绑定的那一条任务提交回执；不能读 Item、不能调任何 Remote 方法 |
| 系统 | 宿主内部 sweeper / 升级规则 | `system` | 逾期标记与升级 decision 创建 |

- `matterExternal` 的写方法（`createExecutor`、`dispatch`）沿用 `resolveCaller`（仅 owner 可达），请求 DTO 不含 `actor` / `owner`（`executorId` 是 `dispatch` 的合法输入）；未声明字段被 Gateway codec 剥离。`resolveCaller` 不扩展：`external` 根本不经过它。
- 回执通道的 `actor` 由服务端按 `token → task.executorId` 推导，请求体禁止出现 `actor`、`executorId`、`itemId` 等字段；出现即 400 `external/invalid`。外部回执不能产生 `user:owner` 或 `bot:*` 事件。
- `item/updated` 的 `actor`：派单时状态推进为 `user:owner`；完成回执推进 `done` 为 `external:<executorId>`；升级 decision 的 `item/created` 为 `system`。

### 6.3 回执 token

- 每条 `ExternalTask` 在 `dispatch` 时生成独立的 32 字节随机 `receiptToken`（base64url，43 字符）；不按执行体复用、不落明文。
- 服务端只存 `sha256(token)`（hex）与 `taskId` 的索引；校验按请求 token 的 SHA-256 查索引，取到任务后比对；不存明文、不在事件/DTO/日志出现。
- `dispatch` 响应 `{ task, receiptToken }` 是明文 token 的唯一出口（仅 owner 经认证的 RPC 可见）；后续 `getTask` / `listTasks` / `events` 不含 token。M5 不做 token 轮换与撤销；任务进入终态后，更高 `seq` 的回执被 409 `external/task-closed` 拒绝且无写入，重复旧 `seq` 按 §5.4 返回 200 no-op。
- 不采用执行体级长期 secret（一旦泄露影响该执行体全部任务）；不采用 HMAC 请求签名（外部实现与密钥分发成本更高，M6 需要时在 Bearer token 之上加签名或轮换）。

### 6.4 回调路由鉴权流程

1. 路由只接受 `POST /api/matterExternal/callback`；其他方法 405 + `allow: POST`。
2. 读取 `Authorization` 头，要求 `Bearer <token>`；缺失 → 401 `external/unauthorized` `{ reason: 'missing-token' }`；格式错误、未知或未匹配 → 401 `{ reason: 'invalid-token' }`（不区分「任务不存在」与「token 不匹配」，避免探测）。
3. 读取 JSON body（上限 65536 字节；超限 413）；解析失败、未知字段、非法类型/枚举/越界 → 400 `external/invalid`（不含 token 内容）。
4. 校验 `body.taskId` 等于 token 绑定的 `taskId`；不等 → 403 `external/token-mismatch` `{ taskId }`。
5. 调用领域回执服务（幂等/乱序/状态机/逾期/升级）；成功或幂等 no-op 返回 200 `{ task }`；错误按 §8.3 的状态码返回 `{ code, message, details }`。
- 路由 `auth: 'anonymous'` 仍经过 Connection 的 Host/Origin 来源检查：回环本地模拟（`127.0.0.1:<port>`、无 Origin）可直接通过；跨机/反向代理场景属于 M6 部署配置（`trustedHosts`），M5 真机为本地。
- 该路由不注册 DSH 认证 provider，不创建 Peer；因此拿 `receiptToken` 去请求 `/api/matterItems/*` 或 `/api/matterBots/*` 会被 `auth: 'required'` 的 DSH 认证拒绝（401/403），安全边界可测。

## 7. 回写 Timeline 与 Evidence

沿用 M2b / M4 的原则：Matter 不建 Timeline / Evidence 表，各来源各归其主，客户端合并。

| 层 | 存储 / 事件 | 写入方 | 读取路径 |
|---|---|---|---|
| Item 事件流 | 内核 `item_events`：`item/created`、`item/updated`（状态推进 `todo | backlog → in_progress → done`、升级 decision 创建）；payload 带 `actor`、`at` | `@matter/external` 经 `ItemService`（派单 `user:owner`、完成 `external:<id>`、升级 `system`） | 既有 `matterItems/events` 与 SSE |
| 外部事件流（外部任务的新账） | `ExternalTaskStore` 共享 `external_events`：`external/dispatched`、`external/accepted`、`external/progress`、`external/completed`、`external/rejected`、`external/failed`、`external/overdue`、`external/escalated`；每条 `{ seq, kind, taskId, itemId, executorId, payload }`，payload 带 `actor`、`at` | `@matter/external`（单写者：owner 派单、回调路由、sweeper） | 新增 `matterExternal/events({ itemId?, taskId?, executorId?, since?, limit? })`；独立 `seq` 空间，按 `since` 重放不重不漏；不并入全局 SSE |
| DSH 会话事件 | 外部执行体不产生 DSH 会话；不写 DSH 日志 | — | 不适用；外部证据以 `EvidenceRef` 引用存在任务与事件中 |

**外部事件负载（已定）**：

| kind | payload 字段 | 触发与 actor |
|---|---|---|
| `external/dispatched` | `{ actor, at, executorId, deadlineAt, instructions? }` | `dispatch`；`user:owner` |
| `external/accepted` | `{ actor, at, receiptSeq }` | 回执 `accepted`；`external:<id>` |
| `external/progress` | `{ actor, at, receiptSeq, summary? }` | 回执 `in_progress`；`external:<id>` |
| `external/completed` | `{ actor, at, receiptSeq, summary?, evidence }` | 回执 `completed`；`external:<id>` |
| `external/rejected` | `{ actor, at, receiptSeq, summary?, escalationError? }` | 回执 `rejected`；`external:<id>` |
| `external/failed` | `{ actor, at, receiptSeq, summary?, escalationError? }` | 回执 `failed`；`external:<id>` |
| `external/overdue` | `{ actor, at, deadlineAt, escalationError? }` | sweeper 或回执前检查；`system` |
| `external/escalated` | `{ actor, at, decisionItemId, reason: 'rejected' \| 'failed' \| 'overdue' }` | 升级 decision 创建成功；`system` |

**证据回传（最小可行做法）**：

- 复用 M4 的 `EvidenceRef = { kind: 'deliverable' | 'session' | 'text', label, value }`，不扩展枚举、不新增实体、不建 evidence 表。外部系统交来的合同、照片、报告以**引用**回传：`deliverable` 存外部 URL 或路径字符串（如 `https://external.example/contract-42.pdf`），`text` 存摘要或验收结论，`session` 留给未来带 DSH 会话的集成。
- Matter 不下载、不校验 URL 可达性、不复制文件、不做上传存储平台。外部回执的证据条数与字段长度沿用 M4 限制（≤ 20 条、单条字段 ≤ 1000 字符），超限拒绝 `external/invalid`。
- DSH 已有 `ctx.attachments`（`@deepseek-ai/dsh-attachment` 的 `AttachmentStore`：`saveFile` / `saveFileStream` / `readFileStream` / `saveImages` / `admitPromptContent`，附件 `attachmentId` 为内容摘要）与 `dsh-client-file-upload`，但它们服务 DSH 会话附件与浏览器上传，不是外部 HTTP 上传面；M5 不接入，二进制原件上传/落地留给 M6 集成插件。
- 完成回执的 `evidence` 写入 `task.evidence` 与 `external/completed` 事件 payload；Timeline 行复用既有证据折叠显示；Evidence 页签若后续需要汇总外部证据，可在客户端投影合并（M5 不强制改 Evidence 页签）。

## 8. RPC / 契约变更

新增包 `@matter/external-controller`（`packages/api/external-controller`），namespace `matterExternal`，端点路径 `/api/matterExternal/<method>`，Typert 生成五份 exports（`.`、`./types`、`./host`、`./typert`、`./remote`）；挂载沿用 M2a / M4 的 overlay `insert` + `typert-loader.config.packages` 显式列出（加 `@matter/external-controller`）。`tsconfig.host.json` 增加 external-controller 的 `references` 与 `@matter/external-controller`、`@matter/external` 的 `paths`，protocol shim 复用既有文件。`assemble.mjs` 增加 `withExternal` 选项（新增 `EXTERNAL_CONTROLLER_PACKAGE` 与 profile symlink）。

### 8.1 `matterExternal` Remote 方法（owner-only）

| Remote 方法 | 输入 | 输出 | 失败错误码 |
|---|---|---|---|
| `createExecutor(request)` | `CreateExecutorRequest: { name, type, description?, endpoint? }` | `ExternalExecutor` | `external/invalid` |
| `getExecutor(executorId)` | `executorId: string` | `ExternalExecutor \| null` | — |
| `listExecutors()` | — | `ExternalExecutor[]`（`createdAt`、`id` 升序） | — |
| `dispatch(itemId, request)` | `itemId: string`、`DispatchExternalRequest: { executorId, instructions?, deadlineAt? }` | `DispatchExternalResult: { task: ExternalTask, receiptToken: string }` | `item/not-found`、`external/executor-not-found`、`external/task-active`、`external/invalid` |
| `getTask(taskId)` | `taskId: string` | `ExternalTask \| null` | — |
| `listTasks(request?)` | `ExternalTaskQuery: { itemId?, executorId?, status?, limit?, cursor? }` | `ExternalTaskPage: { tasks, next? }`（`createdAt`、`id` 降序） | `external/invalid` |
| `events(request)` | `ExternalEventQuery: { itemId?, taskId?, executorId?, since?, limit? }` | `ExternalEventPage: { events, next? }` | `external/invalid` |

- DTO 全部复用 `@matter/external` 领域类型（JSON-safe：string / number / boolean / null / 数组 / 普通对象），不使用 `unknown` 字段；`ExternalStoredEvent` 按 `kind` 做判别联合；请求包装放 `@matter/external-controller/types`，全部 `Omit<..., 'actor'>`，不含 `actor`、`owner`、token 输入。
- 不新增 SSE 路由、不新增 Typert stream、不修改 `matterItems` 或 `matterBots` 的方法与错误码、不扩内核 `ITEM_ERROR_CODES`。

### 8.2 错误码

controller 用 `declare module '@deepseek-ai/dsh-typert-protocol'` 扩展 `RemoteErrorDetailsMap`（`interface RemoteErrorDetailsMap extends ExternalErrorDetailMap {}` 或逐条展开，配键集一致性测试）。`external/*` 共 9 个（新增，不改内核错误码）：

| code | details | 说明 |
|---|---|---|
| `external/invalid` | `{ field?: string; reason?: string }` | 输入非法（长度、枚举、deadline、seq、evidence、未知字段、JSON 畸形等） |
| `external/executor-not-found` | `{ executorId: string }` | 派单引用的外部执行体不存在 |
| `external/task-not-found` | `{ taskId: string }` | 回执指向不存在的任务（仅回调路由内部使用） |
| `external/task-active` | `{ itemId: string; taskId: string }` | 同 Item 已有活跃外部任务 |
| `external/task-closed` | `{ taskId: string; status: ExternalTaskStatus }` | 任务已终态或已逾期，拒绝回执 |
| `external/transition-invalid` | `{ taskId: string; from: ExternalTaskStatus; to: ExternalTaskStatus }` | 活跃态状态回退 |
| `external/unauthorized` | `{ reason: 'missing-token' \| 'invalid-token' }` | 回执 token 缺失或无效 |
| `external/token-mismatch` | `{ taskId: string }` | token 有效但指向另一条任务 |
| `external/internal` | `{ reason?: string }` | 回调路由未预期异常（HTTP 500） |

总键集以代码常量为准并与 `RemoteErrorDetailsMap` 一致性测试一一对应；如实现需要新增错误码，须先更新本规格。`ExternalError` 形状与 `BotError` 同构（`{ code, message, details }`、`isExternalError`、`toJSON`），另带默认 HTTP 状态 getter `httpStatus`（与 `externalErrorHttpStatus(code)` 一致；回调路由对 `external/invalid` 的 body 超限改回 413）；`ItemError` 沿用既有映射。客户端按 `code` 路由、读 `details`，不解析 `message`。

### 8.3 回调路由（非 Typert Remote）

- 路径 `POST /api/matterExternal/callback`，注册方式：`webCtx.webServer.register({ kind: 'exact', path, auth: 'anonymous', handler })`（与 M2a SSE 同款结构化 slice）；exact 路由优先于 Connection 的 `/api` prefix，不会进入 Gateway。插件释放时 disposer 移除路由并停止 sweeper 定时器。
- 请求：`Authorization: Bearer <receiptToken>`、`Content-Type: application/json`、body `{ taskId, seq, status, summary?, evidence? }`，body 上限 65536 字节。
- 成功（200）：`{ task: ExternalTask }`（不含 token）；幂等/乱序 no-op 同为 200 当前任务。
- 失败：HTTP 状态 + 同形 JSON `{ code, message, details }`：401 `external/unauthorized`；403 `external/token-mismatch`；404 `external/task-not-found`（token 通用错误优先，不暴露任务存在性）；409 `external/task-closed` / `external/transition-invalid`；400 `external/invalid`；413 `external/invalid`（`field: 'body'`）；405 + `allow: POST`；500 `external/internal`。响应一律 `cache-control: no-store`。
- 不注册任何 DSH Route 以外的认证；不读取/不要求 Cookie；不走 `resolveCaller`、不创建 Peer、不改 `PrincipalMap`。

## 9. 与现有 UI 的衔接

现有 `TimelinePanel` 只合并 Item / Run / 会话三源，`ExecutionPanel` 只读 `assignment` 与 Run；外部事件不主动接入就不可见。M5 做**最小改动**，不新增页面、路由、侧栏、面板或组件树：

| 位置 | 最小改动 | 不改 |
|---|---|---|
| `contract/index.ts` | 重导出 `@matter/external` 的类型（`ExternalExecutor`、`ExternalTask`、`ExternalStoredEvent` 等）；`@matter/ui-matter` 增加 workspace 依赖 `@matter/external`（类型/纯 TS） | 既有 Bot / Run / Item 导出 |
| `domain/remote-client.ts` | 增加 `MatterExternalClient` 与 `createRemoteMatterExternalClient`（走 `POST /api/matterExternal/<method>`，错误同 `RemoteClientError`） | 既有 `MatterBotsClient` / Item 方法 |
| `domain/mock-client.ts` | 增加内存 mock 外部执行体/任务/事件（供组件单测） | 既有 mock 行为 |
| `domain/external-views.ts`（新增纯 TS） | `toExternalTaskViewModel` / `toExternalExecutionViewModel`：按 Item 取当前活跃或最新任务、执行体名、状态；`toExternalEvidenceViewModel`（可选） | 无 React / DOM |
| `domain/bot-views.ts` | `toItemTimelineViewModel` 增加可选第四源 `externalEvents`（默认空，旧调用兼容）；`ItemTimelineSource` 增加 `'external'`；同刻排序 `item → run → external → session`；`ItemTimelineEntry` 按需增加 `taskId?`、`executorId?`、`receiptSeq?` | 既有三源投影语义与断言 |
| `apply/views/TimelinePanel.tsx` | 新增可选 props `externalEvents`、`executors`，透传投影；`timelineSummary` 增加 `external/*` 分支（locale 键）；`external/completed` 复用既有证据折叠；`external:` actor 沿用普通 actor 文本样式 | 布局、行高、交互与既有事件文案 |
| `apply/views/ExecutionPanel.tsx` | 新增可选 props `executors`、`externalTasks`；当 Item 存在活跃外部任务时，复用现有「负责人 / 状态 / 最近」行的位置显示执行体名与任务状态，并禁用 Bot「派活」按钮（避免同时派给 Bot）；无外部任务时行为完全不变 | 不新增按钮/表单/区域；不提供外部派单 UI |
| `apply/views/DocumentDetailPage.tsx` | 打开详情时并行取 `listExecutors()`、`listTasks({ itemId })`、`matterExternal/events({ itemId })`；存在活跃外部任务时 1s 轮询 `listTasks` + `events({ itemId, since })` 到终态停止（与 Run 轮询同款；不新增 SSE） | 既有 Item / Run / 决策拉取与页签结构 |
| `apply/locale.ts` + `locale/en.json` / `zh.json` | 增加 `external.*`（状态、执行体类型、错误）与 `timeline.external_*` 摘要键；不翻译执行体名、任务摘要与证据内容 | 既有键 |

- 外部派单与执行体创建只经 `matterExternal` RPC（脚本 / 后续 UI）；M5 的 UI 是**只读呈现**，不在页面上新增创建或派单控件。
- `apply.spec.ts` 的注册数量不变（无新主面板、无新侧栏入口、`DocumentAsideTab` 仍四页签）；不改 CSS 布局，若必须新增状态样式只复用既有 CSS Module 与 token（`--dsw-alias-state-*`、`--dsw-alias-label-*`）。

## 10. 约束

- i18n：新增 TSX 文案全部经 `t()`，不硬编码可见文本、`aria-label`、`title`、`placeholder`；新键同步 `locale.ts`、`locale/en.json`、`locale/zh.json`；外部执行体名、任务摘要、证据 label 不翻译。
- CSS / 主题：沿用 M3a / M3b / M4 规则——CSS Modules、顶层选择器限定到 class / id / attribute、`:hover` 只在 `@media (hover: hover)`、`pointer: coarse` 控件 ≥36px、发丝线 0.5px、不硬编码 `data-theme`、只消费 `--dsw-alias-* / --dsw-radius-* / --dsw-font-* / --dsh-*`、不新增浏览器第三方包。
- 响应式与无障碍：390px 无重叠、无横向滚动；外部 Timeline 行沿用现有行换行与截断规则；禁用的派活按钮保留可访问名称与可见禁用态；复用的状态点不改交给颜色表达（保留状态文案）。
- 安全：`receiptToken` 只存 SHA-256、不落日志/事件/DTO/DOM；回执 body 限长 65536 字节并严格拒绝未知字段；错误响应不回显 token；外部回执不提供 Item 查看能力；不把外部 URL 自动抓取或渲染为 HTML；Timeline 摘要与证据文本用 React 转义，不用 `dangerouslySetInnerHTML`；外部回执与 owner RPC 的鉴权面互相隔离；审计所有写事件都带可信 actor（`user:owner` / `external:<executorId>` / `system`）。
- 服务端依赖规则：`@matter/external` 纯 TS，只依赖 `@matter/item`、`@matter/bot` 与 node 标准库（不依赖 DSH、Cordis、zod）；`@matter/external-controller` 用 `peerDependencies` 引用宿主 `cordis` 与 `@deepseek-ai/dsh-typert-protocol`，用 `ctx.get()` / 结构化 slice 取 `webServer`，不 import 宿主实现包；不新增内核错误码、不改 `ItemStore` 事件词表、不改 `matterBots`。
- 离线：隔离宿主与验证脚本无外网可完整运行；模拟外部系统只连本机回环。

## 11. 测试计划

| 类 | 用例 |
|---|---|
| 领域单测（`@matter/external`） | `ExternalExecutor` 校验（name 长度/控制字符、type 枚举、description/endpoint 上限、owner 服务端固定、`EXT-<n>` 分配、list 顺序）；`ExternalTask` 派单校验（Item / executor / 活跃任务 / instructions / deadlineAt 边界）；状态机全部合法转换与非法回退；`seq` 幂等重复 no-op、乱序旧序号 no-op、非法回退 `external/transition-invalid`、终态 `external/task-closed`；逾期判定边界（`deadlineAt <= now`）、sweeper 扫描；升级纯函数（title 截断、options / recommended、prompt 含 taskId/executorId、actor `system`、无 sessionId/parentId、只升级一次、创建失败记 `escalationError`）；证据限制（≤20 条、单条 ≤1000 字符、kind 校验）；token 生成长度/唯一、哈希存储不落明文、查表校验；事件与记录原子写入、`seq` 单调、分页与过滤（itemId / taskId / executorId / since / limit）不重不漏；memory provider 行为 |
| 内核与 M4 回归 | 不改 `@matter/item`：12 个内置 capability、`assignment` 字段与描述断言原样通过；不改 `@matter/bot` 与 `matterBots`：Bot / Run / 8 方法测试原样通过 |
| controller 单测（`@matter/external-controller`） | `matterExternal` 7 方法 RPC 往返与错误码：`createExecutor` 非法、`getExecutor` 不存在 null、`dispatch` 创建任务并返回一次 token（token 不在 getTask/listTasks/events 出现）、同 Item 活跃任务 `external/task-active`、Item 状态 `todo / backlog → in_progress`（actor owner）、`in_review` / `done` / `canceled` / `duplicate` 派单不改、失败不改、升级 decision 默认 `todo`、完成回执 `in_progress → done`（actor `external:<id>`）、`listTasks` 分页、`events` 按 itemId/taskId/executorId/since 过滤；`dispatch` 请求夹带 `actor` 被剥离；回调路由 handler：有效 token 走 accepted → in_progress → completed（summary/evidence 落 task 与事件）、缺 token 401、错 token 401、token/taskId 不匹配 403、未知字段含 `actor` 400、body 超限 413、非 POST 405、重复/乱序 200 no-op 不改事件数、终态 409 `task-closed`、活跃态回退 409 `transition-invalid`、逾期回执先转 overdue 升级再 409、升级创建失败 `escalationError`；sweeper（假时钟）逾期扫描与 dispose 清定时器；`external/*` 错误码键集与 `RemoteErrorDetailsMap` 一一对应；DTO JSON round-trip、无 `unknown`、无 `actor` 入参 |
| 契约与宿主装配 | `pnpm run generate:typert` 产出 external-controller 五份 exports 并通过 `verify-package-exports`；`--dump-config` 断言 `matter-external-controller` 行与 typert-loader 包列表；`new Context()` + `ExternalRemoteService` RPC 往返 |
| 前端单测（jsdom） | `external-views` 投影（执行体名、活跃/最新任务、状态）；`toItemTimelineViewModel` 四源合并与同刻 `item → run → external → session` 排序、旧三参调用兼容；`TimelinePanel` 显示 external 行、actor 文本、完成证据折叠；`ExecutionPanel` 有外部任务时显示执行体名与状态并禁用 Bot 派活、无外部任务时原行为不变；`DocumentDetailPage` 并行拉取与活跃外部任务 1s 轮询到终态停止（mock）；`remote-client` `matterExternal` 方法路径与错误透传；`mock-client` 种子；`apply.spec` 注册数不变 |
| 隔离宿主真机（L2） | `default-workspace/verification/M5/run-m5.mjs`：隔离 `HOME` / `DSH_HOME` / profile，`assembleHost({ withExternal: true })` 挂 `@matter/external-controller/host`，无外网、无模型凭据；**独立模拟外部系统进程**（`fake-external-system.mjs`）经真实 HTTP 调 `POST /api/matterExternal/callback`（无 DSH Cookie，仅 Bearer `receiptToken`）。场景 A 成功：owner 创建 `EXT-1`（system）→ 创建 Item（默认 `todo`）→ `dispatch`（短/正常 deadline）→ 拿到 `{ task, receiptToken }` → 模拟外部系统发 `accepted` → `in_progress` → `completed`（带 summary 与合同 URL / 报告文本两条 evidence）→ 断言任务 `completed`、`lastReceiptSeq = 3`、`evidence` 两条、Item 状态 `todo → in_progress → done`、事件 actor 分别为 `user:owner` / `external:EXT-1`、外部事件序列完整（dispatched → accepted → progress → completed）、Timeline 四源合并含 external 条目与证据。场景 B 拒绝/失败升级：派单后回执 `rejected`（另一条 `failed`）→ 任务终态、decision Item 创建（`actor system`、`options ['retry','cancel']`、`recommended 'retry'`、prompt 含 `TASK-<n>` 与 `EXT-1`、无 sessionId / parentId）、Needs-you 队列可见、`external/escalated` 事件存在；`matterItems/answer` 回答 `retry` 后队列清空、历史 1 条。场景 C 逾期升级：派单带短 `deadlineAt`（如 now + 150ms），等 sweeper 或回执前检查 → 任务 `overdue`、decision 创建（`actor system`、prompt 含逾期说明）、迟到完成回执 409 `external/task-closed`（若 sweeper 已转 overdue 则无新事件；若回执先到则先写 overdue / escalated 再拒绝，不写 completed 事件）。场景 D 幂等/乱序：重复同 `seq` 回执 200 且事件数不变；旧 `seq` 回执 200 no-op 状态不回退；更高 `seq` 的 `accepted`（状态回退）409 `external/transition-invalid`；已完成后的更高 `seq` 回执 409 `task-closed`。场景 E 伪造与隔离：缺 token 401、错 token 401、拿任务 A token 改任务 B 403、请求夹带 `actor`/未知字段 400、body 超限 413、非 POST 405；用 `receiptToken` 调 `/api/matterItems/list` 与 `/api/matterBots/listBots` 被 DSH 认证拒绝（401/403）；审计全部 Item / 外部事件 actor 只出现 `user:owner` / `external:EXT-1` / `system`，无 `bot:*` 伪造；退出码 0，失败路径非 0；证据脱敏（token / Cookie 不落证据） |

## 12. 依赖与版本

| 项 | 结论 |
|---|---|
| DSH 宿主 | `0.4.0-rc.1`（cordis 4.3.0、`dsh-typert-protocol 0.4.0-rc.1`）；只用既有服务与结构化 slice：`ctx.webServer.register`（`dsh-host-webserver` 的 `WebRoute` / `WebAuthPolicy` / `handler(req, res, peer?)`）、`ctx.item`、Typert Gateway；不需要额外 DSH 包；不 fork DSH，不改 DSH |
| 新领域包 | `@matter/external`（`packages/external/external`）：依赖 `@matter/item`、`@matter/bot`（复用 `EvidenceRef` / 证据限制 / 升级截断纯函数）；纯 TS，不依赖 DSH / Cordis / zod |
| 新 controller 包 | `@matter/external-controller`（`packages/api/external-controller`）：依赖 `@matter/external`、`@matter/item`（`ItemError`）、`zod`（复用宿主传递的 4.6.6）；peer `@deepseek-ai/cordis`、`@deepseek-ai/dsh-typert-protocol`；dev `@deepseek-ai/dsh-typert-generator` 0.3.0-rc.2（与根一致）；复用根 `scripts/generate-typert.mjs`、包内转发脚本与 protocol shim |
| 客户端 | `@matter/ui-matter` 新增 workspace 依赖 `@matter/external`（类型/纯 TS）；不新增浏览器第三方包；不新增 CSS 框架或组件库 |
| Typert 生成 | 根 `tsconfig.host.json` 加 `packages/api/external-controller` reference 与 `@matter/external-controller` / `@matter/external` paths；生成产物五份 exports（`lib/` 保持 gitignore） |
| 验证 | 复用 Node 24 与既有 DSH 隔离宿主装配；模拟外部系统只用 node 标准库 `http` / `fetch`；不引入新依赖、不依赖外网、不需要模型凭据 |
| 文档 | 本规格；新包 README（`@matter/external`、`@matter/external-controller`）；`docs/subsystems/` 新增 external 子系统页；`docs/architecture.md` 包地图/文档地图；`docs/cookbook/stage-verification.md` M5 证据；`scripts/doc-budgets.manifest.json` 对应上限 |

## 13. 交付物

| WP | 文件边界 | 验收点 |
|---|---|---|
| WP1 领域包 | `packages/external/external/`（`package.json`、`tsconfig.json`、`tsconfig.test.json`、`README.md`、`LICENSE`、`src/{types,errors,token,stores,memory,executor-service,task-service,receipt,escalation}.ts`、`src/index.ts`、`tests/`）；同步 `tsconfig` / workspace 引用 | 执行体与任务实体、状态机、回执幂等/乱序/逾期、升级纯函数、token、事件原子与分页单测全绿；`@matter/item` / `@matter/bot` 零改动且回归绿；`typecheck` 与包测试绿 |
| WP2 controller、回调路由与 sweeper | `packages/api/external-controller/`（`package.json` 五 exports、`typert-protocol-shim.d.ts`、`scripts/generate-typert.mjs`、`src/{actor,dto,errors,remote,host,callback,sweeper}.ts`、`src/index.ts`、`tests/`）；根 `tsconfig.host.json`；`packages/api/item-controller/scripts/m2a-host/assemble.mjs`（`withExternal` 选项与常量）；`scripts/doc-budgets.manifest.json`（若登记新包 README） | `matterExternal` 7 方法 RPC 往返、错误码键集一致、`generate:typert` 五产物、`--dump-config` 挂载断言；回调路由鉴权/幂等/乱序/超时/405/409/413/升级单测；sweeper 定时器与清理；包 README |
| WP3 隔离宿主真机与证据 | `default-workspace/verification/M5/run-m5.mjs`、`fake-external-system.mjs`（独立 Node 模拟外部系统，真实 HTTP 回调）、`README.md`、`transcript.json`、`timeline.json`、`host-log.txt`、`wp-m5-output.txt`、`gates.txt`；`docs/cookbook/stage-verification.md` M5 小节补证据清单 | 场景 A–E 全部通过；真实 HTTP 通道与独立进程；事件/Timeline 投影断言；退出码 0 / 失败非 0；token 与 Cookie 脱敏；证据归档 `default-workspace/verification/M5/` |
| WP4 最小 UI 投影 | `packages/client/ui-matter/src/client/contract/index.ts`、`domain/{remote-client,mock-client,external-views,bot-views}.ts`、`apply/views/{TimelinePanel,ExecutionPanel,DocumentDetailPage}.tsx`、`apply/locale.ts` + `locale/en.json` / `zh.json`、`tests/` 新用例 | 四源 Timeline 投影与同刻排序；活动页签显示外部派单/回执与证据折叠；执行区显示外部执行体并禁用 Bot 派活；详情拉取与 1s 轮询到终态；i18n / CSS / theme / responsive 门禁；`apply.spec` 注册数不变；既有 UI 测试不回归 |
| WP5 文档同步 | `docs/subsystems/` 新增 external 子系统页与 `docs/subsystems/README.md`、`docs/architecture.md` 包地图与文档地图、`docs/cookbook/stage-verification.md` M5 证据、本规格状态行、新包 README、`scripts/doc-budgets.manifest.json` | `pnpm run check:docs`、`pnpm run doc-sync`、`pnpm run typecheck` 全绿；文档地图可达 |

**M5 真机验证证据路径**：`default-workspace/verification/M5/`（README、运行脚本、模拟外部系统脚本、transcript、timeline、host-log、输出与门禁结果）；不新增浏览器真机 GIF。

## 14. 已定决策

| # | 问题 | 决定 | 理由 |
|---|---|---|---|
| Q1 | M5 范围 | 只做外部执行体接口层：实体、派单、回执入口、证据引用、鉴权、逾期升级、幂等/乱序；不新增前端页面、不改布局与组件树；不做第三方集成市场、机器人硬件协议、自建 runtime、文件上传平台 | 用户收窄范围；M5 验收是「派单并收回证据」；页面与集成归后续 |
| Q2 | 外部执行体实体 | 独立实体 `ExternalExecutor`（`EXT-<n>`，type `human \| robot \| system`）+ 独立领域包 `@matter/external`；不并入 Bot | 外部执行体无 home / preset / DSH agent，actor 与安全边界不同；避免污染 Bots 面板与 `bot/*` |
| Q3 | Item 如何表达外部派单 | 不改 `@matter/item`：不新增 capability、不改 `assignment` 字段/描述；关联是 `ExternalTask.itemId` + `executorId`，客户端/查询用 `listTasks({ itemId })` | 保持 M4 已发布模型与 12 个内置 capability 断言原样；一个事实一个家；避免给 `assignment` 混入非 Bot id |
| Q4 | 是否复用 `Run` | 不复用；新建 `ExternalTask` 实体、状态机、事件流与内存 store | `Run` 是 DSH agent 尝试（attempts / sessionId / retry）；外部任务是异步回执（seq / deadline / token）；混用会破坏 Run 契约 |
| Q5 | 外部状态与逾期 | `dispatched → accepted → in_progress → completed \| rejected \| failed \| overdue`；活跃态可跳级与进度更新；`deadlineAt <= now` 逾期；sweeper（默认 1000ms）与回执前检查两路触发，逾期后回执拒 `task-closed` | 覆盖已发出/接单/进行中/完成/拒绝/失败/逾期；逾期判定确定可测；不依赖外部自觉 |
| Q6 | 幂等与乱序 | 任务内 `seq` 正整数递增；`seq <= lastReceiptSeq` 一律 200 no-op（先到先得，不改状态、不写事件）；更高 `seq` 的状态回退 409 `transition-invalid`；更高 `seq` 的终态回执 409 `task-closed` | 外部重试安全、乱序不回退状态；实现与外部模型都简单 |
| Q7 | 失败/拒绝/逾期升级 | `rejected` / `failed` / `overdue` 各触发一次 `decision` Item：`options ['retry','cancel']`、`recommended 'retry'`、`actor system`、prompt 含 taskId/executorId/原因、无 sessionId、无 parentId；回答不自动重派 | 与 M4 升级模型一致、复用 Needs-you 队列；自动重派留给后续 |
| Q8 | 外部回执通道 | 方案 (a)：`ctx.webServer.register` exact 路由 `POST /api/matterExternal/callback`，`auth: 'anonymous'`，handler 自验 token；不经 Gateway / `resolveCaller` / 非 owner Peer | 最简单、隔离且可测；DSH 支持自定义路由；方案 (b) 属 M6 权限插件；方案 (c) 语义混乱 |
| Q9 | 鉴权方式 | 每条任务一次性 32 字节随机 `receiptToken`（Bearer），store 只存 SHA-256、明文只在 `dispatch` 返回一次；不做执行体级 secret / HMAC / 轮换 | 任务级最小权限，泄露不影响其他任务；HMAC 与轮换留 M6；token 不落日志/事件/DTO |
| Q10 | actor 与不可伪造 | 外部回执 `actor = external:<executorId>`（按 token→task 推导）；派单与 `todo | backlog → in_progress` 为 `user:owner`；完成 `done` 为 `external:<id>`；升级与逾期事件/decision 为 `system`；请求体不含 actor/executorId/itemId；外部 token 不能调 owner RPC | 防伪造 owner / bot；外部身份可审计；安全底线可测 |
| Q11 | 证据回传 | 复用 `EvidenceRef` 引用（外部 URL / 文本 / 路径），不下载、不存文件、不接 `ctx.attachments`；上限沿用 M4（≤20 条、字段 ≤1000）；进任务、`external/completed` 事件与 Timeline 证据折叠 | 最小可行，不建文件存储平台；DSH 附件面属于会话附件不是外部上传面 |
| Q12 | RPC 与错误码 | 新包 `@matter/external-controller`，`matterExternal` 7 方法；新增 `external/*` 错误码（`ExternalError` + `RemoteErrorDetailsMap` 合并）；回调路由错误 JSON 同形；不改 `matterItems` / `matterBots` / 内核错误码；不新增 SSE/stream | 与 M4 同构；共享类型单一来源；保持既有契约不动 |
| Q13 | UI 改动 | 最小改动：`toItemTimelineViewModel` 第四源 `external` + `TimelinePanel` 可选 external props；`ExecutionPanel` 只读显示外部执行体/任务并禁用 Bot 派活；`DocumentDetailPage` 拉取与 1s 轮询；新增纯域 `external-views.ts` 与 locale 键；不新增页面/布局/面板/UI 派单入口 | 让现有活动/执行页签能显示外部派单与回执，同时不偏离「不新增前端页面」 |
| Q14 | 存储 provider | 内存 `MemoryExternalStore` / `MemoryExternalTaskStore`（进程内单宿主）；不做 SQLite、租约、重启恢复 | 与 M4 口径一致；接口层优先 |
| Q15 | 验证形态 | 隔离宿主挂 `@matter/external-controller/host` + 独立 Node 模拟外部系统经真实 HTTP 调回调；场景 A–E；不依赖外网/模型凭据；证据归 `default-workspace/verification/M5/` | 满足「真实 HTTP 通道 + 派单与证据记录」；不引入真实第三方 |
| Q16 | 与 M4 边界 | Bot / Run / `assignment` / `matterBots` / 12 个内置 capability 零改动；不做 Bot 与外部执行体的跨类型并发互斥；外部执行体不做编辑/删除/UI 管理 | 最小改动、不破坏 M4 已发布模型与断言；互斥与管理界面留后续 |

## Dev Note

本节非权威。本规格写于 2027-01-01，依据当日只读核查的 DSH 0.4.0-rc.1 源码/类型（`dsh-host-webserver`、`dsh-client-connection`、`dsh-api-gateway`、`dsh-api-remote-access`、`dsh-typert-protocol`、`dsh-attachment`、`dsh-experimental-liveshare`）、M4 实现与验证证据。开放问题：M6 权限插件把回执 token 接入 `AuthenticationProvider` 与 `PrincipalMap` 的 `external` principal、`remoteAccess` policy 白名单；出站派单投递与重试队列；外部证据二进制上传走 `ctx.attachments`；SQLite 与跨进程恢复；Bot 与外部执行体跨类型互斥；外部执行体编辑/归档与管理 UI；token 轮换与 HMAC 签名；外部系统查询任务/撤销回执的只读 API。若实现 WP 发现 DSH `webServer.register` 在插件 Context 作用域内对 `auth: 'anonymous'` 的来源检查与本地模拟请求有偏差，以实际行为为准修正 §6.4 并在真机证据中记录。
