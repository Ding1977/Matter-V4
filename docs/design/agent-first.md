# Matter 定位：agent 工作台 + 人的决策台

- 来源：2026-12-31 内部讨论记录：「我说出一个想法，例如我要建一家店。剩下的都是 bots 使用项目管理的方法 · 用 Matter 进行拆解、管理、协调、监督。如果到现场施工，可以接入另外的系统——可以是传统的人类手工人，也可以是机器人。或者我要开发一个新产品，也是通过 Matter 进行，然后对接到生产的物理空间。这就是我说的**数字和物理的连接**。」
- 前提（讨论中反复校正）：**Matter 不是 Linear / GitHub 那样的项目管理系统**；那套是「人给人排活、人向人汇报」。Matter 的前提是 **agent / bot 在里面干活，人退出流程，只做判断和决策**。
- 用法：这是 Matter 的**目标形态**；`memory/matter-prj-iss-boundary.md`（Linear/PMBOK 对照）只作**外部参照**，不是 Matter 的目标模型。

## 0. 一句话

**Matter = agent 工作台 + 人的决策台。** 人说出想法/意图；bots 在 Matter 里把它拆解、管理、协调、监督；需要判断的地方升级到人，人只拍板；执行可以落到数字世界，也可以落到物理世界（人、机器、第三方系统）。

## 0.1 原理不变，形式变了

> 「agent 时代，项目管理的形式和理论也是要发生变化的，不能再用旧的理论了。但**原理不变**，只是管理的过程中变成了**黑盒**，交给 bots 了。项目和任务（items）都是**对未来预期的收敛过程**。人脑、AI 都是对未来做预判。但是项目管理的原理不变，领域不变，只是形式上发生了变化，**人类退出项目管理的过程**。」

**拆开说**：

| 不变（原理 · 领域） | 变（形式 · 过程） |
|---|---|
| 项目管理的原理：目标 → 拆解 → 计划 → 执行 → 监督 → 纠偏 → 验收 | 不再靠人填表、排甘特、改状态；过程对人是**黑盒**，由 bots 跑 |
| 领域：范围 / 时间 / 成本 / 质量 / 风险 / 相关方… 这些维度仍在 | 承载形式从「文档+会议+看板」变成「bots 在 Matter 里干」 |
| **本质：项目和任务（items）都是「对未来预期的收敛过程」**——把不确定的预期一步步收成确定的交付 | 人脑和 AI 都在做「对未来的预判」，只是预判的执行者从人变成 bot |
| 人的判断仍然在关键点 | **人退出过程**：不做日常管理动作，只在判断/决策处出现 |

**一句话**：**原理和领域不变，过程黑盒化、执行者换成 bots、人退出过程只做判断。**

**这条对 Matter 的要求**：
- Item 的本质是「一次预期的收敛」——它记录的不是静态计划，而是**预期如何一步步被验证、修正、收敛**（Timeline/证据/决策）。
- 系统要能**包住这个收敛过程**（agent 在里面试错、重排、升级），而不是要求人先把一切写死。
- 对外（人）只暴露：**我需要你判断的**，以及**已经收敛成什么**。

## 1. 角色：谁在做什么

| 角色 | 干什么 | 在哪 |
|---|---|---|
| **人（负责人 / owner）** | 提想法/意图；**只做判断和决策**（选方案、批准、回答、要不要做） | 决策队列（Needs you / Decision） |
| **agent / bot** | 拆解、排期、派活、协调、监督、汇报；状态/进度/证据都自己写 | Item / Timeline |
| **执行体** | 一个 worker、一个人工、一台机器人、一个外部系统（现场施工/工厂） | 被派单的对象 |

**人类退出流程**：人不维护状态、不预先分粒度（项目还是工单）、不跑流程；流程（阶段/里程碑/复核）是能力插件，能挂能摘。

## 2. 一条完整的流（例：开店）

```
「我要开一家店」                           ① 人：一个意图（不写工单）
        │
   bot 接住 → 拆成目标/约束/里程碑/工作项       ② bot：拆解（用 Matter）
        │
   需要拍板：选址 / 预算 / 品牌 / 工期        ③ 人：只做判断（Decision）
        │
   bot 分派、协调、监督（workers、分包、机器人）  ④ 执行（数字 + 物理）
        │
   证据回写：合同、图纸、现场照片、验收         ⑤ Timeline/证据
        │
   偏差 → 自动重排/升级给人；完成 → 人验收       ⑥ 人只在例外时出现
```

新产品开发同理：想法 → bot 拆解/管理/协调/监督 → 设计/代码（数字）→ 打样/试产/量产（物理）→ 交付。

## 3. 核心原子

| 原子 | 是什么 | 谁用 |
|---|---|---|
| **Intent（想法/意图）** | 人说的那一句话：要开一家店、要做一个新产品 | 人 |
| **Work item（Item）** | 一件 agent 能接手、推进、交付的工作；**唯一可变形的对象** | bot |
| **Decision（判断/决策）** | 需要人拍的事：选择、批准、回答、要不要做 | **人**——人进入 Matter 的唯一入口 |
| **Capability（能力插件）** | 挂在 Item 上的能力：`children`、`cycle`、`phase`、`milestone`、`acceptance`、`progress`、`health`… | bot/系统按需增删 |
| **Evidence / Timeline** | agent 干了什么、凭什么、结果如何（todo/活动/评论/报告） | 人用来建立信任、事后复盘 |

**Item 不是「项目管理系统的一条记录」，而是「agent 能接手的最小工作单元」。**

## 4. PRJ / ISS 是同一个 Item 的两种形状

- 不再固定为「两种实体」：**一个 Item，能力插件决定它像什么**。
  - 什么都不挂 → 普通任务（像 ISS）
  - 挂 `children` / `cycle` / `milestone` / `progress` → 像项目（当 PRJ 看）
  - 挂 `phase` → 有阶段；挂 `acceptance` → 有验收标准
- **相互转化 = 加/减能力**，不搬数据：agent 干着发现「得拆成几件」→ 加 `children`，它就成了 PRJ 形状；发现「其实就一件事」→ 摘掉子项，回到 ISS 形状。**身份（id）不变，链接不断。**
- 最终用户看到的**不是 PRJ/ISS 两个菜单**，而是一个 **Item**（可按 capability 筛选/分组，例如「带 cycle 的 Item」= 当项目看）。

```
Item（agent 可接手的最小工作单元）
  ├─ capability: children        → 拆成子项（= 子 ISS / 子项目形状）
  ├─ capability: cycle           → 时间盒（可当项目看）
  ├─ capability: phase           → 阶段（时间段）
  ├─ capability: milestone       → 里程碑（时间点）
  ├─ capability: acceptance      → 验收标准
  ├─ capability: progress/health → 进度/健康度
  └─ capability: ...             → 插件，能挂能摘、可组合
```

## 5. 人机界面只有一样：决策队列

人打开 Matter，看到的不是看板、不是甘特图（那些是可选视图/插件），而是 **「需要你判断的事」**：

- `decision`：A/B 选哪个、预算批不批
- `question`：要一个回答
- `approval`：要授权（下订单、发合同、付款、对外发布）
- （类似 Orca 的 **Needs you**：一张卡、几个选项、一句回答）

越过了「人做决策」这一步的，默认都不该出现给人。

## 6. 数字 ↔ 物理的连接

- **数字侧**：设计/代码/文档/计划——bot 在 Matter 里做，Timeline/证据自动留痕。
- **物理侧**：现场施工、人工、机器人、工厂、供应商——Matter 不直接干活，**派单给「外部执行体」并收回证据**：
  - 传统人工：派工单/合同/验收单
  - 机器人/设备：任务下发 + 状态/遥测回传
  - 第三方系统：集成/接口（采购、施工管理、物流…）
- **Matter 的职责 = 把物理世界的事件接回 Timeline/EVIDENCE，变成可监督、可判断的信息。** 这就是「数字和物理的连接」。
- 一个执行体就是**一个 Item 的被派对象**（worker / human / robot / system），接口不同、模型统一。

## 7. 对 Matter 产品的含义（与现状的差距，粗列）

| 现在（偏项目管理） | 目标（agent 优先） |
|---|---|
| PRJ / ISS 两种实体，边界靠人判断 | 一个 Item + capability 插件；PRJ/ISS 是形状 |
| 人看板/甘特、人改状态、人写更新 | 人只看决策队列；状态/进度由 bot 写 |
| 字段写死（lead、日期、进度…） | 能力插件按需挂：cycle/phase/milestone/acceptance/progress |
| 状态机/验收靠人守 | bot 自检 + 证据；例外升级到人 |
| 文档/审批是孤立页面 | 决策（decision）是一等对象，接在 Timeline 上 |

**不改的**：Matter 是唯一业务真相；Orca 是执行/调度宿主；不复制数据。

## 8. 下一步（待决策后推进）

## 9. 呈现层：文档 = Item 之上的呈现

讨论中的表述：**「文档是 item 之上的一种呈现。就是列表和详情。列表分为多种视图——列表、表格、看板、进度、日历、卡片、地图。详情是文档，可以和这些数据表相互嵌套。还有一个核心就是 bots。」**

### 9.1 两种呈现

| 呈现 | 是什么 | 形态 |
|---|---|---|
| **列表（List）** | 一堆 Item 的**视图**：换一种「看 item 的方式」 | 列表 / 表格 / 看板 / 进度 / 日历 / 卡片 / 地图（7 种视图，都是同一批 Item 的不同投影） |
| **详情（Detail）= 文档** | 一个 Item 的**页面**：它的正文/描述/验收/证据，写起来像 Notion / Craft | **文档就是详情**；能嵌数据表（被嵌的是另一个视图的 Item 集合） |

**所以文档不是内核里的另一种实体**——它是**Item 的呈现层**：同一个 Item，在列表里是一行/一张卡，点开是文档。文档里的「数据库/表」= 嵌套的 Item 视图（view of items），双向可嵌：文档嵌视图、视图里某条打开就是文档。

### 9.2 第三个核心：bots

讨论中强调「**还有一个核心就是 bots**」。即 Matter V4 的内核是 **三件**，不是两件：

1. **Item**（唯一实体）
2. **呈现层**（列表视图 + 文档详情，支持嵌套）
3. **Bots**（agent/bot —— 在里面干活、拆解、管理、协调、监督；人退出过程）

（加上前面定过的「决策队列 / Needs you」是人机接口、「数字↔物理」是执行体接入；呈现层与 bots 是这次确定下来的两个内核。）

### 9.3 视图清单（7 种）

`list`（列表）· `table`（表格）· `board`（看板）· `progress`（进度/甘特）· `calendar`（日历）· `card`（卡片）· `map`（地图）

- 都是**同一个 Item 集合的投影**，不是不同的数据；一份 Item 数据 → 任意视图。
- 每种视图可保存、可分享、可嵌进文档；分组的依据（字段/能力）按插件来。
- `map` 依赖位置能力（geo 字段），`progress` 依赖时间/依赖能力——视图本身也可以当插件。


1. 把这份定位给团队（vela/iris 等）作为 Matter 产品方向；
2. 列 **capability 插件清单**（首批：children / cycle / phase / milestone / acceptance / progress）；
3. 列 **Decision 对象**最小定义（谁提、选项、推荐、回答、超时、升级链）；
4. 列 **外部执行体接入**模型（人/机器人/系统同一接口：派单 → 状态 → 证据）；
5. 以上先出规格文档过目，再派 worker。


---

## 10. 底座选型：DSH

结论：**平台不能自己写；三个开源基座候选——Orca、DSH、OpenCode；选 DSH 做底。** 并且：**执行调度层也一起在 DSH 上开发**——参考 Orca 的 bots 设计，做 **Matter 自己的 bots**。

### 10.1 三家对比（事实核查 2026-12-31）

| | Orca | DSH | OpenCode |
|---|---|---|---|
| 许可证 | MIT（Lovecast Inc.） | MIT（DeepSeek） | MIT（opencode） |
| 体量 | ~3.1G | ~3.4G | ~815M |
| 技术栈 | Electron + TypeScript（pnpm） | Electron + TS（pnpm，多 workspace：apps/* packages/*/* vendor/*） | Bun + TS |
| 扩展模型 | 有（plugins/contributions：taskSources/connections/sidebarCards…）——**围绕自身产品** | **成熟插件体系**：Cordis 微内核 + profile/bundle/patch 组合 + plugin-manager（装/卸/启停/版本兼容/准入/回滚/HMR） | 有 plugin，但主要是给 coding agent 自己加工具/技能 |
| 定位 | 执行/调度宿主（workers、worktree、bots、automation） | 会话/agent 运行时（会话引擎、agent、工具、skill、profile） | coding agent 运行时（CLI/server） |

**结论：选 DSH。** 理由：
1. DSH 现成就是「**微内核 + 一堆插件**」——Cordis ctx（服务注册/注入/生命周期）+ profile/bundle/patch 组合 + plugin-manager 一整套；Matter V4 要的「平台 + 一堆插件」直接就是它，不用自己写。
2. **Matter 本来就长在 DSH 上**（dsh-bots / dsh-mail / dsh-calendar / ui-matter… 全是 DSH 插件），**bots 那条线零改动**。
3. DSH 的 **UI 也是插件**（client ui-* 包 + extension/slot）——正好承接「列表/表格/看板/进度/日历/卡片/地图」这些视图插件。
4. 同源代码在本机、MIT、有现成的 todo/timeline/context/skill 等。

**Orca**：不当底座，**降级为「一个可以被派单的执行体」**（worker/worktree 那类），能帮上忙就用，不再是平台也不是必需。 **OpenCode**：只是被支持的 agent 运行时之一，不当平台（没有平台+插件+UI 扩展那套底座）。

### 10.2 执行调度层：Matter 自己的 bots（参考 Orca bots）

**不借用 Orca 当调度器，而是在 DSH 上做 Matter-Bots。** Orca src/main/bots/ 里值得抄的设计（扫过）：
- **core**（bot-controller / bot-home-allocation / profile-state-root）：bot 实体——身份、owner、home、状态。
- **chats / chat-tree / runs**：会话与一次 run。
- **items**（items / item_links / item_events 三张表）：**Items**——needs-you / waiting / done，带事件流与链接（dispatch/pr/url/file）。
- **work / dispatch / worker**（orchestration）：派工 → worker → worktree → 结果回写。
- **automations / groups / team-share / access / requests / permission-mode / skills / soul-memory / connectors / tools / look-around**。

**可抄的要点**：
1. **bot 是实体 + 有 home/owner**（不是「一个 agent 进程」）：身份、记忆（SOUL/MEMORY/skills）、会话、items。
2. **bot 三条线**：**聊天**（人/别的 bot）· **items**（要交回 owner 的事）· **dispatch/worker**（派出去干的活）。
3. **item 有自己的事件流 + 链接**——协调层的账本。
4. **一切可观察**：change-notices、runs/chat-tree（可回放）、access/requests。
5. **调度 = 派单 → worker → worktree**：worker 独立会话/工作区，跑完写回结果。

**Matter-Bots 的三层（在 DSH 上）**：
1. **Bot（实体）**：身份、SOUL/MEMORY/skills（**复用 DSH 的 skills/context**）、home、owner。
2. **会话**：**直接用 DSH 的会话引擎**（不自己写）——bot chat 就是一个 DSH session。
3. **调度**：**dispatch/assign**（把 Item 派给 bot/worker/人/机器人——统一「执行体」接口）→ **run/worker**（DSH agent 跑，自带 run/step/todo/timeline）→ **回写**（结果/证据/状态写回 Item 的 Timeline——Matter 自己的账）。

**不必抄的**：Orca 的 UI / connectors / groups / team-share（它产品形态的），Matter 只要「bot 能跑、能派、能回写」。

### 10.3 分层图

```
┌──────────────────────────────────────────────────────────────────────────────┐
│  人（负责人）—— 只做判断 / 决策                                                    │
│      ├─ 说一个意图（Intent）：「我要开一家店」「我要做一个新产品」             │
│      └─ 决策队列（Needs you）——唯一的人机入口                                  │
└──────────────────────────────────────────────────────────────────────────────┘
                                   ▲ 只暴露：需要判断的 / 已经收敛成什么的
┌──────────────────────────────────────────────────────────────────────────────┐
│  Matter V4 · 业务内核（唯一业务真相）                                          │
│   ┌──────────────────────────────────────────────────────────────────────┐   │
│   │ Item（唯一实体）—— agent 能接手的最小工作单元                          │   │
│   │   · 能力插件（可挂可摘）：children / cycle / phase / milestone /        │   │
│   │     acceptance / progress / health / decision / evidence / geo…       │   │
│   │   · PRJ / ISS / 子项 = 同一种 Item 挂不同能力后的形状（可互转，不搬数据） │   │
│   └──────────────────────────────────────────────────────────────────────┘   │
│   ┌───────────────────────┐   ┌──────────────────────────────────────────┐   │
│   │ 呈现层（Item 之上）    │   │ Decision 决策队列（人机接口）              │   │
│   │  · 列表 = 7 种视图：   │   │  decision / question / approval            │   │
│   │    列表 表格 看板 进度 │   │  一张卡 → 选项 → 一句回答                   │   │
│   │    日历 卡片 地图      │   └──────────────────────────────────────────┘   │
│   │  · 详情 = 文档         │                                              │   │
│   │    （Notion/Craft 手感）│                                              │   │
│   │  · 文档 ↔ 数据表 互相嵌套（嵌的是 Item 视图的引用，不是拷贝）          │   │
│   └───────────────────────┘                                              │   │
│   ┌──────────────────────────────────────────────────────────────────────┐   │
│   │ Timeline / Evidence —— 预期如何被验证、修正、收敛（activity、todo、    │   │
│   │   评论、worker 报告、决策记录）                                        │   │
│   └──────────────────────────────────────────────────────────────────────┘   │
└──────────────────────────────────────────────────────────────────────────────┘
                                   ▲  ▲
┌──────────────────────────────────────────────────────┐ ┌──────────────────────┐
│  Matter-Bots（在 DSH 上自研，参考 Orca bots）          │ │ 外部执行体（统一接口）│
│   · Bot 实体：身份 / owner / home / SOUL·MEMORY·skills │ │  派单 → 状态 → 证据   │
│   · 会话：用 DSH 会话引擎（bot chat = DSH session）    │ │  · worker（执行代理）  │
│   · 调度：dispatch → run/worker → 回写 Timeline        │ │  · 人（手工/现场）     │
│   · automations / 权限 / 可观察（runs、notices）        │ │  · 机器人 / 设备      │
│   干什么：拆解、管理、协调、监督（过程黑盒）             │ │  · 第三方系统/工厂     │
└──────────────────────────────────────────────────────┘ └──────────────────────┘
                                   ▲
┌──────────────────────────────────────────────────────────────────────────────┐
│  底座 DSH（Cordis 微内核，MIT）                                                │
│   · ctx 服务注册/注入/生命周期 · profile / bundle / patch 组合                 │
│   · plugin-manager（装/卸/启停/版本兼容/准入/回滚/HMR）                        │
│   · 会话引擎 / agent / 工具 / skill / context / 权限（本机代码）               │
│   · UI 也是插件（ui-* + extension/slot）                                       │
└──────────────────────────────────────────────────────────────────────────────┘
                                   ▲
┌──────────────────────────────────────────────────────────────────────────────┐
│  可选执行体：Orca（worker/worktree 等）· OpenCode（agent 运行时）—— 被调，不做平台 │
└──────────────────────────────────────────────────────────────────────────────┘
```

**读法**：人只碰最上面一层（意图 + 决策队列）；Matter 内核是业务真相（Item + 呈现 + 决策 + Timeline）；Matter-Bots 在 DSH 底座上跑，把活派给外部执行体（worker / 人 / 机器人 / 系统），把证据写回 Timeline——**数字和物理的连接就在「外部执行体」这一层**。


---

## 11. 开发形态：插件，不 fork

- **底座 DSH 是插件体系**（Cordis 微内核 + profile/bundle/patch + plugin-manager），Matter V4 走**插件开发**，**不 fork DSH**。
- **客户端**：DSH 的 client 端有 slot 机制（`ui-slots`：single / list / keyed / chain / hoc，`ctx.slots.register`）。
  - 现成的 `@matter/ui-matter` 已经在用：`sidebar.rail.list`（左侧竖栏入口）、`sidebar.panellist`（侧栏面板）、`sidebar.right.pane.tab` / `sidebar.right.tab.guide.entry`（右栏页签）、`main`（主区整页，多 domain：issues/projects/docs）。
  - 7 种视图（列表/表格/看板/进度/日历/卡片/地图）就是往 `main` 槽注册的 client 插件；文档详情同理。
- **主机端**：`@matter/*` 的 controller/remote、`@matter/dsh-bots`、dsh-mail、dsh-calendar 全是 DSH 插件（`cordis.patch.yml` 里 insert 一行）。v3 已有 25 个包用 Cordis、90 个包依赖 `@deepseek-ai/*`。
- **什么时候才考虑 fork**：① 要改 DSH 核心行为（会话引擎/权限/账户/更新）；② 要改它的 UI 骨架；③ 要脱离 DSH 独立发布。**三样都不是现在的需求。**
- **要盯的点**：若 v4 需要 DSH **没有的新槽位**（如全屏页面、文档块渲染位），**先给 DSH 提 PR 加槽**（MIT、小改），而不是 fork。

## 12. bots 与 agent runtime 的分层（Orca 实证 + Matter 照搬）

**结论：Orca 的 bot runtime 不是 agent runtime，它只是坐在 agent runtime 上的一层「编排/常驻层」。Matter 也不用造第二套 agent runtime。**

### 12.1 Orca 实际怎么分（源码）

| 层 | 在哪 | 干什么 |
|---|---|---|
| **agent runtime（通用引擎）** | `src/main/native-chat/agent-session-wire/`（结构化会话 host、agent-session-journal、agent-session-timeline）、`runtime/session-*`（construction/graph/lifecycle）、`providers/*`（local-pty、ssh、fs、git…）、`agent-launch/*`、各 provider（codex/claude/opencode/pi/command-code/hermes/dsh） | 模型、工具、会话、跑起来 |
| **bots（业务层，不是 runtime）** | `src/main/bots/core`（bot 实体：身份/owner/home/设置）、`chats`（bot chat → `startBotSession` / `botSessionAgent` / `getStructuredAgentSessionHost`）、`runs`（后台 run：`bot-automation-sessions`、`bot-background-completion-wakeup`，也是用 agent-session-wire 开/发 session）、`turns`（preamble/read-for/resume）、`items`（给 owner 的卡，独立 SQLite） | 谁、给谁、派什么、记什么 |
| **bot runtime（编排/常驻层）** | `bot-controller` + `bot-run-*`（后台运行/唤醒/自动化）+ `chat-tree`（会话树）+ `work`（worker 派单） | 谁醒着、谁在等、谁该被唤醒 |

**bot 要干活时，借 agent runtime 起一个 session / 发一条消息 / 拿状态——不自己跑模型。**

### 12.2 DSH 的会话层已有（不用改引擎）

DSH 的会话/agent 层是现成几个服务：
- `ctx.agents`（agent-loop）：agent 实例，`followup(msg)`（排队）/ `steer(msg)`（插话）；
- `ctx.sessions`（session-store）：创建 / append / 读 / fork / flush，`session/event` 事件、sessionProjections、plugin 记录；
- `ctx.subagents`：派子 agent（spawn / fork / dsh-sdk / codex / claude-code…）；
- `@deepseek-ai/dsh-agent-team`：多 agent 共享任务板（durable task board、CAS 任务所有权、成员发现/联系）；
- `ctx.schedule`：定时/事件触发；`worktrees`；`tools`；`skills`；`credentials`；`sessionProjections`。

**v3 的 dsh-bots 已经踩在这些服务上**：`REQUIRED_SERVICES = ['storageDomain','tools','systemPrompt','agents','sessions','sessionProjections','agentPresets']`；`home-session.ts` 用 `sessions.get/createSession`；`wake.ts` 用 `agent.followup/steer` + `sessions.flush`。

### 12.3 Matter-Bots 写什么、用什么

| 事 | 谁给 |
|---|---|
| bot 的会话（Home Chat / 独立 chat） | `ctx.sessions` / `ctx.agents`（现成） |
| 派活给子 agent / worker | `ctx.subagents`（现成） |
| 多 agent 协作、共享任务板、认领 | `@deepseek-ai/dsh-agent-team`（现成） |
| 定时/事件唤醒 | `ctx.schedule`（现成） |
| 状态投影（谁在跑、哪一步） | `sessionProjections`（现成） |
| **bot 实体（身份、owner、home、SOUL/MEMORY/skills）** | **自己写** |
| **Item 的 dispatch/assign → 统一「执行体」** | **自己写** |
| **run 的结果写回 Item 的 Timeline / 证据** | **自己写** |
| **决策队列 / Needs you** | **自己写** |

**只有三件事才会动到会话引擎**：① 会话身份/归属绑到 Matter 的 Item（先试 sessionProjections/plugin 记录/header metadata 挂上去）；② bot 跨 session 的状态（SOUL/MEMORY 之外——先看 DSH 的 skills/context/memory 够不够）；③ 改 agent loop 语义本身（大改，不属于 bot 层）。

### 12.4 一句话

**Matter-Bots = DSH agent runtime 之上的一层编排**：bot 实体 + dispatch/assign + 回写 Timeline + 决策队列；**借 DSH 的 session 干活，不自己跑模型。** 与 Orca 的分法同构——Orca `bots` : `agent-session-wire` ＝ Matter-Bots : DSH `agents/sessions/subagents`。


