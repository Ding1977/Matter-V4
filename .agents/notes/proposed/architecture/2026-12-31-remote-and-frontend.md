# Agent Note: 前后端分离的契约约束与前端选型

Status: proposed

## Problem

Matter 是前后端分离架构，客户端不 import 内核实现。规格第一版把 `derive` 放在 `Capability` 定义里、错误只有 `{ code, message }`、端口没有事件读取方法、`actor` 由调用方传入；这些都过不了远程边界。M3 的 7 种视图还需要 DSH 没有的表格、看板、日历组件与块编辑器。

## Decision

内核契约按远程友好定稿：`Capability` 拆成可序列化的 `CapabilityDescriptor` 与服务端实现；错误加 `details`；端口加 `readEvents` 按 `seq` 重放；`actor` 由服务端从认证上下文推导、不进远程 DTO；派生值随读取响应返回。远程传输层用 DSH Typert + SSE，放在 M2a。前端是 DSH client 插件、三层结构；块编辑器沿用 v3 验证过的 BlockNote + Mantine；决策卡参考 DSH `ui-approval` 的交互范式。

## Alternatives considered

| 备选 | 放弃理由 |
|---|---|
| M1 就生成 Typert 契约并跑远程 smoke | M1 只需保证契约可序列化；传输层提前会拖慢内核 |
| 事件走 WebSocket | 单向推送足够；SSE + `since` 重放与 v3 一致，实现更简单 |
| 客户端自己算派生值 | `derive` 不过边界，客户端拿不到别的 Item |
| 自研块编辑器 | v3 已验证 BlockNote；自研成本高 |
| 视图用现成组件库 | DSH 没有表格、看板、日历组件；基于 `ui-primitives` 自写 |

## Consequences

- 规格 §3.2、§4.3、§5.1、§5.3、§5.4、§5.5、§8、§9 增加远程约束与 18 个错误码的 `details` 形状。
- M1 增加契约序列化测试；M2a 交付 controller 包与 SSE 事件流。
- 前端受 DSH client 门禁约束：三层结构、路由、i18n、CSS 选择器、主题。
