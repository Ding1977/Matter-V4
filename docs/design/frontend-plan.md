# 前端规划

- 状态：设计稿
- 依据：[产品规划](product-plan.md) §6、[远程契约设计](remote-contract.md)、[Item 内核规格](item-kernel-spec.md) §3.2、§5.5
- 底座：DSH client（`ui-primitives`、`ui-react`、`ui-slots`、`store`、`locale`）；v3 的 `ui-matter` 与 `client-data` 是同构先例

## 0. 范围

前端是 DSH 的 client 插件，不自建 Web 壳、不自建设计系统。本页定义客户端架构、视图分批、数据同步与验证方式；数据通道见 [远程契约设计](remote-contract.md)。

## 1. 客户端架构

三层，门禁 `client-domain-graph` 强制依赖方向 contract → domain → apply：

| 层 | 职责 | 依赖 |
|---|---|---|
| contract | DTO 类型、远程契约、`CapabilityDescriptor` 类型 | 无 |
| domain | store、缓存、事件应用、冲突处理 | contract |
| apply | 视图组件、路由、槽位注册、locale | domain |

包级要求：`dsh.client.entry`、`type: module`、入口在 `src/client/`；路由用 `routes.json` 或 `routes.ts`，id 与 path 唯一、path 以 `/` 开头、component 必须解析到文件。

## 2. 槽位与页面

| 槽位 | 用途 |
|---|---|
| `sidebar.rail.list` | 左侧竖栏入口 |
| `sidebar.panellist` | 侧栏面板 |
| `main` | 主区整页：7 种视图与文档详情 |
| `sidebar.right.pane.tab` | 右侧辅助页签（决策详情、证据） |

`ui-sidebar` 是单占位槽位，v3 曾因此 fork；v4 遇到同类冲突先给 DSH 提 PR 加槽，不 fork。

## 3. 数据同步

- 读：经 domain 层的 `createRemoteItemClient` 调 `POST /api/matterItems/<method>`；派生值由服务端算好放进 `ItemView.derived`。
- 写：带 `expectedRev` 与 `requestId`；冲突以服务端为准，界面提示重载。
- 事件：`createRemoteItemClient().subscribeEvents` 读 `GET /api/v1/events?since=<seq>`，增量应用到 store；断线用 `since` 重放。
- 失败：remote 适配层把服务端 `RemoteError` 还原为带 `code` 与 `details` 的 `RemoteClientError`，调用方按 `code` 路由。
- 表单与视图列：由 `CapabilityDescriptor` 生成（字段类型、枚举、必填）；客户端不 import 内核实现。

## 4. 视图

7 种视图是同一批 Item 的投影。DSH 没有表格、看板、日历、甘特组件，基于 `ui-primitives` 自写。

| 批 | 视图 | 依赖的能力 |
|---|---|---|
| M3a | list / table / board + 文档详情 | children、status、descriptor |
| M3b | progress / calendar / card / map | 依赖关系、时间字段、geo |

分组与排序依据来自 descriptor；视图可保存、可分享、可嵌进文档。

## 5. 文档详情

文档是 Item 的呈现：正文、验收、证据；可嵌 Item 视图（嵌引用，不拷贝）。编辑器沿用 v3 已验证的 BlockNote + Mantine 选型，不自研块编辑器。文档块渲染位若 DSH 没有，先提 PR。

## 6. 决策队列

参考 DSH `ui-approval` 的交互范式：一张卡、选项、推荐、一句回答；Enter 批准、Escape 拒绝；pending 锁防止重复回答；可选「记住我的选择」。

domain 层 `decision-views.ts` 提供纯 TS 投影：`toDecisionQueueViewModel`（决策卡）、`toTimelineViewModel`（Matter 与 DSH 事件合并）、`toEvidenceViewModel`（交付物与变更文件）；React 决策卡、Timeline / Evidence 页签归 M3a。

## 7. 约束

- i18n：client TSX 不得硬编码可见文本、`title`、`placeholder`、`aria-label`、`alt`；必须走 locale key；`locale/en.json` 为基准。
- 样式：顶层 CSS 选择器必须限定到 class / id / attribute；不得硬编码 `data-theme`。
- 响应式与触控按 DSH 的 responsive 约定。

## 8. 验证

- 客户端门禁：`client-packages`、`client-domain-graph`、`client-route-resolution`、`client-ui-i18n`、`locale-metadata`、`locale-dictionaries`、`css-selectors`、`theme-attributes`。
- 真机：M2a 在 Node 进程用 remote 适配层验证三视图 view model；M2b 用 `run-m2b.mjs` 验证决策队列、回答、历史与 Timeline / Evidence 投影；浏览器 React 组件、切换视图、打开文档、拍板决策与 `record-browser-gif` 录屏归 M3a 及之后；步骤见 [阶段真机验证](../cookbook/stage-verification.md)。

## 9. 开发节奏

- M1 期间与后端并行：客户端骨架与后端包骨架同一个 PR 落地；契约类型层在 M1 WP2（类型与 `CapabilityDescriptor`）之后开工。仓库当前无 react 与 DSH client 依赖，只做纯 TS：契约类型、mock 与 remote 适配层、view model 投影；槽位注册与 React 组件归 M3a。
- 契约类型只在 `@matter/item`；前端 import，不复制第二份。变更顺序：规格 → `@matter/item` → 前端。
- M1 期间前端不做真机验证；M2a 起用最小 DSH Web 宿主，交付 remote 适配层（`createRemoteItemClient`）并在另一进程验证三视图 view model。
- M2b 已交付 `decision-views.ts` 投影，React 决策卡与页签归 M3a；进度 / 日历 / 卡片 / 地图等依赖关系与 geo 能力。

## 10. 结论

- 视图不独立成包：7 视图与文档详情留在 `@matter/ui-matter`（[M6 规格](m6-plugins-spec.md) §9）。
- 离线写队列：推后。
- 桌面壳与 Web 差异：推后。
