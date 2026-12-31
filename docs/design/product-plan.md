# Matter V4 产品规划

## Summary

Matter V4 是 **agent 工作台 + 人的决策台**：Dylan 提出一个想法，bots 用项目管理的方法把想法拆解、管理、协调、监督，需要判断的地方升级给人，人只做决策。本规划定义 V4 做什么、不做什么、按什么顺序交付。主要代价：与 v3 的 PRJ/ISS 数据模型不兼容，旧测试数据不迁移。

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

## 4. 内核与插件

**内核（不可摘）**：Item；呈现层（7 种视图 + 文档）；Decision 队列；Bot（实体 + 调度）。

**插件（可插拔）**：capability（children / cycle / phase / milestone / acceptance / progress / health / geo…）、团队、权限、评论、通知、外部执行体接入、集成（GitHub / Linear / 日历 / 邮件）、视图（按需增加）。

**底座**：DSH（Cordis 微内核，MIT）；Matter V4 是 DSH 插件，不 fork。

## 5. 范围

**做**：Item 内核与 capability 机制；7 种视图 + 文档详情；Decision 队列；Matter-Bots（bot 实体 + dispatch/assign + 回写 Timeline）；外部执行体接口（派单 → 状态 → 证据）；团队/权限等插件。

**不做**：v3 的 PRJ/ISS/文档三实体旧模型；自建平台；fork DSH；迁移 v3 测试数据。

## 6. 分期与验收

| 期 | 交付 | 可验收的 Done |
|---|---|---|
| M1 · 地基 | Item 内核 + capability 机制 + 一个视图 + 文档详情 | 能创建一个 Item、挂/摘 capability、观察到形状变化；测试与门禁绿 |
| M2 · 呈现 | 7 种视图（列表、表格、看板、进度、日历、卡片、地图）+ 文档嵌套数据表 | 同一批 Item 可切换 7 种视图；文档里嵌视图 |
| M3 · 决策 | Decision 队列（decision/question/approval） | 人只看决策队列就能处理需要判断的事 |
| M4 · bots | Bot 实体 + dispatch/assign + 回写 Timeline | 一个 bot 能接活、推进、写回证据 |
| M5 · 外部 | 外部执行体接口（worker/人/机器人/系统） | 一个 Item 能派给外部执行体并收回证据 |
| M6 · 插件化 | 团队、权限、评论、通知、集成成为插件 | 可挂可摘而不影响内核 |

## 7. 不做什么

- 不把 Matter 做成 Linear / GitHub 那样的项目管理系统（那是给人排活、人向人汇报）。
- 不把「阶段/里程碑/周期」写死为内核字段——它们是 capability 插件。
- 不让「人」维护状态、预先分粒度、跑流程；流程是能挂能摘的插件。
- 不做第二套 agent runtime：bot 借 DSH 的 agents / sessions / subagents 干活。

## 8. 待拍板

1. **M1 的「一个视图」先做哪个**：列表 vs 看板。
2. **文档编辑器**：自研 vs 复用 DSH 现成的块编辑器。
3. **外部执行体的第一条通路**：worker（DSH subagent）先行，还是人工/第三方系统先行。

## Dev Note

本节非权威。M1–M6 的阶段划分来自 2026-12-31 的设计讨论，粒度可再切；分期只是排序，不是承诺日期。
