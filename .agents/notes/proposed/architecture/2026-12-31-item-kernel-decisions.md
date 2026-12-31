# Agent Note: Item 内核的跨期接口与取舍

Status: proposed

## Problem

Item 内核规格第一版把存储、事件 `actor`、字段查询都留给后续包。M2 的 Timeline 需要「谁写的」，M3 的视图需要按 capability 字段筛选与排序；这些若不在 M1 固定，M2 与 M3 要回头改内核接口与事件负载。

## Decision

M1 一次固定三处跨期接口：存储端口 `ItemStore`（写操作原子，端口不分配 id、不解释 `fields`）、事件负载带 `actor` 与 `at`、查询表达式 `ItemQuery`（`where` + `orderBy` + `<capabilityId>.<field>` 路径）。字段校验用 zod（`src/validate.ts`），版本与 DSH 一致（4.6.6），`@matter/item` 运行时依赖只有 zod；内置 capability 并入 `@matter/item`。

## Alternatives considered

| 备选 | 放弃理由 |
|---|---|
| 手写字段校验，不引入 zod | 自写类型与枚举分支重复 schema 库能力；zod 4.6.6 与 DSH 对齐且客户端可安全 import |
| 存储端口放进 `@matter/item-store` | M1 的 `ItemService` 会直接依赖内存结构，接持久化时要重写 |
| 事件不带 `actor`，M2 再补 | 内存事件负载与持久化表不一致，M2 要重做事件 |
| 只按 capability 过滤，不做字段查询 | M3 的表格排序、看板分组、日历按日期都要改内核接口 |
| 内置 capability 独立成包 | 与内核的校验和派生紧耦合，独立包带来版本同步成本 |
| 提供带 `cascade` 的 `delete` | 事件流只追加；取消用 `canceled` 已经够 |

## Consequences

- 端口接口在 M1 就要定义，SQLite provider 的实现难度（原子性、字段查询）提前暴露。
- `actor` 必填让每个写方法的输入多一个字段；M1 演示入口用 `system`。
- 查询表达式形状固定后，provider 必须实现字段谓词；内存实现简单，持久化实现要索引。
