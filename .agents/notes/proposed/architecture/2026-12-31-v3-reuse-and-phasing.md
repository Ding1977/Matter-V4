# Agent Note: V4 不移植 v3 代码，分期按决策优先重排

Status: proposed

## Problem

V3 已有 5.2 万行界面代码与一整套 dsh-bots 实现，V4 需要决定是否复用。原分期把决策队列排在 M3、把 7 种视图一次性排在 M2，核心假设「人只拍板」要等 bots 完成才能验证，而进度与地图视图依赖的能力还不存在。

## Decision

V4 全部新写，v3 只作参考：界面与 bots 都不移植，v3 数据不迁移。分期重排为 M0 清基线、M1 内核、M2 决策与时间线、M3a 与 M3b 呈现、M4 bots、M5 外部执行体、M6 插件化。

## Alternatives considered

| 备选 | 放弃理由 |
|---|---|
| 移植 v3 界面与 bots | v3 的项目 / 工单 / 文档三实体假设会随代码进入 v4 |
| 混合：移植 bots、重写界面 | dsh-bots 的写入意图与状态闸门绑定 v3 的 issue 模型，移植仍要重写绑定层 |
| 保持原分期 | 核心假设的验证推迟到 M4 之后，视图先于数据能力 |

## Consequences

- M2 就要定义 Decision 与 Timeline / Evidence 的最小模型，这两份规格尚未写。
- 进度、日历、地图视图排在依赖关系与 geo 能力之后。
- v3 的界面与 bots 经验只能作为设计参考，不能直接复用代码。
