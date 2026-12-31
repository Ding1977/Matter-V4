# Agent Note: 删除 v3 专属门禁

Status: implemented

## Problem

V4 从 v3 骨架拷入 9 个 matter-* 门禁（SQL 边界、单一写入、内容契约、授权分支、凭据存储、成员撤销、presence 内存、standalone 隔离、两机部署）与 v3 事件词表门禁。它们检查 v3 的包与约定，而 V4 的 Item 内核是纯内存、无 SQL、无凭据、无成员；事件词表门禁要求事件 `version` 为 3，与 V4 冲突。

## Decision

这 10 个门禁的实现、自测与门禁图条目已删除，不保留「无对象时跳过」的形态。`matter-two-machine` 原本不在门禁图里，随同删除。

## Alternatives considered

| 备选 | 放弃理由 |
|---|---|
| 保留并改为无对象时跳过 | 长期处于跳过状态，违反本仓「空语料必须失败」的门禁原则 |
| 重定义为 v4 约束 | 需要先有存储与权限设计，M1 不具备条件 |

## Consequences

- 本地门禁从 121 个减到 112 个；`packages` 与 `catalogs` 聚合不再包含这些门禁。
- v4 引入存储与权限时，需要重新设计对应约束并补自测。
- 依赖真实包语料的聚合（`packages`、`catalogs`、`governance`、`typecheck:packages`、`check-all`）在 M1 第一个包（WP1）落地后已恢复进 CI。
