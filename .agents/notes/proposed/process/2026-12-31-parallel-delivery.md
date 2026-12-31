# Agent Note: 前后端并行编排

Status: proposed

## Problem

前端依赖后端的契约类型（`Item`、`CapabilityDescriptor`、`ItemQuery`、`ItemView`、错误 `details`），而第一个包落地会激活 42 个包门禁、两个生成目录与许可证门禁。前端先落包会出现「只有前端包」的红；前端等后端做完又会让 M1 期间前端空等。

## Decision

前后端在 M1 期间并行：前后端两个包骨架同一个 PR 落地，包语料一次成型；前端在 M1 WP2（类型与 `CapabilityDescriptor`）之后开工，用 mock 适配层渲染三视图；最小 DSH Web 宿主放到 M2a 开头，M1 期间前端只跑门禁与单测。契约类型只在 `@matter/item`，前端 import，不复制第二份。

## Alternatives considered

| 备选 | 放弃理由 |
|---|---|
| 先后端骨架，前端等 WP2 | 会出现门禁半边红，生成目录与许可证要重做一遍 |
| 前端先在 fixture 里做原型 | 原型代码后面要搬进 `packages/`，且 fixture 是门禁自测语料 |
| M1 期间就起最小宿主 | 宿主与 controller 属于 M2a；提前会让 M1 明显变重 |
| 前端自己写一份契约类型 | 制造第二份契约，并行时必然漂移 |

## Consequences

- M1 交付包含客户端外壳骨架与三视图 mock 原型；前端真机验证推迟到 M2a。
- 契约变更顺序固定为规格 → `@matter/item` → 前端。
- 决策卡与进度 / 日历 / 卡片 / 地图视图不能并行：分别等 M2b 的 Decision 契约与依赖关系、geo 能力。
