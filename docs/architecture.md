# 架构地图（Matter V4）

> 定位：本项目的**有序地图**。读它了解组成、核心包、主循环、seam 与扩展点；改代码前先读。 不写：类型定义（→ `subsystems/`）、单包细节（→ 包 README）、决策理由（→ Agent Notes）。

## 0. 现状

**V4 初始化阶段**：仓库骨架（DSH 的 14 层文档架构、门禁脚本、22 个 DSH skill）已就位；**业务包尚未开始**。

- 设计：`docs/design/agent-first.md`（agent 工作台 + 人的决策台）
- 外部参照：`docs/design/prj-iss-boundary-external-reference.md`（Linear / PMBOK，不是目标模型）
- 底座：DSH（Cordis 微内核）；Matter V4 是 **DSH 插件**，不 fork。

## 1. 目标组成（规划）

| 目录 | 作用（规划） |
|---|---|
| `packages/item/` | Item 内核（唯一实体）+ capability 插件机制 |
| `packages/capability-*/` | capability 插件：children / cycle / phase / milestone / acceptance / progress / … |
| `packages/view-*/` | 呈现层：7 种视图 + 文档详情（client 插件，走 DSH `ui-slots`） |
| `packages/bots/` | Matter-Bots：bot 实体 + dispatch/assign + 回写 Timeline + 决策队列 |
| `plugins/` | DSH 宿主侧插件 row（`cordis.patch.yml` insert 一行挂上） |
| `apps/` | 空（Web 用 DSH 的 Web；桌面用 DSH 桌面壳） |

**架构决定见 `docs/design/agent-first.md` §10（底座 DSH）、§11（插件不 fork）、§12（bots 与 agent runtime 分层）。**

## 2. 文档地图

| 文档 | 内容 |
|---|---|
| `docs/design/agent-first.md` | Matter V4 目标形态 + 分层图 |
| `docs/design/product-plan.md` | Matter V4 产品规划（定位、范围、分期） |
| `docs/design/item-kernel-spec.md` | Item 内核 + capability 机制的技术规格 |
| `docs/design/prj-iss-boundary-external-reference.md` | Linear/PMBOK 的 PRJ/ISS 定义（外部参照） |
| `docs/dsh-14-tier-doc-architecture.md` | DSH 的 14 层文档架构（来源） |
| `docs/dsh-gate-parity.md` | 与 DSH 门禁的对齐表 |
| `docs/dsh-gates-adoption-plan.md` | 门禁采用计划 |
| `docs/AGENTS.md` | 文档标准（14 层归属、tutorial/reference、字数预算） |
| `docs/development.md` | 开发说明 |
| `docs/module-graph.md` | 模块图（待填） |
| `docs/dependency-catalog.md` | 依赖目录（待填） |
