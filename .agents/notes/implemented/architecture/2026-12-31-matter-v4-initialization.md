# Agent Note: Matter V4 初始化（DSH 插件底座）

Status: implemented

## Problem

Matter V3 是「PRJ 实体 + ISS 实体 + 文档实体」的项目管理系统模型。2026-12-31 的讨论确定：Matter 是 **agent 工作台 + 人的决策台**——人提出想法/意图，bots 用项目管理的方法在 Matter 里拆解、管理、协调、监督，人退出流程、只做判断与决策；执行可落到数字或物理世界（人工、机器人、外部系统）。旧模型需要推倒重来。

## Decision

V4 新开仓库（`Ding1977/Matter-V4`），V3 冻结为 legacy。初始化时搬入 DSH 的规范/门禁/skill 骨架：

- 文档：DSH 的 14 层文档架构（`AGENTS.md`、`docs/AGENTS.md`）、`docs/design/agent-first.md`。
- 门禁：`scripts/run-gates.ts` + `pnpm run check:docs` / `check-all`。
- skill：`.agents/skills/`（22 个 DSH skill，本地化）。
- 设计稿：`docs/design/agent-first.md`（目标形态 + 分层图）、`docs/design/prj-iss-boundary-external-reference.md`（Linear/PMBOK 外部参照）。

## Alternatives considered

| 备选 | 放弃理由 |
|---|---|
| 在 V3 原地改 | V3 的 PRJ/ISS/文档三实体模型与 V4「一个 Item + capability 插件」不可增量改；且 V3 仍在用（82 个未提交改动、正在跑的 dsh 实例） |
| fork DSH | V4 是 DSH 插件（Cordis 微内核、profile/bundle/patch、plugin-manager、client slot 全是现成扩展点）；fork 要背 400+ 包与频繁 release 的 rebase |
| 从零自建平台 | 平台不能自己写；DSH 的插件体系已经是成熟基座 |

## Consequences

- V4 仓库初始化为 5.1M 骨架（docs/scripts/.agents/github/githooks），业务包待建。
- V3 测试数据不迁移（46 条 ISS、3 个 PRJ 均为测试）。
- 底座 DSH；V4 走插件，不 fork。
- 设计决策见 `docs/design/agent-first.md` §10–§12。
