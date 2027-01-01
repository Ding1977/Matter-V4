# M4 · bots（Bot 实体、派单与 Timeline 回写）· 技术规格

- 状态：设计稿（M4 规格；WP1–WP4 已实现 Bot 实体、`assignment` 能力、dispatch/run、契约、隔离宿主验证、最小 UI 与浏览器验证）
- 日期：2027-01-01
- 基线：matter-v4 `main`（2027-01-01，M3b 合并后）；DSH 宿主 `/tmp/dsh-bots-rc1-cli/node_modules/.bin/dsh` `0.4.0-rc.1`（标称 `@deepseek-ai/*` 0.4.0-rc.1、cordis 4.3.0）
- 依据：[产品规划](product-plan.md) §3、§4、§6（M4 行）、§7、§8、§9；[Matter V4 定位](agent-first.md) §9.2、§10.2、§12；[Item 内核规格](item-kernel-spec.md) §3、§5、§6、§12；[M2a 远程契约层](remote-contract.md)；[M2b 决策与时间线](m2b-decision-spec.md)；[M3b 呈现层](m3b-presentation-spec.md)；[阶段真机验证](../cookbook/stage-verification.md) M4 小节；v3 参照 `~/projects/matter-v3/plugins/dsh-bots`（只读，不移植）
- 标注约定：「已定」= 本规格拍板的决定；全部决策见 §15。

## 1. 状态、依据与基线

| 项 | 值 |
|---|---|
| 状态 | 设计稿（M4 规格；Bot / Run 实体、`assignment` 内置能力、`matterBots` Remote、DSH 会话驱动、Timeline 回写与最小 UI 均已实现） |
| 日期 | 2027-01-01 |
| 代码基线 | `main`（2027-01-01，M3b 合并后）；`@matter/item` 有 11 个内置 capability（children / cycle / phase / milestone / acceptance / progress / decision / document / dependency / geo / schedule）；`@matter/item-controller` 有 `matterItems` 11 个 Remote 方法与 SSE `GET /api/v1/events`；`@matter/ui-matter` 有 7 视图、文档详情三页签（acceptance / evidence / decision）与 Bots 相关域投影缺失 |
| DSH 调研基线 | `dsh 0.4.0-rc.1`（`/tmp/dsh-bots-rc1-cli/node_modules/@deepseek-ai`，392 个包）；关键包 `dsh-agent`、`dsh-agent-loop`、`dsh-session`、`dsh-session-store`、`dsh-session-data-persisted`、`dsh-session-persistence-jsonl`、`dsh-session-query`、`dsh-subagent`、`dsh-agent-team`、`dsh-schedule`、`dsh-llm`、`dsh-api-session-controller`（只读核查类型与 README，未改 DSH） |
| 调研结论 | DSH 有现成 agent/session/subagent/team/schedule 面与事件日志；DSH 没有 `bot` 实体概念，也不存在 `dsh session` / `dsh subagent` CLI 子命令；隔离宿主可用验证专用脚本化 LLM 适配器驱动真实 DSH agent，无需外网或真实凭据（§5.5、§12） |
| 依据 | [产品规划](product-plan.md) §6；[Matter V4 定位](agent-first.md) §12；[阶段真机验证](../cookbook/stage-verification.md) M4 小节 |

## 2. 结论摘要

M4 交付「一个 bot 能接活、推进、写回证据；失败可重试、重试耗尽升级到人」的最小闭环。**Bot 不是 Item，也不是 capability**：它是与 Item 并列的内核实体（身份、owner、home、preset），落在新领域包 `@matter/bot` 与两个端口 `BotStore` / `RunStore` 上，经新 Remote 命名空间 `matterBots` 暴露。**指派与执行分开**：Item 新增第 12 个内置 capability `assignment`（字段 `assignee: string`）表达「这件活归谁」；一次执行是独立记录 `Run`（`RUN-<n>`，状态机 `queued → running → succeeded | failed | queued（重试）`、`failed → escalated`），每次尝试驱动一个真实 DSH agent 会话。Bot 借 DSH `ctx.agents` / `ctx.sessions` 干活，不造第二套 agent runtime；`@matter/bot-controller` 在进程内以 `bot:<id>` 身份写回 Item 状态与事件，外部 RPC 无可写入的 `actor` 字段，bot 身份不可伪造。

失败重试默认 `maxAttempts: 2`（1 次初始 + 1 次重试）；重试耗尽后自动创建一个 `decision` Item（`options: ['retry', 'cancel']`、`recommended: 'retry'`、`sessionId` 指向失败会话）并进入 Needs-you 队列，Run 转 `escalated` 并记录 `escalationItemId`。Timeline 沿用 M2b 的组合方式：Item 事件流（状态推进、指派变更）+ Run 事件流（新 `matterBots/events`，按 `itemId` / `runId` 过滤）+ DSH 会话事件（会话记录与 `deliverables/presented` 证据），不新建 Timeline 表、不改内核事件词表、不往 DSH 会话追加自定义事件。M4 含最小 UI（WP4）：Item 详情新增「执行 / 活动」页签（指派 bot、派活、合并 Timeline）与只读 Bots 主面板；浏览器真机验证与 GIF 由 WP4 补齐。

## 3. 范围与边界

| 维度 | 本规格覆盖 | 不在本规格 | 权威出处 |
|---|---|---|---|
| Bot 实体 | `Bot`（`BOT-<n>`）：身份、owner、folder/home、preset、可选模型覆盖；`BotStore` 端口与内存 provider；`createBot` / `getBot` / `listBots` | 多用户 owner、bot 团队共享、bot 权限/配额、bot 归档与删除、bot 编辑 UI | [产品规划](product-plan.md) §3、§4；§8 风险表 |
| 指派 | 新内置 capability `assignment`（`assignee: string`）；`matterBots/assign` 校验 bot 存在并写 Item 字段 | 给人/机器人/外部系统指派（M5 外部执行体）、多指派人、角色/团队 | [产品规划](product-plan.md) §6（M5 行） |
| 派单与执行 | `Run`（`RUN-<n>`）与状态机、`dispatch` / `getRun` / `listRuns`、单 Item 同时一个活跃 Run、每次尝试一个 DSH agent 会话、超时、自动重试、升级到 decision | 并发多 worker、跨主机队列（SQLite 租约/心跳）、取消/暂停 UI、定时触发（`ctx.schedule` 留给后续）、subagent 树编排（`ctx.subagents` / `ctx.agentTeams` 留给后续）、模型工具写 Item | [Matter V4 定位](agent-first.md) §12；[产品规划](product-plan.md) §6 |
| 回写 Timeline | Run 事件流 `matterBots/events`、Item 状态推进（`todo | backlog → in_progress → done`）、成功 `summary` 与 `evidence` 引用、会话 `sessionId` 关联；客户端合并投影 | 自建 Timeline / Evidence 存储、证据快照复制、附件下载 UI、不可变审计 | [M2b 决策与时间线](m2b-decision-spec.md) §4 |
| 契约 | `matterBots` 命名空间 8 个 Remote 方法、`bot/*` 7 个错误码、DTO JSON-safe、Typert 生成 | 新 SSE 路由、Typert stream 方法、权限插件、远程部署形态 | [M2a 远程契约层](remote-contract.md) §4、§7 |
| 前端 | 最小 UI：Item 详情「执行 / 活动」页签（指派、派活、合并 Timeline）与只读 Bots 主面板；390px 与明暗主题 | bot 聊天窗口、记忆/技能编辑器、会话回放器、Worker 看板、拖拽、Bots 面板写操作 | [M3b 呈现层](m3b-presentation-spec.md) §3 |
| 验证 | L0 单测 + L2 隔离宿主真机（真实 DSH agent + 验证专用脚本化 LLM 适配器）+ WP4 浏览器录屏 GIF | 真实模型凭据调用、真实外部服务、多机 | [阶段真机验证](../cookbook/stage-verification.md) M4 小节 |

**边界规则**：Matter 是业务真相（Item / Decision / Run 事件 / 证据引用），DSH 是执行真相（会话日志 / 工具 / 模型调用 / 交付物）；两者以 `sessionId` 与 `itemId` 互引，不复制第二套会话、不往 DSH 日志写业务事件。Bot 只负责「谁」、Run 负责「哪一次尝试」、Item `assignment` 负责「这件活归谁」；三者各有一个家，不互相镜像内部状态。`dispatch` 只排队，不阻塞 RPC 等待模型跑完；执行进度由 Run 记录与 DSH 会话承载。

## 4. Bot 模型

### 4.1 实体与存储取舍

- **已定**：`Bot` 是独立内核实体，不是 Item、不是 capability、不挂 `capability` 形状。理由：Item 是「agent 能接手的最小工作单元」，有生命周期 `status` 与 capability 形状；Bot 是执行者身份，有家目录、owner、模型路由，出现在所有视图与查询里会污染 Item 集合与决策队列。产品规划 §4 把 Bot 与 Item、呈现层、Decision、Timeline 并列为内核概念，但只有 Item 是「唯一可变形的对象」，Bot 不参与形状变换。
- **已定**：Bot 与 Run 的持久化走新端口 `BotStore` / `RunStore`（与 `ItemStore` 同风格的只追加/按 rev 覆盖端口），M4 提供内存 provider（`MemoryBotStore`、`MemoryRunStore`）；SQLite provider 归后续与 `@matter/item-store` 同位演进，不塞进 `ItemStore`。运行态队列与租约在 M4 进程内（单宿主）；跨进程恢复不在本期。
- **已定**：Item 与 Bot 的关联只有两处：Item 的 `assignment.assignee`（当前归谁），以及 `Run.itemId` / `Run.botId`（哪次尝试由谁跑）。不给 Bot 加「我的 Item 列表」冗余字段；bot 的待办 = `list({ capability: 'assignment', where: [assignment.assignee eq botId] })`。
- Bot 的「home / owner / 记忆 / 技能」：身份与 owner 在 `Bot` 记录；home 是磁盘目录（`folder` 派生，服务端解析）；记忆的权威是 Run 事件与 DSH 会话日志（M4 不注入 `MEMORY.md`）；技能以 DSH skill 文件格式放在 home 的 `skills/` 下，M4 只建立目录约定，不写技能发现/注入代码（DSH 原生指令与技能机制在 bot 会话 `cwd` 为 home 时生效，后续期再显式接 skill provider）。`SOUL.md` / `MEMORY.md` 文件约定保留但不加载。

### 4.2 `Bot` 记录

| 字段 | 类型 | 必填 | 语义 |
|---|---|---|---|
| `id` | `string` | 是 | 内核分配，`BOT-<n>`；同时是 actor 的 id 部分（`bot:BOT-1`） |
| `name` | `string` | 是 | 展示名，1–64 字符，去首尾空白，拒绝控制字符 |
| `description` | `string` | 否 | 职责说明，≤ 500 字符 |
| `owner` | `string` | 是 | 拥有者 actor；M4 固定 `user:owner`，由服务端写入，请求不可传 |
| `folder` | `string` | 是 | home 目录名，`[a-z0-9]+(?:-[a-z0-9]+)*`，≤ 64 字符，全库唯一；未传时由 `name` 生成 slug，重名拒绝 `bot/conflict` |
| `preset` | `string` | 是 | DSH agent preset id；M4 默认 `default`（不挂 preset 行），只作为记录与后续扩展点 |
| `provider` | `string` | 否 | 覆盖会话模型 provider；缺省走宿主 `agent-default-model` |
| `model` | `string` | 否 | 覆盖会话模型 id；与 `provider` 成对填写，只填一个拒绝 `bot/invalid` |
| `createdAt` | `number` | 是 | epoch ms |
| `updatedAt` | `number` | 是 | epoch ms |

**Bot home 布局（服务端解析，DTO 只带 `folder`，不带绝对路径）**：

```text
<botsRoot>/<folder>/            visibility: private to host filesystem
├─ AGENTS.md                    created once if absent; minimal bot instructions template
└─ skills/                      created empty; DSH skill files later (reserved)
```

- `botsRoot` 取插件配置 `botsRoot`，缺省 `<os.homedir()>/.dsh/matter/bots`；隔离宿主的 `HOME` 是临时目录，因此不会触碰真实 `~/.dsh`。创建目录不覆盖已有文件；文件系统失败映射 `bot/home-failed`。
- `BotStore` 端口：`insertBot(bot, event?)`、`putBot(bot)`、`getBot(id)`、`getBotByFolder(folder)`、`listBots()`、`appendEvent(event)`、`readEvents({ since?, limit?, itemId?, botId?, runId? })`。Bot 审计事件（`bot/created`）与 Run 事件共用同一只追加事件流（`RunStore` 或 `BotStore` 的事件表，实现取一处；本规格定为 `RunStore` 持有共享 `bot_events`：`seq` 单调、`kind`、`itemId?`、`runId?`、`botId`、`payload`，见 §7）。`BotStore` 只存 Bot 记录。

### 4.3 新增内置 capability：`assignment`

| 属性 | 值 |
|---|---|
| `id` | `assignment`（第 12 个内置 capability，顺序排在 `schedule` 之后） |
| `label` | `指派` |
| `description` | 该 Item 当前归哪个 Bot 负责 |
| `version` | `1` |
| `dependsOn` | 无 |
| `derive` | 无 |
| 字段 | `assignee: { type: 'string' }`（单个非空字符串，值为 Bot id；无 `required`） |

- 语义：`assignment` 只表达「当前归谁」，不表达运行状态；运行状态在 `Run.status`，不复制到字段。状态分层遵循「Item 生命周期 `status` 只表达七态（`backlog / todo / in_progress / in_review / done / canceled / duplicate`），业务状态放 capability 字段或独立记录」。
- 指派：`matterBots/assign(itemId, { botId })` 校验 Item 存在（`item/not-found`）与 Bot 存在（`bot/not-found`）后：未挂 `assignment` 则 `attach` 并写 `assignee = botId`；已挂则 `setFields` 合并写 `assignee = botId`（单次 `rev + 1`、单条 `item/updated`，事件 `actor` 为调用人）。改派只改字段，不取消已存在的活跃 Run；存在活跃 Run 时改派仍允许但新派单需等活跃 Run 结束（§5.3）。
- 取消指派：通过既有 `matterItems/detach` 摘掉 `assignment`（内核清空字段）；`dispatch` 读不到 `assignee` 时拒绝 `bot/not-assigned`。
- 远程与 mock：`CapabilityDescriptor` 经既有 `capabilities()` 自动返回第 12 个 descriptor；`mock-client` 同步 12 个并补一个带 `assignment` 的种子 Item。不新增内核错误码、不改内核事件词表、不改 FieldDef。
- `@matter/item` 公开 API 不变；`@matter/bot` 依赖 `@matter/item`（类型与 `ItemService`），内核不反向依赖 Bot。

## 5. 派单与执行

### 5.1 `Run` 记录

| 字段 | 类型 | 语义 |
|---|---|---|
| `id` | `string` | `RUN-<n>`，由 `@matter/bot` 分配 |
| `itemId` | `string` | 被执行的 Item |
| `botId` | `string` | 执行 Bot（`dispatch` 时取自 `assignment.assignee`，写入 Run 后固定） |
| `status` | `RunStatus` | `queued \| running \| succeeded \| failed \| escalated` |
| `attempts` | `number` | 已开始的尝试次数，初始 0，每次 `running` 启动 +1 |
| `maxAttempts` | `number` | 1–5，默认 2 |
| `instructions` | `string` | 可选，`dispatch` 入参，≤ 2000 字符，拼进会话 prompt |
| `sessionId` | `string` | 最近一次尝试的 DSH 会话 id（`matter-<runId>-<attempt>`） |
| `summary` | `string` | 终态成功摘要，≤ 4096 UTF-8 字节（取自最终 assistant 文本截断） |
| `error` | `RunError` | 最近一次失败 `{ code, message }`；`code` 取 `worker/failed`、`worker/timeout`、`worker/unavailable`、`worker/invalid-result` |
| `evidence` | `EvidenceRef[]` | 成功证据引用 `{ kind: 'deliverable' \| 'session' \| 'text', label: string, value: string }`，最多 20 条，单条 ≤ 1000 字符 |
| `escalationItemId` | `string` | 升级创建的 decision Item id |
| `createdAt` / `updatedAt` | `number` | epoch ms |

**状态机（`已定`）**：

```text
queued ──start──► running ──success──► succeeded            (terminal)
                    │
                    ├─failure & attempts < maxAttempts─► queued   (retry, attempt + 1)
                    │
                    └─failure & attempts >= maxAttempts─► failed ──escalate──► escalated  (terminal)
```

- 每次状态转换与事件同一次写入（`RunStore` 的写方法原子：Run 记录与事件一起成功或失败，事件 `seq` 单调只追加），与 M1 `ItemStore` 端口不变量同构。
- `failed` 是「最终失败、尚未完成升级」的短暂状态；运行时紧接着创建 decision 并转 `escalated`；创建 decision 失败（例如 Item 已被删除）时 Run 停留在终态 `failed`，事件 `run/failed` 的 `escalationError` 记录原因。
- **同一 Item 只允许一个活跃 Run**（`queued` / `running`）：`dispatch` 遇到活跃 Run 拒绝 `bot/run-active`（`details: { itemId, runId }`）。Run 终态后可再次 `dispatch`，产生新 Run（新 `RUN-<n>`）。
- 并发控制：插件配置 `maxConcurrentRuns` 默认 1（进程内 FIFO 队列）；`maxConcurrentRuns > 1` 时按入队顺序取 Run。M4 不做 SQLite 租约、心跳与跨进程恢复；重启后进程内队列丢失，未开始/运行中的 Run 不自动恢复（记为已知限制，后续期接持久化队列）。

### 5.2 指派与派单分离

- `assign`（指派）= 改 Item 的 `assignment.assignee`，只改归属，不启动执行；可反复改派。
- `dispatch`（派单）= 为当前已指派的 Item 创建 Run `queued` 并交给运行时；不接收 `botId`，执行者固定取 Item 当前 `assignee`。
- 两者分开的理由：归属是业务事实（可在列表/看板按 `assignment.assignee` 筛选、可跨 Run 保持不变），Run 是一次尝试的账本；合并会让「只看谁负责」迫使创建 Run 或把执行状态写进 Item 字段。`dispatch` 返回即 `queued`，不等模型完成；`getRun` / `listRuns` / `events` 读结果。
- 推进规则（运行时执行，`actor = bot:<botId>`）：Run 进入 `running`（首次尝试启动）时若 Item `status === 'todo' || status === 'backlog'` 则 `update` 为 `in_progress`；Retry 不再改状态；`run/succeeded` 时若 Item `status === 'in_progress'` 则 `update` 为 `done`；失败不自动改 Item 状态（失败留给升级决策或再次派单）；`in_review` 不自动推进。已 `done` / `canceled` / `duplicate` / `in_review` 的 Item 允许被 `dispatch`，但启动与成功都不改写其状态，不强行重开；升级决策 Item 不显式传 `status`，随默认落为 `todo`。

### 5.3 与 DSH 的对接点

只使用实际存在的 DSH 0.4.0-rc.1 服务（只读核查结论）：

| DSH 面 | 实际接口 | M4 用法 |
|---|---|---|
| `ctx.agents`（`@deepseek-ai/dsh-agent`） | `create({ sessionId?, agentOptions?, meta?, setup?, signal? }) → AgentHandle { agent, dispose() }`；`resume({ resumeSessionId })`；`get(id)`；`list()`；`agent.followup(message)` / `steer` / `inject` / `cancel(cause, opts?)` / `whenIdle()`；`agent.model.select/current` | 每次尝试 `create` 一个独立顶层会话（`sessionId = matter-<runId>-<attempt>`、`meta.cwd = bot home`、`agentOptions = { provider, model } 或宿主默认`），`followup` 派活 prompt，`whenIdle()` 等结束，结束或失败后 `dispose()` |
| `ctx.sessions`（`dsh-session-store`）与 `ctx.sessionData`（`dsh-session-data-persisted`） | `SessionStore.get/list/prepare/enter/announce/flush`；`Session { id, header, seq, readEvents(from?, to?) }`；`sessionData.create/open/fork` | 读会话事件以提取最终 assistant 文本与 `deliverables/presented`；`agent.create` 已负责进入/公告/持久化，M4 不手工 `prepare/enter` |
| `ctx.llm`（`@deepseek-ai/dsh-llm`） | `registerAdapter(providers, adapter)`；`LlmAdapter.stream(options)` 唯一必填；`prepareCall(provider, model)`；`llm/stream` waterfall | 生产不注册适配器（沿用宿主已挂的 DeepSeek / pi-ai 适配器）；隔离宿主验证挂载验证专用脚本化适配器（§12）驱动真实 agent |
| `ctx.sessionQuery`（`dsh-session-query-sqlite`）与 `session` Remote（`dsh-api-session-controller`） | `sessionQuery.readSession(sessionId)` / `observeSession`；Remote 方法 `session/events`、`follow`、`projections`、`prompt`、`create` 等 | 运行时用 `ctx.sessions.get` 读实时会话、`ctx.sessionQuery` 读已释放会话；证据查看沿用 DSH `session` Remote（客户端按既有 M2b 方式读取，不在 M4 新增代理） |
| `ctx.subagents`（`dsh-subagent`） | `startActivation({ provider, label, name?, prompt, parent, signal, delivery, childId? })`；`rootOf`、`capacityOf`；`subagent/start`、`subagent/end`；provider `spawn` / `fork` | M4 不使用：bot 是顶层会话，不建 subagent 树；作为后续「bot 拆解子任务」的现成接口记录 |
| `ctx.agentTeams`（`dsh-agent-team`） | `createTask` / `getTask` / `listTasks` / `updateTask`，任务板存在 lead 会话日志 | M4 不使用；后续多 bot/子任务协作优先于自建任务板 |
| `ctx.schedule`（`dsh-schedule`） | `create/list/...`；投递为给目标会话 `followup`；最小间隔 60s | M4 不使用定时触发；后续「bot 定时巡检/自动重跑」接它 |
| `ctx.typert` / Gateway / `session-controller` | `matterBots` 与 `matterItems` 同为 Typert Remote 命名空间 | 新增 `@matter/bot-controller` host 插件与生成契约；不改 DSH |

- **不用的 DSH 面**：`ctx.tools` 自定义 Matter 工具（M4 bot 写回由运行时在边界完成，不让模型直接改 Item）、`ctx.workspaces/worktrees`（M4 无代码工作树）、`dsh-agent-preset` 自定义 preset 行（M4 用宿主默认组合，`Bot.preset` 先记录）、`ctx.jobs`、外部 ACP/Codex/Claude Code provider（外部执行体归 M5）。
- 会话 id：`matter-<runId>-<attempt>`（例如 `matter-RUN-1-1`）；每次尝试一个独立会话，避免失败上下文污染重试；会话日志由 `dsh-session-persistence-jsonl` 持久化在隔离 `DSH_HOME/sessions`。`dispose()` 只从内存 store 移除 Live 会话，不删除已落盘的 JSONL 会话记录（由 DSH 持久化契约保证；WP3 验证冷读可回到 `session/events`）。
- 超时：`runTimeoutMs` 默认 120000；超时调用 `agent.cancel({ kind: 'hook', reason: 'matter-bot-controller: run timeout' })`（DSH 0.4.0-rc.1 的 `AgentCancelCause` 无 `timeout` 变体）后按一次失败尝试处理，`error.code = 'worker/timeout'`。
- 派活 prompt（运行时拼装，非模型自由生成）：包含 Item id 与标题、`assignment`、可选 `instructions`、要求「完成后用一段文字总结结果与证据，列出交付物路径」；不包含任何 token、Cookie 或宿主路径机密（bot home 路径可作为 cwd 由 DSH 记录）。

### 5.4 失败重试与升级到人

1. 尝试失败（worker 报错、超时、结果非法）：记录 `run/failed` 事件（`attempt`、`sessionId`、`error`、`willRetry`）。
2. 若 `attempts < maxAttempts`：Run 回到 `queued`，发 `run/queued`（`attempt = attempts + 1`、`actor = bot:<id>`），按 FIFO 立即重试（M4 无退避；退避与抖动留后续）。
3. 若 `attempts >= maxAttempts`：`willRetry: false`，Run 转 `failed`；运行时创建 decision Item（`actor = bot:<botId>`）：
   - `title`：`升级：<item.title>`（截断到 500 字符）；
   - `capabilities: ['decision']`；`fields.decision = { kind: 'decision', prompt: '<itemId> 的执行失败：<error.code> <error.message>（run: <runId>, session: <sessionId>）', options: ['retry', 'cancel'], recommended: 'retry', sessionId: <最近失败会话 id> }`；`state` 由内核默认写 `open`；
   - 不设 `parentId`（不进 Item 树，避免与 children 形状冲突；关联靠 `run.escalationItemId` 与 prompt）；
   - 创建成功后 Run 转 `escalated`，发 `run/escalated`（`decisionItemId`）；创建失败则停在 `failed` 并在 `run/failed` 的 `escalationError` 记原因。
4. 人经 `matterItems/answer` 回答（`actor = user:owner`）；`answer` 只关闭决策，不自动再次派单；回答 `retry` 后由人或后续 bot 再 `dispatch` 新 Run。升级决策自动进入 Needs-you 队列（`list({ capability: 'decision', where: [decision.state eq open] })`）。

### 5.5 隔离宿主能否驱动真实 agent（调研结论）

**结论：能，但需要一个验证专用的模型适配器；不需要外网或真实凭据。** 依据：DSH `ctx.llm` 是适配器注册表，`registerAdapter(providers, adapter)` 接受任意 `LlmAdapter` 子类，唯一必须实现的方法是 `stream(options)`（返回 `StreamChunk` 异步迭代器：`block-start`、`text-delta`、`block-end`、`usage`、`finish`）；`dsh-agent-loop` 在每步准备时调用 `ctx.llm.prepareCall(config)` 解析适配器，没有适配器才抛 `NO_ADAPTER`，`dsh-base` 已挂 `dsh-agent` + `dsh-agent-loop` + `dsh-session-store` + `dsh-session-data-persisted` + `dsh-session-persistence-jsonl` + `dsh-llm`。因此隔离宿主验证用一份**只挂在验证 overlay 的测试插件**（不进入生产包），在 `apply(ctx)` 里 `ctx.llm.registerAdapter(['matter-scripted'], scriptedAdapter)`，脚本化适配器读最新 user 消息里的标记（如 `[m4:fail-once]`、`[m4:fail-always]`）决定产出正常文本块或 `finish { reason: error/failure }`；Bot 记录填 `provider: 'matter-scripted', model: 'scripted'`。这样跑的是真实 DSH agent：真实 `ctx.agents.create`、真实会话日志（持久化 JSONL）、真实 turn/step/tool 事件、真实 `whenIdle`；不真实的是模型本身（脚本输出）。真实模型调用（带凭据）不属于 M4 验收；若将来要跑真实模型，只需换成宿主已挂的远端适配器，Matter 代码不改。WP3 已实测该脚本化路径：验证插件位于 `default-workspace/verification/M4/scripted-llm-plugin/`，经 `ctx.llm.registerAdapter(['matter-scripted'], ...)` 驱动真实 `ctx.agents.create` 与 `dsh-agent-loop`，会话 JSONL 落盘并可由 `session/events` 冷读；证据见 `default-workspace/verification/M4/`。

## 6. actor 与权限

- 现有 `resolveCaller` 只读 `ctx.invocation.peer.principal`：无 invocation 或 `owner` → `user:owner`；预留 `member` → `user:<id>`、`bot` → `bot:<id>`；未知 kind 拒绝。`matterBots` 的所有写方法沿用同一规则：人类经 DSH Web 宿主调用时 `actor = user:owner`，请求 DTO 不含 `actor`，Gateway `assertExactArguments` 与生成 codec 拒绝/剥离多余字段。
- **Bot 身份的写入路径（已定）**：Bot 不通过公网/浏览器 RPC 认证自己；Bot 的执行发生在 `@matter/bot-controller` 进程内受信插件里，运行时从 `Run.botId`（服务端根据 `assignment.assignee` 与 `BotStore` 校验后落盘）派生 `actor = 'bot:' + run.botId`，直接调用 `ItemService`（`update` 状态、`create` 升级 decision）。`Run.botId` 不来自执行结果、不来自模型输出；模型（DSH agent）在 M4 没有任何 Matter RPC 凭据或工具，不能指定 actor，也无法自行改 Item。
- **不可伪造性**：`matterBots/dispatch` 不接受 `botId` 与 `actor`；`assign` 的 `actor` 是调用人（owner），不是被指派的 bot；`ListRuns` / `events` 只读。DSH Host 目前只创建 `owner` Peer；`resolveCaller` 的 `bot` 分支在 M4 经任何 HTTP/Typert 路径都不可达（若后续要开放 bot 直连 RPC，必须由 Host 创建 `principal.kind = 'bot'` 的 Peer 并由 Gateway 走 `remoteAccess.decide` policy，属 M6 权限插件范围）。`RunStore` 事件只由 `@matter/bot-controller` 追加，没有外部写入入口。
- 可见性：M4 仍为 owner-only 单用户，无行级过滤；`matterBots/events` 与 `matterItems/events` 同权限（auth required，owner）。`item-controller` 的 SSE `visible` 钩子保持默认放行。
- 审计：每个 bot 写入都在事件 `payload.actor` 留下 `bot:<botId>`；每个 Run 事件带 `botId`、`runId`、`itemId` 与 `actor`；升级 decision 的创建事件 `actor = bot:<botId>`，人的回答事件 `actor = user:owner`，Timeline 可回溯到具体 bot 与具体尝试。

## 7. 回写 Timeline 与 Evidence

沿用 M2b「Matter 不建 Timeline / Evidence 表」的原则，三路来源各归其主，客户端合并：

| 层 | 存储 / 事件 | 写入方 | 读取路径 |
|---|---|---|---|
| Item 事件流（Matter 的账） | 内核 `item_events`：`item/created`、`item/updated`（含 `changed: ['fields.assignment']`、状态推进、升级 decision 创建）、`capability/attached`；payload 带 `actor`、`at` | `item-controller`（assign / answer）与 `bot-controller` 运行时（bot actor） | `matterItems/events({ itemId, since?, limit? })`；SSE `GET /api/v1/events` 实时推送（状态与指派变更自动到达浏览器） |
| Run 事件流（Bot 的账） | `RunStore` 共享 `bot_events`：`run/queued`、`run/started`、`run/succeeded`、`run/failed`、`run/escalated`；可选 `bot/created`；每条 `{ seq, kind, runId, itemId, botId, payload }`，payload 带 `actor`、`at` | `@matter/bot-controller` 的 `BotService` / `BotRuntime`（单写者） | 新增 `matterBots/events({ itemId?, botId?, runId?, since?, limit? })`；独立 `seq` 空间，按 `seq` 升序、不重不漏；不并入全局 SSE（两套 `seq` 不可共用一个 `since`） |
| DSH 会话事件（执行记录与交付物证据） | `SessionEvent` 持久日志（`dsh-session-persistence-jsonl`）：turn/step、tool 调用、assistant 消息、`deliverables/presented`、`workspace/changes` 等 | DSH agent-loop 与各插件 | 既有 DSH `session` Remote（`session/events`）与 `ctx.sessionQuery`；`Run.sessionId` 与 `run/started` / `run/failed` / `run/succeeded` 事件 payload 的 `sessionId` 做关联，覆盖一个 Item 多次 Run 多会话（回答 M2b 开放问题 1） |

**Run 事件负载（`已定`）**：

| kind | payload 字段 | 触发 |
|---|---|---|
| `run/queued` | `{ actor, at, attempt }` | `dispatch` 创建 Run（`attempt: 1`，`actor` = 调用人）或重试回队（`attempt: attempts + 1`，`actor: 'bot:<id>'`） |
| `run/started` | `{ actor, at, attempt, sessionId }` | 运行时取到 Run 并开始一次尝试；`actor: 'bot:<id>'` |
| `run/failed` | `{ actor, at, attempt, sessionId, error: { code, message }, willRetry, escalationError? }` | 一次尝试失败；`willRetry` 决定回队还是终态失败；`actor: 'bot:<id>'` |
| `run/succeeded` | `{ actor, at, attempt, sessionId, summary, evidence: EvidenceRef[] }` | 尝试成功并写回摘要与证据引用；`actor: 'bot:<id>'` |
| `run/escalated` | `{ actor, at, decisionItemId }` | 升级 decision 创建成功；`actor: 'bot:<id>'` |
| `bot/created` | `{ actor, at, name, folder, preset }` | `createBot`；`actor: 'user:owner'` |

**证据写回**：`DshBotWorker` 在一次尝试结束后读取该会话事件，取最终 assistant 文本作为 `summary`（截断到 4096 字节），把 `deliverables/presented` 的每个 `{ path, description? }` 映射为 `{ kind: 'deliverable', label: description ?? path, value: path }`，并追加 `{ kind: 'session', label: '会话记录', value: sessionId }`；`run/succeeded` 与 Run 的 `summary` / `evidence` 同一次写入。不复制交付物文件、不建 evidence 表；二进制原件仍按 DSH `attachmentId` 读。M4 不做证据快照与防篡改审计（M2b 开放问题 2/3 保持开放）。

**客户端合并投影**：在 `decision-views.ts` 的 `toTimelineViewModel(itemEvents, sessionEvents)` 增加可选第三源 `runEvents`（或新导出 `toMatterTimelineViewModel`，实现取一处并保持旧调用兼容）：把 Item 事件、Run 事件、会话事件归并成同一 `TimelineEntry`（`time`、`source: 'item' | 'run' | 'session'`、`title`、`summary`、`actor?`、`sessionId?`），按时间升序；同一时间戳排序 `item → run → session`（沿用 M2b 同刻 Matter 先于 DSH 的规则）。`toEvidenceViewModel` 同时接收 Run `evidence` 与 DSH `deliverables/presented`，证据页签可列出 bot 交付物。

## 8. RPC 与契约变更

新增包 `@matter/bot-controller`（`packages/api/bot-controller`），namespace `matterBots`，端点路径 `/api/matterBots/<method>`，Typert 生成五份 exports（`.`、`./types`、`./host`、`./typert`、`./remote`），挂载沿用 M2a overlay `insert` + `typert-loader.config.packages` 显式列出（`@deepseek-ai/dsh-file-reference`、`@matter/item-controller`、`@matter/bot-controller`）。`tsconfig.host.json` 增加 `packages/api/bot-controller` 的 `references` 与 `@matter/bot-controller`、`@matter/bot` 的 `paths`，protocol shim 复用 `packages/api/item-controller/typert-protocol-shim.d.ts` 同款。

| Remote 方法 | 输入 | 输出 | 失败错误码 |
|---|---|---|---|
| `createBot(request)` | `CreateBotRequest: { name, description?, folder?, preset?, provider?, model? }` | `Bot` | `bot/invalid`、`bot/conflict`、`bot/home-failed` |
| `getBot(botId)` | `botId: string` | `Bot \| null` | — |
| `listBots()` | — | `Bot[]`（按 `createdAt`、`id` 升序） | — |
| `assign(itemId, request)` | `itemId: string`、`request: { botId: string }` | `Item`（已挂 `assignment`、`assignee = botId`、`rev + 1`） | `item/not-found`、`bot/not-found`、`item/conflict` |
| `dispatch(itemId, request?)` | `itemId: string`、`request?: { instructions?, maxAttempts? }` | `Run`（`status: 'queued'`、`attempts: 0`） | `item/not-found`、`bot/not-assigned`、`bot/not-found`、`bot/run-active`、`bot/invalid` |
| `getRun(runId)` | `runId: string` | `Run \| null` | `bot/run-not-found`（仅当格式非法；不存在返回 `null`） |
| `listRuns(request?)` | `RunQuery: { itemId?, botId?, status?, limit?, cursor? }` | `RunPage: { runs: Run[], next?: string }` | `bot/invalid` |
| `events(request)` | `RunEventQuery: { itemId?, botId?, runId?, since?, limit? }` | `RunEventPage: { events: RunStoredEvent[], next?: number }` | `bot/invalid` |

**DTO 与 wire 约束**：

- 新增 DTO 全部在 `@matter/bot`（领域类型即 DTO，JSON-safe：string / number / boolean / null / 数组 / 普通对象）：`Bot`、`Run`、`RunStatus`、`RunError`、`EvidenceRef`、`RunQuery`、`RunPage`、`RunEventKind`、`RunEventPayloadMap`、`RunStoredEvent`、`RunEventQuery`、`RunEventPage`。请求包装（`CreateBotRequest`、`AssignRequest`、`DispatchRequest`）放 `@matter/bot-controller/types`，全部 `Omit<..., 'actor'>`；**不使用 `unknown` 字段**（M2a 教训：Typert 对无约束边界可能拒绝；这里所有字段具体类型化，`evidence` 为具体对象数组）。DTO 不带 `actor`、`owner` 请求不可写、不带绝对 home 路径。
- 错误码共 7 个（新增 `bot/*`，不扩内核 `ITEM_ERROR_CODES`）：`bot/not-found`（`{ botId }`）、`bot/invalid`（`{ field?, reason? }`）、`bot/conflict`（`{ folder }`）、`bot/not-assigned`（`{ itemId }`）、`bot/run-not-found`（`{ runId }`）、`bot/run-active`（`{ itemId, runId }`）、`bot/home-failed`（`{ folder, reason }`）。controller 用 `declare module '@deepseek-ai/dsh-typert-protocol'` 扩展 `RemoteErrorDetailsMap`（逐条声明，配键集一致性测试）；`ItemError` 失败沿用 `itemRemoteErrorOf` 映射；未知错误交 Gateway 收敛。客户端按 `code` 路由、读 `details`，不解析 `message`。
- `@matter/bot-controller/src/host.ts`：Cordis 函数插件 `name = 'matter-bot-controller'`、`inject = ['item']`；构造 `BotStore` / `RunStore`（内存 provider）+ `BotService` + `BotRuntime` + `ItemRemoteService` 同构的 `BotRemoteService`；DSH worker 通过 `ctx.get('agents')` 存在时创建 `DshBotWorker`，缺失时用 `UnavailableBotWorker`（尝试失败 `worker/unavailable`），便于单测与无 DSH 组合。Plugin `Config`：`{ botsRoot?: string, maxConcurrentRuns?: number, runTimeoutMs?: number, retryDelayMs?: number(默认 0) }`；插件释放时调用 `BotRuntime.stop()` 清空队列。SSE 路由不新增（Item 状态变更已走既有 SSE）。

## 9. 前端

M4 含最小 UI（`@matter/ui-matter`，WP4），只做两处，不做 bot 聊天、记忆/技能编辑或会话回放：

**新增组件树**（`src/client/apply/views/`，CSS Modules 同目录）：

```text
apply/index.ts
├─ main[key=matter-bots] → BotsPanel                 ← 新增主面板（只读）
│  ├─ BotsPanelHeader                                ← 标题 + 计数 + 刷新
│  ├─ BotList → BotRow                               ← 名称 / 描述 / folder；可选中
│  ├─ BotRunList → RunRow                            ← 选中 bot 的最近 runs：状态点、itemId、attempt、摘要
│  └─ StateBox                                       ← 加载 / 空 / 错误（复用）
├─ sidebar.panellist[id=matter-bots] → BotGlyph      ← 新增侧栏入口（order 16）
└─ DocumentDetailPage
   ├─ DetailTopBar                                   ← 现有
   ├─ DocumentBody                                   ← 现有
   └─ DetailAside                                    ← 现有三页签扩为四页签
      ├─ [acceptance] / [evidence] / [decision]       ← 现有
      └─ [timeline] → ExecutionPanel + TimelinePanel  ← 新增「执行 / 活动」页签
         ├─ ExecutionPanel                           ← 指派人（bot 选择 Popover）+ 派活按钮 + 最新 Run 状态
         ├─ AssigneeChip                             ← 当前 assignment.assignee；未指派时显示「未指派」
         └─ TimelinePanel → TimelineEntryRow         ← 合并 Item 事件 + Run 事件（Matter/DSH 会话引用）
```

- 槽位与路由：不新增页面路由；`main` 新增 key `matter-bots` 与 `sidebar.panellist` 入口 `matter-bots`（复用 `MatteGlyph` 风格图标组件），`apply.spec.ts` 断言注册数增加；Item 详情 `/items/:id` 不变。`DocumentAsideTab` 扩为 `'acceptance' | 'evidence' | 'decision' | 'timeline'`（旧默认页签保持 `acceptance`，已有持久化不破坏）。
- 客户端契约：`contract/index.ts` 重导出 `@matter/bot` 的 `Bot`、`Run` 等类型（`@matter/ui-matter` 新增 workspace 依赖 `@matter/bot`，纯类型/纯 TS）；`domain/remote-client.ts` 增加 `MatterBotsClient` 接口与实现（`createRemoteMatterBotsClient` 或并入 `RemoteItemClient` 的方法：`listBots`、`assign`、`dispatch`、`getRun`、`listRuns`、`events`，走 `POST /api/matterBots/<method>`，错误同 `RemoteClientError`）；`mock-client.ts` 增加内存 mock bots/runs 供组件单测。
- 数据：`DocumentDetailPage` 打开时并行取 `get` / open decisions / `matterItems/events` / `listBots` / `listRuns({ itemId })` / `matterBots/events({ itemId })`；「执行 / 活动」页签显示指派与最新 Run，`指派` 调 `assign`、`派活` 调 `dispatch`；有 `queued` / `running` Run 时每 1s 轮询 `getRun` + `events({ itemId, since })` 直到终态（无新 SSE；Item 状态更新仍由既有 SSE 推送），终态停止轮询。`BotsPanel` 打开时取 `listBots` 与 `listRuns({ limit: 50 })`，无轮询。
- 域投影（`src/client/domain/bot-views.ts`，纯 TS 零 React/DOM）：`toBotsViewModel(bots, runs)`（bot 列表 + 最近 run 状态、`runningCount`）、`toExecutionViewModel(item, bots, runs)`（`assignee`、`assigneeName`、`latestRun`、`canDispatch`、`hasActiveRun`）、`toItemTimelineViewModel(itemEvents, runEvents, sessionEvents?)`（三路合并，同刻 `item → run → session`）、`toRunEvidenceViewModel(runs, sessionEvents)`（扩展 `toEvidenceViewModel` 合并 run.evidence 与 DSH presented）。`locale.ts` 新增 `bots.*`、`execution.*`、`timeline.*` 中英文键；`en.json` / `zh.json` 同步（locale 门禁）。

## 10. 视觉与交互线框

### 10.1 Bots 主面板

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│  Bots                                                       3 个  [刷新]      │  ← 标题 15/24 500；计数 12px 次色
├──────────────────┬───────────────────────────────────────────────────────────┤
│ ┌──────────────┐ │  最近执行                                                   │
│ │ 店员 Bot     │ │  ┌──────────────────────────────────────────────────────┐ │
│ │ 负责拆解与跟进│ │  │ ● 进行中  ITM-12  RUN-7  第 1 次  初次派单后 12s      │ │
│ │ bot-1        │ │  ├──────────────────────────────────────────────────────┤ │
│ ├──────────────┤ │  │ ✓ 已完成  ITM-10  RUN-6  第 2 次  已写回 2 条证据     │ │
│ │ 调研 Bot     │ │  ├──────────────────────────────────────────────────────┤ │
│ │              │ │  │ ! 已升级  ITM-11  RUN-5  第 2 次  升级到决策 ITM-13   │ │
│ └──────────────┘ │  └──────────────────────────────────────────────────────┘ │
│  左侧列表 240px   │  右侧列表行高 44px，状态点 8px（进行中 business-primary、     │
│  选中底 layer-2   │  已完成 success-primary、已升级 warn-primary、失败 error-primary）│
└──────────────────┴───────────────────────────────────────────────────────────┘
  ≤640px：上下堆叠（列表在上，最近执行在下）；空态「还没有 Bot」/「该 Bot 还没有执行记录」
```

### 10.2 Item 详情「执行 / 活动」页签

```text
┌─ 详情侧栏（280px，≤900px 容器不再 sticky）────────────────────────────────┐
│  [验收] [证据] [决策] [活动]                                              │  ← 四页签下划线，font 12/16
├───────────────────────────────────────────────────────────────────────────┤
│  执行                                                                     │  ← 区块标题 12/16 次色
│  负责人  [店员 Bot ▾]  状态  ● 已完成  第 2/2 次              [派活]      │  ← Popover 选 bot；按钮 sm 28
│  最近：RUN-6  会话 matter-RUN-6-2  已写回 2 条证据                         │
├───────────────────────────────────────────────────────────────────────────┤
│  活动                                                                     │
│  ┌─────────────────────────────────────────────────────────────────────┐ │
│  │ 10:02  user:owner  item/updated  指派给 店员 Bot                     │ │
│  │ 10:03  user:owner  run/queued    派活（RUN-6，最多 2 次）             │ │
│  │ 10:03  bot:BOT-1   run/started   第 1 次尝试 · 会话 matter-RUN-6-1     │ │
│  │ 10:04  bot:BOT-1   run/failed    第 1 次失败：worker/failed（将重试）   │ │
│  │ 10:04  bot:BOT-1   run/succeeded 第 2 次成功 · 证据 2 条              │ │
│  │ 10:04  bot:BOT-1   item/updated  status → done                       │ │
│  └─────────────────────────────────────────────────────────────────────┘ │
└───────────────────────────────────────────────────────────────────────────┘
  活动行：时间 11px 三级色、actor 12px 等宽/次色（bot 用 accent 标签）、kind 12px、摘要 13px；
  行高 36px（coarse 44）；证据折叠「查看证据 (2)」列出 label；会话 id 可复制文本，不做内嵌聊天
```

- 几何与 token 沿用 M3a/M3b：表面 `--dsw-alias-bg-layer-1/2`、边框 0.5px `--dsw-alias-border-l1/l2`、状态色用 `--dsw-alias-state-*`、圆角 `--dsw-radius-md`；Bots 面板状态点复用 `StateDot`，Popover 复用 `Popover` + `MenuSurface`，按钮 `Button`（sm 28 / coarse 36），空/加载/错误复用 `StateBox`。Bots 主面板在窄容器（≤640px）上下堆叠，不横向滚动；活动列表在侧栏内纵向滚动，长标题截断并带 `title`。

## 11. 约束

- i18n：新增 TSX 文案全部经 `t()`，不硬编码可见文本、`aria-label`、`title`、`placeholder`（门禁 `client-ui-i18n`）；`locale.ts` 与 `locale/en.json` / `zh.json` 同步新增 `panel.bots`、`bots.*`、`execution.*`、`timeline.*`、`bot_status.*` 键；Bot 名称、Item 标题、Run 摘要与错误文案、sessionId 不翻译。
- CSS：全部 CSS Modules；顶层选择器限定到 class / id / attribute（`css-selectors`）；`:hover` 只在 `@media (hover: hover)` 下；`pointer: coarse` 控件 ≥36px、文本输入 ≥16px；发丝线 0.5px；不发网络请求、不引入新第三方包。
- 主题：不硬编码 `data-theme` / `body[data-ds-dark-theme]`（`theme-attributes`）；只消费 `--dsw-alias-*` / `--dsw-radius-*` / `--dsw-font-*` / `--dsh-*`；浅色与深色主题下状态点、actor 标签、Timeline 文字对比达标。
- 响应式与触控：390px 无重叠、无整页横向滚动；Bots 面板 ≤640px 上下堆叠；详情侧栏已有 ≤900px 取消 sticky 规则沿用；活动行在 390px 内 actor + kind 可换行不撑破；纯图标按钮带 `Tooltip` 与本地化 `aria-label`。
- 键盘与焦点：页签沿用 DetailAside 的 `tablist` 方向键 / Home / End 行为（四页签同样支持）；Bot 选择 Popover 打开后聚焦首项、Escape 关闭并把焦点还给触发按钮；`派活` 为原生 `button`；活动行只读，不捕获键盘快捷键。
- 安全与离线：不把 token / Cookie / 绝对 home 路径写入 DOM；Timeline 摘要与错误消息用 React 转义渲染，不用 `dangerouslySetInnerHTML`；全部资源本地打包，隔离宿主无外网可完整运行。
- 服务端：`@matter/bot` 纯 TS，只依赖 `@matter/item` 与 node 标准库（不依赖 DSH、Cordis、zod）；`@matter/bot-controller` 按 M2a 规则用 `peerDependencies` 引用宿主 `cordis` 与 `@deepseek-ai/dsh-typert-protocol`，用 `ctx.get()` 取 DSH 服务（结构化接口，不 import 宿主实现包）；不新增内核错误码、不改 `ItemStore` 事件词表。

## 12. 测试计划

| 类 | 用例 |
|---|---|
| 领域单测（`@matter/bot`） | Bot 校验（name 长度/控制字符、folder pattern/唯一冲突、provider/model 成对、owner 服务端固定）；`BotStore` 幂等与列表顺序；`Run` 状态机合法/非法转换（queued→running→succeeded、queued→running→queued（重试）、attempts 达到 maxAttempts → failed → escalated）；`maxAttempts` 1–5 边界；同 Item 活跃 Run 拒绝；事件与记录原子写入、`seq` 单调；升级决策字段（title 截断、options、recommended、sessionId、actor）纯函数；`RunStore` 查询（itemId/botId/status/limit/cursor）与事件分页不重不漏；memory provider 行为 |
| 内核能力（`@matter/item`） | `assignment` 进内置 registry（第 12 个、顺序最后）；`version: 1`、单字段 `assignee` 无必填；`capabilities()` 含 `assignment`；attach/setFields/detach 与 `list({ capability: 'assignment', where: assignee eq ... })`；`item-kernel-spec` / subsystems 文档同步 |
| controller 单测（`@matter/bot-controller`） | `createBot` 创建 home（已有文件不覆盖，`AGENTS.md`/skills/）、重复 folder `bot/conflict`、非法字段 `bot/invalid`；`assign` 未挂则挂、已挂则 setFields、bot/item 不存在错误、请求带 `actor` 被剥离；`dispatch` 未指派 `bot/not-assigned`、活跃 Run `bot/run-active`、默认 `maxAttempts: 2`、instructions 越界 `bot/invalid`；`getRun`/查无返回 `null`、格式非法 `bot/run-not-found`；`listRuns` 分页；`events` 按 itemId/botId/runId/since 过滤；`BotRuntime` 用假 worker：成功推进 `todo/backlog→in_progress→done` 且 actor `bot:BOT-1`；升级 decision Item 默认 `todo`；首次失败→重试→成功（attempts=2、两个 sessionId、事件序列 `run/queued(1)→run/started(1)→run/failed(willRetry true)→run/queued(2)→run/started(2)→run/succeeded`）；重试耗尽→创建 decision（`actor bot:BOT-1`、`state open`、`sessionId` 为失败会话）+ `run/escalated`；升级创建失败停在 `failed` 且 `escalationError`；worker 提供 `worker/timeout`；无关错误码；DTO JSON round-trip、无 `unknown`、无 `actor` 入参；`bot/*` 7 码键集与 `RemoteErrorDetailsMap` 一致 |
| 契约与宿主装配 | `pnpm run generate:typert` 产出 `@matter/bot-controller` 五份 exports 并通过 `verify-package-exports`；`--dump-config` 断言 `matter-bot-controller` 行与 `typert-loader` 包列表；`new Context()` + `BotRemoteService` RPC 往返 |
| 前端单测（jsdom） | `bot-views` 投影（`toBotsViewModel`、`toExecutionViewModel`、`toItemTimelineViewModel` 同刻排序 `item → run → session`、`toRunEvidenceViewModel`）；`BotsPanel` 列表/选中/空/加载/错误与 390px 堆叠；`ExecutionPanel` 指派 Popover 选择、`派活` 调用与活跃 Run 禁用、轮询到终态停止、错误态；`TimelinePanel` bot actor 标签与事件摘要；`DetailAside` 四页签键盘循环与旧三页签兼容；`remote-client` `matterBots` 方法走 `POST /api/matterBots/<method>` 与错误透传；`mock-client` 种子 |
| 隔离宿主真机（L2，WP3） | `default-workspace/verification/M4/run-m4.mjs`：隔离 `HOME`/`DSH_HOME`/profile，overlay 挂 `@matter/item-controller/host` + `@matter/bot-controller/host` + 验证专用脚本化 LLM 适配器插件（`ctx.llm.registerAdapter(['matter-scripted'], ...)`），无外网、无模型凭据。场景 A 成功：`createBot`（`provider: 'matter-scripted', model: 'scripted'`）→ 创建 Item → `assign` → `dispatch` → 轮询 `getRun` 到 `succeeded`；断言 Item 状态 `todo → in_progress → done`、Item 事件 actor `bot:BOT-1`、Run 事件序列完整、`attempts = 1`、`sessionId = matter-RUN-1-1`、`summary` 与 `evidence` 非空、`session/events`（或 `sessionQuery.readSession`）可读到真实 DSH 会话事件（user 消息、assistant 消息、turn/step）；Timeline 三路合并投影含 item + run + session 条目。场景 B 重试：instructions 带 `[m4:fail-once]`，`maxAttempts: 2`；断言第 1 次失败后 Run 回 `queued`、第 2 次成功、`attempts = 2`、两个不同会话 `matter-RUN-2-1` / `matter-RUN-2-2` 均落盘、事件含两条 `run/started` 与 `run/failed(willRetry: true)`。场景 C 升级：`[m4:fail-always]` + `maxAttempts: 2`；断言 Run 终态 `escalated`、`escalationItemId` 指向新 decision Item、Needs-you 队列（`list decision.state eq open`）包含该 Item（`options ['retry','cancel']`、`recommended 'retry'`、`sessionId` = 最后失败会话、创建事件 actor `bot:BOT-1`）、`run/escalated` 事件存在；用 `matterItems/answer`（owner）回答 `retry` 后队列清空、历史队列 1 条。场景 D 伪造：所有请求夹带 `actor` 被剥离（assign/dispatch/createBot 事件的 actor 分别为 `user:owner` / `bot:BOT-1`），无任何非 bot 路径能产生 `bot:*` 事件；重启前宿主清理。证据：`transcript.json`（含脱敏 token/Cookie）、`session-records.json`（导出的会话事件摘要）、`timeline.json`（三路合并 Timeline）、`host-log.txt`、`wp-m4-output.txt`、`gates.txt` |
| 浏览器真机（WP4） | 同一隔离宿主挂 `@matter/ui-matter`（`pnpm run build:client`）；headless Chrome 经真实 UI 走：创建种子 Bot/Item/RPC 写入后打开 Item 详情「活动」页签 → 显示指派与派活 → 点「派活」→ 等终态显示已完成与证据折叠 → 看到 bot actor 的 Timeline 行；打开 Bots 主面板看到 Bot 与 Run 状态；升级场景下决策卡出现在 Needs-you 面板；390px 窄视口与明暗主题各检查；无 pageerror / console error / 外部网络请求；截取截图并用 `record-browser-gif` 录 GIF 附 PR，证据归档 `default-workspace/verification/M4/`（`README.md`、`record.json`、`screenshots/`、GIF 摘要） |

**「制造一次失败，确认重试与升级路径」的造法（已定）**：不在生产代码里放测试后门；验证 overlay 的脚本化 LLM 适配器只在隔离宿主存在，按 prompt 里的显式标记注入失败（`[m4:fail-once]` 第一次流以错误 `finish` 结束、第二次正常文本；`[m4:fail-always]` 每次错误 `finish`）。生产环境同样的失败来自真实模型/工具错误、超时或 worker 异常，走同一条 `run/failed` 路径。

## 13. 依赖与版本

调研结论（2027-01-01 只读核查，安装留待实现 PR）：

| 项 | 结论 |
|---|---|
| DSH 宿主 | `0.4.0-rc.1`（`cordis 4.3.0`、`dsh-typert-protocol 0.4.0-rc.1`）；关键服务来自 `dsh-base` 已挂行（`llm`、`session`、`session-data-persisted`、`session-persistence-jsonl`、`session-query-sqlite`、`agent`、`agent-loop`、`typert`、`typert-loader`、`typert-gateway`、`remote-access`）与 `dsh-web-app` 的 `session-controller`；不需要额外 DSH 包 |
| DSH agent/session 面 | 只经既有服务与结构化 slice 调用 `ctx.agents`、`ctx.sessions`、`ctx.sessionQuery`、`ctx.llm`；不 import 宿主实现包，不 fork DSH，不要求 DSH 新增 API |
| 新工作区包 | `@matter/bot`（`packages/bot/bot`，依赖 `@matter/item`）、`@matter/bot-controller`（`packages/api/bot-controller`，依赖 `@matter/bot`、`@matter/item`、`zod`，peer `cordis` / `dsh-typert-protocol`，dev `dsh-typert-generator` 0.3.0-rc.2 与根一致）；`@matter/ui-matter` 新增 workspace 依赖 `@matter/bot`（仅类型/纯函数） |
| Typert 生成 | `@matter/bot-controller` 复用根 `scripts/generate-typert.mjs`、包内转发脚本与 protocol shim；根 `tsconfig.host.json` 加 references/paths；`@matter/bot` 类型为纯 TS，无需自身 Typert 产物 |
| 第三方依赖 | 不新增浏览器第三方包（Bots 面板与活动页签复用既有 React / `ui-primitives`）；服务端不新增运行依赖（`@matter/bot` 只依赖 node 标准库与 `@matter/item`） |
| 验证专用插件 | 脚本化 LLM 适配器插件放在验证脚本目录的 `fixtures/`（隔离 profile 以相对路径 insert 或 symlink 挂载），不发布、不进生产包；不引入测试框架依赖（复用 node:test / vitest 与现有 `playwright-core` + 系统 `ffmpeg`） |

## 14. 交付物

| WP | 文件边界 | 验收点 |
|---|---|---|
| WP1 领域与能力 | `packages/item/item/src/capabilities.ts`（追加第 12 个 `assignment`）、`packages/item/item/tests/` 新用例；`packages/bot/bot/`（`package.json`、`tsconfig.json`、`src/{types,stores,memory,errors,bot-service,run-service,runtime,escalation}.ts`、`src/index.ts`、`tests/`）；`docs/design/item-kernel-spec.md` §6 与 `docs/subsystems/item.md` 同步 `assignment`；`packages/client/ui-matter/src/client/domain/mock-client.ts` 第 12 个 descriptor 与种子 | `assignment` capability 生效；`@matter/bot` 单测覆盖状态机、重试、升级、事件、端口；`pnpm run typecheck` 与包内测试绿；文档预算同步 |
| WP2 controller 与 DSH 适配 | `packages/api/bot-controller/`（`package.json` 五份 exports、`typert-protocol-shim.d.ts`、`scripts/generate-typert.mjs`、`src/{dto,errors,remote,host,worker,worker-dsh,worker-fake,runtime-host}.ts`、`src/index.ts`、`tests/`）；根 `tsconfig.host.json`；`packages/api/item-controller/scripts/m2a-host/assemble.mjs`（支持挂 bot-controller 的 `hostPatchYaml` 选项）；`scripts/doc-budgets.manifest.json`（新包文档若需要） | `matterBots` 8 方法 RPC 往返与错误码测试；`generate:typert` 产出 5 产物；隔离 `--dump-config` 两 controller 同时挂载；`DshBotWorker` 用假适配器/单元测试覆盖结果提取、超时、dispose；`@matter/bot/README` / `@matter/bot-controller/README` |
| WP3 隔离宿主真机（Node）与证据 | `default-workspace/verification/M4/run-m4.mjs`、`default-workspace/verification/M4/fixtures/scripted-llm.mjs`（验证专用 DSH 插件）+ `README.md`、`transcript.json`、`session-records.json`、`timeline.json`、`host-log.txt`、`wp-m4-output.txt`、`gates.txt`；`docs/cookbook/stage-verification.md` M4 小节补证据文件清单（如需要） | 场景 A 成功、B 重试、C 升级、D 防伪造全部通过；真实 DSH 会话事件可读；退出码 0；失败路径非 0（`--selftest` 可选）；证据脱敏 |
| WP4 最小 UI 与浏览器验证 | `packages/client/ui-matter/src/client/contract/index.ts`、`domain/remote-client.ts`、`domain/bot-views.ts`、`domain/index.ts`、`domain/decision-views.ts`（合并 run source）、`apply/index.ts`、`apply/locale.ts` + `locale/en.json` + `locale/zh.json`、`apply/views/BotsPanel.tsx`、`ExecutionPanel.tsx`、`TimelinePanel.tsx`、`BotGlyph.tsx` 及对应 CSS Modules、`DetailAside.tsx` / `DocumentDetailPage.tsx` 改造、`tests/` 新用例；`default-workspace/verification/M4/run-m4-browser.mjs`（或 `run-m4.mjs --browser`）与 `README.md`、`record.json`、`screenshots/`、GIF 摘要；`docs/cookbook/stage-verification.md` M4 记录；`docs/architecture.md` 已链接本规格、`scripts/doc-budgets.manifest.json` 已登记 | 四页签 + Bots 主面板组件测试与门禁（i18n / CSS / theme / responsive）；浏览器真机走通指派 / 派活 / 活动 / Bots 面板 / 升级决策；390px 与明暗主题检查；GIF 录制并附 PR；无 pageerror / console error / 外网请求 |

**文档（实现 PR 同步）**：本规格；`docs/design/item-kernel-spec.md` §6 与 `docs/subsystems/item.md` 加 `assignment`；`docs/subsystems/` 增加 bots 子系统页（类型与语义，路径待实现 PR 确定）；新包 README（`@matter/bot`、`@matter/bot-controller`）；`docs/architecture.md` 文档地图与包地图；`docs/cookbook/stage-verification.md` M4 小节证据；`scripts/doc-budgets.manifest.json` 对应上限。

## 15. 已定决策

| # | 决策 | 决定 |
|---|---|---|
| Q1 | Bot 实体归属 | Bot 是独立内核实体（`@matter/bot` + `BotStore` + `matterBots` Remote），不是 Item / capability；Item 只通过 `assignment.assignee` 与 `Run.itemId/botId` 关联 Bot |
| Q2 | 指派表达 | 新增内置 capability `assignment`（第 12 个），单字段 `assignee: string`（Bot id），无必填/派生/依赖；不改内核错误码与事件词表 |
| Q3 | 指派与派单 | 分开：`assign` 只改 `assignment.assignee`；`dispatch` 为已指派 Item 创建 `Run`，不接受 `botId`；同一 Item 同时只允许一个活跃 Run |
| Q4 | Run 状态机 | `queued → running → succeeded \| queued（重试）\| failed`，`failed → escalated`；`maxAttempts` 默认 2（1–5）；M4 无退避（`retryDelayMs` 默认 0）；进程内 FIFO 队列、`maxConcurrentRuns` 默认 1；不做跨进程恢复/取消 |
| Q5 | DSH 对接 | 每次尝试用 `ctx.agents.create` 开独立顶层会话（`sessionId = matter-<runId>-<attempt>`、`cwd = bot home`），`followup` + `whenIdle()` + `dispose()`；不用 `ctx.subagents` / `ctx.agentTeams` / `ctx.schedule` / 自定义工具；不自建 agent runtime |
| Q6 | Bot home 与记忆/技能 | home = `<botsRoot>/<folder>`（默认 `<home>/.dsh/matter/bots`），创建 `AGENTS.md` 与空 `skills/`；`SOUL.md` / `MEMORY.md` 仅保留文件约定不加载；Run 事件 + DSH 会话日志承担记忆账本 |
| Q7 | actor 与不可伪造 | 人类调用 actor 由 principal 推导（`user:owner`）；bot 写入仅由进程内 `BotRuntime` 依 `Run.botId` 派生 `bot:<id>` 写内核；RPC 无 `actor`/`botId` 可伪造；不开放 bot Peer，`resolveCaller` 的 bot 分支 M4 不可达 |
| Q8 | 失败重试与升级 | 失败尝试发 `run/failed`（`willRetry`）；未耗尽回 `queued` 重试；耗尽创建 `decision` Item（`options ['retry','cancel']`、`recommended 'retry'`、`sessionId` 指向失败会话、`actor bot:<id>`，无 `parentId`），Run 转 `escalated`；`answer` 不自动重派 |
| Q9 | Timeline / Evidence | 三路：Item 事件流（`matterItems/events` + SSE）+ Run 事件流（新 `matterBots/events`，独立 `seq`）+ DSH 会话事件（`session/events` / `sessionQuery`）；客户端合并投影，不建 Timeline / Evidence 表、不改内核事件词表、不写 DSH 自定义事件 |
| Q10 | RPC 与错误码 | 新命名空间 `matterBots` 8 方法（createBot / getBot / listBots / assign / dispatch / getRun / listRuns / events）；新增 7 个 `bot/*` 错误码；DTO JSON-safe 且不使用 `unknown`；不新增 SSE 路由与 Typert stream |
| Q11 | 验证形态 | 隔离宿主用验证专用脚本化 LLM 适配器（`ctx.llm.registerAdapter`）驱动真实 DSH agent + 真实持久化会话；不依赖外网/模型凭据；失败注入用 prompt 标记（`[m4:fail-once]` / `[m4:fail-always]`），生产代码无测试后门 |
| Q12 | M4 是否含 UI | 含最小 UI（WP4）：Item 详情第四页签「执行 / 活动」（指派、派活、合并 Timeline）+ 只读 Bots 主面板；不做 bot 聊天、记忆/技能编辑、会话回放 |
| Q13 | 实时刷新 | 复用既有 Item SSE（状态/指派实时到达）；Run 进度在详情页签打开且存在活跃 Run 时 1s 轮询 `getRun` + `events`，终态停止；不新增 SSE 通道 |
| Q14 | 存储 provider | M4 用内存 `MemoryBotStore` / `MemoryRunStore`（进程内单宿主）；SQLite provider 与重启恢复留后续期 |
| Q15 | v3 参照取舍 | 借鉴 bot 实体 + home/owner + 独立 run 会话 + 受控回写 + 隔离 fake 验证；丢弃 v3 的成员/频道/团队/多用户假设、PRJ/ISS 实体模型、13 表存储、自建租约/outbox/PAT 桥与模型工具 `dispatch_worker` |

## Dev Note

本节非权威。本规格写于 2027-01-01，依据当日只读核查的 DSH `0.4.0-rc.1` 类型与 README、v3 `plugins/dsh-bots` 源码、v4 M2a/M2b/M3b 规格与现有包；脚本化 LLM 适配器路径为只读推断，WP3 首次实测。若 WP2 核对发现 `AgentCancelCause` 或 `whenIdle` 行为与推断不符，以实际类型为准修正本规格对应行；开放问题（多轮 bot 会话、持久化队列、定时触发、bot 直连 RPC 的 Peer 与权限、证据快照）留给后续期。
