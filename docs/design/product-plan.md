# Matter V4 产品规划

## Summary

Matter V4 是 **agent 工作台 + 人的决策台**：Dylan 提出一个想法，bots 用项目管理的方法把想法拆解、管理、协调、监督，需要判断的地方升级给人，人只做决策。本规划定义 V4 做什么、不做什么、按什么顺序交付。V4 的代码全部新写，v3 只作参考；v3 的 PRJ/ISS 数据模型与测试数据都不迁移。

## 1. 定位

- **人**：只在两处出现——说出想法/意图；对需要判断的事做决策。
- **bots**：拆解、排期、派活、协调、监督、汇报；状态、进度、证据由它们写。
- **Matter**：业务真相 + 呈现层 + 决策队列。
- 数字与物理的连接：物理侧（人工、机器人、第三方系统）作为外部执行体，Matter 派单并收回证据。

原理和领域不变（范围、时间、成本、质量、风险、相关方），变的是过程：过程对人是黑盒，执行者是 bots，人退出过程。

## 2. 用户与场景

| 场景 | 人做什么 | bots 做什么 |
|---|---|---|
| 开一家店 | 说出想法；拍板选址、预算、品牌、工期 | 拆解、找位置、比价、排期、盯进度、收现场证据 |
| 开发一个新产品 | 说出想法；拍板方向 | 拆解需求、设计、实现、测试、对接生产 |
| 处理一件日常事 | 一句话交代 | 拆解、执行、回报 |

## 3. 核心概念

| 概念 | 是什么 | 谁来用 |
|---|---|---|
| Intent（意图） | 人的一句话：要做什么 | 人 |
| Item | 唯一实体：agent 能接手的最小工作单元；**唯一可变形的对象** | bot |
| Capability（能力插件） | 挂在 Item 上的能力：children / cycle / phase / milestone / acceptance / progress / health / … | 系统按需增删 |
| 呈现 | 列表（7 种视图）+ 详情（文档）；文档与数据表互相嵌套 | 人/agent |
| Decision | 需要人拍的事（选择、批准、回答）；人进入 Matter 的唯一入口 | 人 |
| Timeline / Evidence | bot 干了什么、凭什么、结果如何 | 人建立信任、复盘 |
| Bot | 干活的 agent 实体（身份、home、owner、记忆、技能） | 系统 |
| 外部执行体 | 被派单的对象：worker / 人 / 机器人 / 第三方系统 | 系统 |

**PRJ / ISS 不是两种实体**：同一个 Item 挂不同 capability 后的两种形状——挂 children / cycle / milestone / progress 就是项目形状；什么都不挂就是普通任务。互转 = 加/摘能力，id 不变、链接不断。

**状态分层**：Item 的 `status` 只表达生命周期（backlog / todo / in_progress / in_review / done / canceled / duplicate，新建默认 `todo`）；业务状态（等谁拍板、卡在哪）由 capability 字段承载（如 `decision.state`），内核不预留。

## 4. 内核与插件

**内核（不可摘）**：Item；呈现层（7 种视图 + 文档）；Decision 队列；Timeline / Evidence；Bot（实体 + 调度）。

**插件（可插拔）**：capability（children / cycle / phase / milestone / acceptance / progress / health / geo…）、团队、权限、评论、通知、外部执行体接入、集成（GitHub / Linear / 日历 / 邮件）、视图（按需增加）。

**底座**：DSH（Cordis 微内核，MIT）；Matter V4 是 DSH 插件，不 fork。

## 5. 范围

**做**：Item 内核与 capability 机制；事件流与 Timeline / Evidence 最小模型；Decision 队列（decision / question / approval）；7 种视图 + 文档详情（分两批交付）；Matter-Bots（bot 实体 + dispatch/assign + 回写 Timeline）；外部执行体接口（派单 → 状态 → 证据）；团队/权限等插件。

**不做**：v3 的 PRJ/ISS/文档三实体旧模型；移植 v3 的界面与 bots 代码；自建平台；fork DSH；迁移 v3 测试数据。

## 6. 分期与验收

| 期 | 交付 | 可验收的 Done | 真机验证 |
|---|---|---|---|
| M0 · 清基线 | 删除 v3 专属门禁与 v3 路径接线；修 CI；依赖包语料的聚合暂不进 CI | `typecheck`、`check:docs`、`doc-sync`、`hygiene`、`gate:tests`、三个 fixture 聚合与 CI 全绿 | 干净 clone 跑通九个聚合 |
| M1 · 内核 | Item 内核 + capability 机制 + 事件流 + 6 个内置 capability + 终端脚本入口 + 子系统页；并行交付客户端外壳骨架与三视图 mock 原型 | 脚本能创建 Item、挂/摘 capability、打印形状与派生进度；前后端门禁与类型检查绿 | `demo:item` 输出 + 契约序列化测试；前端仅门禁与单测 |
| M2a · 远程契约层 | 最小 DSH Web 宿主；`@matter/item-controller`：DTO、Typert 契约、SSE 事件流、错误映射、`actor` 推导 | 客户端经远程契约读写 Item；SSE 断线重放不重不漏；错误 `code` 与 `details` 可见；`actor` 不可伪造 | 两端日志 + 重放记录 + remote 适配与三视图投影 |
| M2b · 决策与时间线 | Decision 队列（decision / question / approval）+ Timeline / Evidence 最小模型 | 人只看决策队列就能拍板；每个决策与状态变更可回溯到 actor 与证据 | 隔离宿主 Node 真机（`run-m2b.mjs`）：三条决策 → 队列 → 回答 → 历史 → Timeline / Evidence 投影；浏览器渲染归 M3a |
| M3a · 呈现 | 列表 / 表格 / 看板 + 文档详情（文档嵌视图） | 同一批 Item 可切换三种视图；文档里嵌视图 | 录屏 GIF |
| M3b · 呈现 | 进度 / 日历 / 卡片 / 地图 | 依赖关系与 geo 能力就位后，同一批 Item 可切换全部七种视图 | 录屏 GIF |
| M4 · bots | Bot 实体 + dispatch/assign + 回写 Timeline | 一个 bot 能接活、推进、写回证据 | 隔离宿主 Node 真机（`run-m4.mjs`）+ 浏览器录屏 GIF（`run-m4-browser.mjs`）：Bots 面板、活动页签、重试 / 升级决策、390px 与明暗主题 |
| M5 · 外部 | 外部执行体接口 + 一次真实场景验证 | 一个 Item 能派给外部执行体并收回证据 | 隔离宿主 Node 真机（`run-m5.mjs` + `fake-external-system.mjs`）：派单 → 真实 HTTP 回执 → 证据与四源 Timeline；前端 jsdom 单测覆盖只读呈现（无浏览器验证） |
| M6 · 插件化 | 团队、权限、评论、通知、集成成为插件 | 可挂可摘而不影响内核 | 隔离宿主 Node 真机（`run-m6.mjs`）：`dsh plugin --profile m6` 离线挂摘五插件，四阶段内核场景 A 与基线指纹逐字段相等；含团队 / 权限 / 评论 / 通知 / 集成 / M5 回调与停用 |
| M7 · 七态与列表视图 | 七态状态模型（默认 `todo`）；列表视图重做（新建、行内改状态 / 标题、折叠持久化、搜索 / 筛选 / 排序 / 显示属性 / 紧凑、刷新、三态） | 七态内核与下游适配；列表交互走真实 RPC；无 pageerror / console error | 隔离宿主浏览器真机（`run-m7-browser.mjs`）+ 录屏 GIF；见 [M7 规格](m7-list-view-spec.md) |

M1 的实施拆解见 [M1 实施计划](m1-kernel-plan.md)；每期的验证步骤与证据要求见[阶段真机验证](../cookbook/stage-verification.md)；客户端架构见[前端规划](frontend-plan.md)。

## 7. 不做什么

- 不把 Matter 做成 Linear / GitHub 那样的项目管理系统（那是给人排活、人向人汇报）。
- 不把「阶段/里程碑/周期」写死为内核字段——它们是 capability 插件。
- 不让「人」维护状态、预先分粒度、跑流程；流程是能挂能摘的插件。
- 不做第二套 agent runtime：bot 借 DSH 的 agents / sessions / subagents 干活。
- 不移植 v3 的界面与 bots 代码：v3 的三实体假设会随代码一起带进 v4。

## 8. 风险与对策

| 风险 | 对策 |
|---|---|
| DSH 版本漂移：本机底座是 0.4.0-alpha.1，门禁调研基线是 0.2.3-alpha.4 | 钉住 0.4.x；升级前先跑一次挂载面验证 |
| DSH 单占位槽位冲突：v3 曾为此 fork 侧栏 | 先给 DSH 提 PR 加槽；等待期间改设计绕开，不 fork |
| 视图先于能力：进度与地图依赖尚不存在的能力 | 进度 / 日历 / 地图排在依赖关系与 geo 能力之后（M3b） |
| 包门禁在无包时全红 | M0 让无包状态显式跳过 |
| 业务包没有覆盖率门禁 | M1 起为业务包接上 per-file 100% 覆盖 |
| 核心假设未验证：人只拍板 | M2 用端到端切片验证，不等 bots |
| 权限与审计空白 | M6 之前不做多用户；写入与决策都记 actor |

## 9. 待拍板

1. **文档编辑器**：自研 vs 复用 DSH 现成的块编辑器。
2. **外部执行体的第一条通路**：worker（DSH subagent）先行，还是人工/第三方系统先行。
3. **Timeline / Evidence 的最小边界**：M2 只做活动流与证据引用，还是同时做不可变审计。
4. **权限何时引入**：M6 之前是否需要单用户之外的写权限区分。

## Dev Note

本节非权威。M0–M6 的阶段划分来自 2026-12-31 的规划评审；分期只是排序，不是承诺日期。
