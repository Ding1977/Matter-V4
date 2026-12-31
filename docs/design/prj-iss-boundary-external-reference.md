# Matter · PRJ / ISS 边界（设计笔记）

- ⚠️ **外部参照，不是 Matter 的目标模型**（2026-12-31）：Matter 不是 Linear/GitHub 那样的项目管理系统。Matter 的目标形态见 `memory/matter-agent-first-design.md`：**agent 工作台 + 人的决策台；Item 是 agent 可接手的工作单元；PRJ/ISS 是同一种 Item 的两种形状，靠 capability 插件组合**。本页只是「别人怎么定义 PRJ/ISS」的调研，别拿它当 Matter 的产品规格。
- 日期：2026-12-31
- 来源：老板要求「去外部查定义」；按 Linear 官方文档 + 本地 PMBOK（第 7 版中文版，`~/Documents/归档/PMBOK第七版中文.pdf`）核对。
- 用途：Matter 里建项目/建工单时的判据；也可直接作为 Matter 项目文档或 `.agents` 规范的底稿。

## 0. 一句话

**ISS 是「核心工作单元」；PRJ 是「一组 ISS 的集合，带一个明确的结果或计划完成日期」。**
两者都能验收：ISS 验收它自己（做完没），PRJ 验收这组工作的 outcome（达成没）；PRJ 的进度由它名下的 ISS 聚合而来。

## 0.1 完整层级图

```
┌─ Initiative（倡议）· 战略目标 ───────────────────────────────────────────┐
│  一组项目围绕一个公司目标；可嵌套 sub-initiative                            │
│  status(proposed/planned/active/completed/canceled) · priority · labels    │
│  汇总下属项目 health / active projects                                     │
└───────────────────────────────────────────────────────────────────────────┘
                                  │ 1..n
┌─ Project（PRJ，项目）· outcome / 完成日期 ───────────────────────────────┐
│  一组 issue + 明确结果或计划完成日期；可跨 team                             │
│  lead · memberIds · startDate ~ targetDate · status · health               │
│  progress graph（由 issue 聚合）· updates · 文档/外链/labels                │
│                                                                           │
│  ┌─ Phase（阶段，时间段）───────────┐   ┌─ Milestone（里程碑，时间点）─────┐ │
│  │ 有起止区间，连续分段：            │   │ 检查点 + targetDate（一个点）    │ │
│  │   设计阶段 → 开发阶段 → 验收阶段  │   │ 如「MVP 上线」「验收通过」        │ │
│  │ 进度 = 段内工作项汇总             │   │ 进度 = 检查点下工作项汇总         │ │
│  │ Linear：无此实体（用 milestone 近似）│   │ Linear：有（Project milestones）  │ │
│  │ Matter：无（audit A1 缺失）        │   │ Matter：有（MIL-n）              │ │
│  └───────────────────────────────────┘   └──────────────────────────────────┘ │
│                                                     │ 关联/挂工作项            │
│                                                     ▼                          │
│  ┌─ Issue（ISS，核心工作单元）───────────────────────────────────────────┐    │
│  │ title · status · priority · assignee · labels · projectId(单值)        │    │
│  │ parentId → sub-issue（父 ISS 拆子 ISS；Linear 的中间档）                │    │
│  └────────────────────────────────────────────────────────────────────────┘    │
│                              │                                               │
│                              ▼                                               │
│  ┌─ 执行轨迹（不是工作项，是时间线；由 activity 投影）────────────────────┐    │
│  │ DSH todo     → bots/step（pending/active/done/blocked，progress）      │    │
│  │ worker 报告  → bots/report（succeeded/failed/canceled，evidence/links） │    │
│  │ 活动 activity（字段/状态变更、创建、评论；唯一真相）                     │    │
│  │ comment（讨论）· session · PR 引用                                      │    │
│  └────────────────────────────────────────────────────────────────────────┘    │
└───────────────────────────────────────────────────────────────────────────┘

┌─ Cycle（时间盒 / sprint）· 横切维度，不归 Project ────────────────────────┐
│  按团队固定周期（1-8 周），时间盒内完成一组预先选定的工作                 │
│  横切 Issue（一个 issue 可进某 cycle），不绑定 release                    │
│  Linear：有（use-cycles）· Matter：无                                     │
└───────────────────────────────────────────────────────────────────────────┘
```

层级对应关系一览（谁包含谁）：

```
Initiative  ⊃  Project
Project     ⊃  Phase（时间段） ⊃  Milestone（时间点） ⊃  Issue
Project     ⊃  Issue（结构：projectId 单值） ⊃  sub-issue ⊃ 执行轨迹
Team        ⊃  Cycle（时间盒，横切 Project 里的 Issue；不归 Project）
```

**一眼看 Matter 有没有**：

| 层 | Linear | Matter 现状 |
|---|---|---|
| Initiative（倡议） | ✅ | ❌ 无（audit 记「Cycle/Module/Initiative 明确不做」，P2） |
| Project（PRJ） | ✅ | ✅ |
| Phase（阶段，时间段） | ❌ 无（用 milestone 近似） | ❌ 无（audit A1「完全缺失」，语义由状态+里程碑承担） |
| Milestone（里程碑，时间点） | ✅ | ✅ MIL-n |
| Issue / sub-issue | ✅ | ✅ ISS + existing parentId |
| 执行轨迹（todo/活动/评论/report） | 活动/评论有 | ✅ activity + Timeline 投影（dsh-todo/dsh-report） |
| Cycle（时间盒） | ✅ | ❌ 无 |

## 1. 外部定义原文

### 1.0 PMBOK 第 7 版（中文版，第 1 章 §1.2 关键术语和概念 / 附录术语表）

**项目**：
> 为创造独特的产品、服务或结果而进行的临时性工作。
> 项目的临时性表明项目工作或项目工作的某一阶段会有开始也会有结束。
> 项目可以独立运作，也可以是项目集或项目组合的一部分。

同节的其他定义（用于区分「项目」和周边概念）：

- **项目管理**：「将知识、技能、工具与技术应用于项目活动，以满足项目的需求……指导项目工作以交付预期成果。」
- **项目集**：「相互关联且被协调管理的项目、子项目集和项目集活动，以便获得分别管理所无法获得的收益。」
- **项目组合**：「为实现战略目标而组合在一起管理的项目、项目集、子项目组合和运营工作。」
- **成果**：「某一过程或项目的最终结果或后果。成果可以包括输出和工件，但通过聚焦开展项目所交付的收益和价值，使得成果具有更广泛的意图。」
- **项目经理**：「由执行组织委派，领导项目团队实现项目目标的个人。」
- **项目团队**：「执行项目工作，以实现项目目标的一组人员。」

PMBOK 第 3 章（项目管理原则）补充：**「项目通常是独特的，即使项目可交付物看起来并不独特」**（原因：项目环境中的组织、客户、渠道和环境都是动态要素）；**「项目是由多个相互依赖且相互作用的活动域组成的一个系统」**。

**PMBOK 与 Linear 的口径对照**：

| | PMBOK（第 7 版） | Linear |
|---|---|---|
| 项目的本质 | **临时性工作**，为创造**独特**的产品/服务/结果 | **一组 issue 的集合**，有明确 outcome 或计划完成日期 |
| 强调 | 有开始有结束；独特性；可独立/属项目集/项目组合 | 集合性；可跨团队；progress graph |
| 最小工作单元 | 没有 ISS 这种实体（PMBOK 是方法论，不是工具） | Issue = 核心工作单元 |
| 层级 | 项目组合 → 项目集 → 项目 → 可交付物/成果 | Project → issues（+ sub-issues、milestones、cycles） |

**两者合起来看**：PMBOK 讲的是「项目」这个概念本身（临时、独特、有始终）；Linear 讲的是软件工具里「项目 = 一组 issue + outcome/date」的落地形态。**Matter 的 PRJ 同时满足两者**：有 startDate/targetDate（临时性）、有 outcome/summary（独特性）、下面装 ISS（集合）。

### 1.0.1 PRJ 之上：Linear 的 Initiative（倡议）

Linear 里项目之上还有一层 **Initiative**（linear.app/docs/initiatives）：

> "Use initiatives to group projects around company objectives, then organize them with status, priority, and labels so it's easier to track what matters and review progress across your roadmap."
> "Their purpose is to express the goals and objectives an organization aims to achieve and to monitor progress towards those aims. This enables high-level planning across multiple projects and long timelines."
> "Use initiatives when you want an intentional set of projects tied to a shared objective."

- **定位**：围绕公司目标/战略的一组项目（"a set of projects tied to a shared objective"），做跨项目、长周期的高层规划与进度汇总。
- **属性**：status（Proposed / Planned / Active / Completed / Canceled）、priority、labels、health（取自最新 initiative update）、lead team、description、resources、latest update。
- **层级**：Initiative → projects（+ sub-initiatives，可嵌套）；「projects from any sub-initiatives」会汇总进 initiative 的 Active Projects。
- **与 project view 的区别**：initiative 是「有意识地把一组项目绑在一个目标上」；project view 是「按过滤条件自动收的项目」（如按状态、按负责人）——前者是手工编排，后者是动态查询。

**Linear 完整层级（自下而上）**：

```
Initiative（战略目标，可含 sub-initiatives）
 └─ Project（一组 issue + outcome/完成日期）
     ├─ Milestone（项目内的阶段）
     └─ Issue（核心工作单元；可再拆 sub-issues）
Cycle（团队的时间盒/sprint，横切 issue，不归 project）
```

**Matter 对照**：Matter 目前**没有 Initiative 实体**（`memory/matter-project-domain-audit.md` 里记为「Cycle/Module/Initiative 明确不做」，属外围 P2）。所以 Matter 现在最高层是 PRJ；如果以后要做「多个项目围绕一个战略目标」，就是补 Initiative 这一层（可在 `ProjectDto` 上加 `initiativeId`，或做独立实体 + 汇总视图）。

### 1.0.2 ISS 之下：Todo / 活动（Timeline）/ 评论

ISS 不是最底层。**ISS 之下是执行过程中产生的小单元，由 agent/bot 在跑的时候写进来**，它不是一条「工作项」实体，而是**轨迹**：

| 小单元 | 是什么 | Matter 里的落点 |
|---|---|---|
| **Todo（DSH todo）** | agent 一次任务里的步骤清单（pending / active / done / blocked），带 sessionId、workerRunId、turn、seq、index、progress（done/total） | `activity` → 投影成 **Timeline 条目**：`sourceKind: "dsh-todo"`、事件 `bots/step`，由 `matterIssues/appendBotTimeline` 写入（`BotTimelineStepPayload`） |
| **Worker 报告** | worker 终态给的一份摘要（succeeded/failed/canceled）+ evidence/links/uncertainties/userActions | 同上：`sourceKind: "dsh-report"`、事件 `bots/report`（`BotTimelineReportPayload`） |
| **活动（activity）** | 任何实体（issue/project/document）发生了什么：字段变更、状态变更、创建、评论…规范事件 | `activity` 表（**唯一真相**）；`timeline` 是它的投影，可由 `rebuildTimeline` 从 activity 重放重建（「can be rebuilt」） |
| **评论（comment）** | 讨论：对人写的文字 | `comment` 活动，`kind: "comment"`，读面在 Timeline 里显示 |
| **会话（session）/ PR 等** | 外部来源的引用 | `IssueActivityItemDto.source` 可开放（`matter` 之外的来源，如 `pull-request`、`session`） |

**关键点**：
- **Timeline 不是第二真相**：源码注释写明「Activity timeline: a projection of `activity`, never a second truth」；`timeline` 可以由 activity 重放重建。
- **Todo 不是 ISS**：它是 agent 执行的步骤轨迹，写在所属 ISS 的 Timeline 里；它不改 ISS 的状态，也不单独成为一个工作项。
- **层级**：ISS 是工作单元；其下的 Todo/活动/评论是**执行轨迹**（谁、什么时候、做了什么、结果怎样），用来看进展和复盘，不用来当任务清单派活。

**所以「工作项」这条链是**：

```
Initiative → Project → Milestone → Issue（可拆 sub-issues）→ 执行轨迹（todo / 活动 / 评论 / worker 报告）
```

再加一条横切维度：**Cycle**（时间盒，横切 issue，不属于 project）。

### 1.0.3 阶段（Phase）vs 里程碑（Milestone）

两个词常被混用，但**不是一回事：阶段是「时间段」，里程碑是「时间点」**。

| | 阶段 Phase | 里程碑 Milestone |
|---|---|---|
| 是什么 | **一段时间 / 一个工作区间**（第 1 阶段、第 2 阶段…） | **一个时间点 / 一个检查点**（某天要达成什么） |
| 形态 | 有**开始和结束**（区间），通常连续分段 | 有**一个目标日**（点），也可以不带日期 |
| 干什么用 | 把项目的时间/工作切成几段，每段有主题（设计阶段、开发阶段、验收阶段…） | 标记项目生命周期里的一个关键时刻/检查点（MVP 上线、验收通过） |
| 进度怎么算 | 该阶段内所有工作项的汇总 | 该检查点下工作项的汇总 |
| 在 Linear | **没有 Phase 这个实体**；文档里说 milestone「represent different stages in a project's lifecycle」——那是**用里程碑做阶段感**，结构上里程碑仍只是 title + targetDate 的**点** | 有（Project milestones） |
| 在 PMBOK | 「项目的临时性表明项目工作或项目工作的**某一阶段**会有开始也会有结束」——阶段有起止 | （PMBOK 用「阶段」讲项目生命周期分段，不直接讲 milestone） |
| 在 Matter | **完全没有**：无 `project_phase` 表/字段/API/UI（`memory/matter-project-domain-audit.md` A1）；语义由「状态 + 里程碑」承担 | 有：`packages/pm/project/src/milestones.ts` —— "project-owned checkpoints with an optional day-precision target"，有描述正文、revisions、派生进度、done/overdue/next/open |

**为什么容易混**：Linear 的 milestone 文档写「Project milestones help you **divide and organize work inside projects**… represent different **stages in a project's lifecycle**」——它把 milestone 描述成「阶段」，但 milestone 的数据结构只有 **title + targetDate + 描述**，**没有起止区间**；它只是用「把工作分块」来实现「阶段感」。严格说：milestone = 带日期的检查点（**点**），phase = 有起止的时间段（**区间**）。

**Matter 现状**：只有 milestone，没有 phase 实体；`matter-project-domain-audit.md` 记录 A1「无独立阶段（Phase）实体/区间/表/API/UI……语义由『状态 + 里程碑』承担」、A2「五态固定，无自定义状态」。要真做 Phase，是产品缺口（新增实体），不是现在能用。

**实际怎么用（Matter 开发项目）**：
- 只是「先做 A、再做 B、然后 C」的**顺序分段** → 用 **milestone**（每个阶段一个 milestone + 该阶段 ISS）即可，**不必造 Phase**。
- 要「阶段有起止区间、能算区间进度」→ 目前 Matter 没有，只能近似（milestone + targetDate），或作为产品新需求另立。

### 1.0.4 「Item」是个广泛的概念：三套系统叫法不同

「Item」不是某一个系统的专有实体，各家都拿它当「一个可被跟踪/被呈现的东西」的泛称：

| 系统 | 「item」指什么 | 出处 |
|---|---|---|
| **GitHub Projects** | **项目视图里的一行 = 一个 issue、一个 pull request，或一个 draft issue**（GitHub 的 project item 是 Projects 表的条目，不是新实体；它可以被加自定义字段：status/priority/date/iteration/text/number…） | docs.github.com `about-projects` / `adding-items-to-your-project`："A project is an adaptable table, board, and roadmap…"；可添加 issues and pull requests… draft issues，上限 50,000 items |
| **Orca** | **bot 的 item**：给 owner 的 **deliverable 或 decision**（`orca bot item`），有 needs-you / waiting / in-progress / planned / done / canceled；带 `done-means`、可评论、可 reassign、可挂 worker/PR/链接 | Orca docs（bots/index.mdx）：Needs you / Items panel；`orca bot item add`："Track a deliverable or a decision for your owner" |
| **Linear** | 没有名为 Item 的实体；最接近的是 **Issue**（核心工作单元）。**Initiative = 一组项目的战略目标**——名字像 item 但含义完全不同 | linear.app/docs/creating-issues / initiatives |
| **Matter** | 没有 Item 实体；对应的是 **ISS（工单）**、**PRJ（项目）**、**activity/timeline（活动轨迹）**。`IssueActivityItemDto` 只是代码里的类型名，指「一条活动条目」 | Matter 源码 `packages/api/issue-controller/src/dto.ts` |

**容易混的三件事（务必区分）**：

1. **GitHub Project item** = Projects 视图里的一行（issue / PR / draft issue，加自定义字段），**不是**新的工作项类型；这些 issue/PR 本身还是 GitHub Issues。
2. **Orca bot item** = 给 owner 的「要交回给您的事」（deliverable/decision，带 needs-you 可回复）——属于 Orca 的**协调/汇报层**，跟 Matter 的 ISS 是两套、只做链接不复制。
3. **Linear Initiative** = 战略层（一组项目），名字像但**不是** item；Linear 的**Issue**才是工作单元。

**层级定位（补充到 0.1 图）**：

```
Linear:    Initiative → Project → Issue（+ sub-issue / milestone / cycle）
GitHub:    Project（table/board/roadmap）→ items（= issue / PR / draft issue，加字段）
Matter:    （无 Initiative）→ PRJ → ISS（+ sub-issue / milestone）→ activity → Timeline
Orca:      bot → Item（deliverable/decision，Needs you / waiting / …）—— 协调层，不是任务本体
```

### 1.1 Linear 官方定义

**Issue** — linear.app/docs/creating-issues：
> "Issues are the core unit of work and can represent anything a team needs to track, like bugs, feature work, follow-up tasks, or internal requests. Issues must belong to a single team and are given a unique issue ID…"

**Project** — linear.app/docs/projects：
> "A project is a grouping of issues that have a clear outcome or planned completion date, such as a new feature launch. They can be shared across multiple teams and come with their own unique features, progress graph, and notification options."
> "Create Projects for features or large units of work."

**Sub-issue** — linear.app/docs/parent-and-sub-issues：
> "Consider creating sub-issues when a set of work is too large to be a single issue but too small to be a project."

**Milestone** — linear.app/docs/project-milestones：
> "Project milestones help you divide and organize work inside projects… represent different stages in a project's lifecycle."

**Cycle** — linear.app/docs/use-cycles：
> "Cycles are a practice to keep up your team's momentum, similar to commonly used agile-flavored sprints. Cycles are time-boxed periods where a team works on completing a pre-defined set of work."

## 2. 边界对照表（Linear 口径）

| | ISS（issue） | PRJ（project） |
|---|---|---|
| 定义 | **核心工作单元**：一个 bug / 一项功能工作 / 一个跟进任务 / 一个内部请求 | **一组 issue 的集合**，带明确 outcome 或计划完成日期 |
| 归属 | 必须属于**一个 team**；最多挂**一个 project** | 可跨多个 team |
| 自己的字段 | title、status、assignee、priority、labels、project、cycle、parent（sub-issue） | lead、overview、start/target date、status、health、milestones、updates、progress graph |
| 内部关系 | 可挂 parent → sub-issue（多个） | 里面装 issues；每个 issue 只能进一个 project |
| 验收看什么 | 这件工作做完没（status） | 这组工作是否达成 outcome / 是否到完成日期（status + updates + progress） |
| 规模 | 单个工作单元 | 「features or large units of work」 |

**三条常见误解（已撤回的旧说法）**：
- ❌「PRJ 不能独立验收」——错。PRJ 有自己的 outcome，必须验收。
- ❌「ISS = 交付物 / PRJ = 目标」——这是自编的二分法。Linear 的定义是「单元 vs 集合 + outcome/date」，不是「交付物 vs 目标」。
- ❌「PRJ 是大号 ISS」——不是。两者是**层级关系**（PRJ 装 issue），不是同一维度的两种规模。

## 3. 什么时候建哪个（Linear 的三档）

1. **一个 issue 装不下、又需要一个共同结果/日期/负责人** → 建 **PRJ**，把 issue 挂进去。
2. **一件事太大当不了单个 issue、又够不上一个项目** → 建**父 issue + sub-issues**（Linear 明说的中间档）。
3. **项目内部的阶段** → **milestone**（不是独立工作单元，只是 PRJ 内的时间分块）。
4. **时间盒（sprint）** → **cycle**（和 project 不同维：project 可跨多个 cycle；cycle 不绑定 release）。

## 4. 落到 Matter 的模型

Matter 的字段与 Linear 对得上（源码 `packages/pm/project/src/index.ts`）：

- 项目域："an outcome-bearing delivery unit"；`Progress is derived from work items (ISS-<n>), never stored`（`progress.ts`：completed / scope）。
- issue 有 `parentId`（父 ISS）、`projectId`（单值）、`priority`、`assignees`；状态 `backlog/todo/in_progress/in_review/done/canceled/duplicate`。
- project 有 `status`（planned/active/paused/completed/canceled）、`health`、`updateCadence`、`leadId`/`memberIds`、`startDate`/`targetDate`、`milestones`、`overviewDocumentId`、`labels`。
- **Matter 没有 cycle**（Linear 有）。若以后要时间盒，需另设计或映射到 milestone。

**因此 Matter 里照 Linear 判**：

```
PRJ（outcome 或完成日期 + lead + 日期 + 里程碑）
 └─ Milestone（PRJ 内的阶段，可选）
     └─ ISS（工作单元；可挂 parentId 做父子 ISS）
         └─ IDEAL: 每个 ISS 最多属于一个 PRJ
```

- **PRJ**：有 outcome 或计划完成日期的一组 ISS；可跨团队；验收看 outcome + 进度。
- **ISS**：一个可被做完的工作单元；可以 `parentId` 挂父 ISS；**一个 ISS 只能属于一个 PRJ**。
- **父 ISS**：用于「太大成不了单个 ISS、又太小成不了 PRJ」的一组工作（Linear 的 sub-issue 档），不是 PRJ。
- **Milestone**：PRJ 内的阶段，不是独立工作单元。

## 5. Matter 开发项目怎么用（初版建议）

- 一个总项目 `Matter V3`（PRJ，active，lead=老板）；里程碑 = 阶段（如：任务源接入 / Bot 工具面 / 沟通域 / 基础设施与质量）。
- 具体开发都挂这个 PRJ 下，是 ISS；一个功能若太大 → 父 ISS + 子 ISS；阶段 → milestone。
- 现有 36 条无 projectId 的孤儿工单 → 归入总 PRJ；PRJ-5（进度图）作为已完成的小项目保留历史；PRJ-1/PRJ-3 两个测试项目建议归档。
- 与 Orca 的关系不变：**Matter = 唯一任务真相（PRJ/ISS/Timeline）；Orca = 执行/调度面**；不自动镜像状态。

## 6. 对 Matter 产品的启示（可选，非本次改动）

- Matter 有 sub-issue（parentId）与 milestone；**没有 cycle**——如果将来要 sprint/时间盒，是缺的一块。
- PRJ 的「进度」是派生值（completed/scope），不是字段；PRJ 验收更多的靠 status + updates，而不是自动门禁。
- Linear 说「issue 最多属于一个 project」；Matter 的 issue 也是单值 projectId，一致。

## 参考链接

- https://linear.app/docs/projects
- https://linear.app/docs/initiatives
- https://linear.app/docs/creating-issues
- https://linear.app/docs/parent-and-sub-issues
- https://linear.app/docs/project-milestones
- https://linear.app/docs/use-cycles
- Matter 源码：`packages/pm/project/src/index.ts`、`packages/pm/project/src/progress.ts`、`packages/storage/vocab/src/index.ts`
