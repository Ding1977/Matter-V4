# 远程契约层设计

- 状态：设计稿（M2a 交付）
- 依据：[Item 内核规格](item-kernel-spec.md) §2.3、§4.3、§5.3、§5.5、§8、§9；[产品规划](product-plan.md) §6
- 底座：DSH Typert（`@deepseek-ai/dsh-typert-protocol`、`@deepseek-ai/dsh-typert-generator`）；v3 的 `issue-controller` 与 `realtime-controller` 是同构先例

## 0. 范围

Matter 是前后端分离架构：客户端（Web / 桌面）不 import 内核实现，只经**远程契约**读写。本页定义 M2a 交付的传输层；M1 只保证内核契约可序列化（规格 §2.3）。

## 1. 分层

```
客户端（Web / 桌面）
   │  RPC（Typert 生成的远程契约）
   │  SSE 事件流（?since=<seq>）
   ▼
@matter/item-controller（DSH 插件）
   │  DTO 校验 · actor 推导 · 错误映射 · 行级可见性
   ▼
ItemService（@matter/item，进程内调用）
   ▼
存储端口（本地 provider / 远程 provider）
```

## 2. DTO 规则

- 只允许 JSON 安全的标量、数组与普通对象；禁止函数、`Date`、`Map`、`Set`、类实例。
- 结构化内容（文档块树）以序列化文本过边界，不传对象图。
- 客户端拿 `CapabilityDescriptor` 渲染表单与视图列；`derive` 不过边界，派生值由服务端算好放进 `ItemView.derived`（规格 §5.5）。
- 时间：Item 自身时间戳用 epoch 毫秒；capability 的 `date` 字段用 ISO 8601 字符串。

## 3. RPC 契约

- controller 包的 exports 照 v3 范式拆五份：`.`、`./types`（DTO）、`./host`（Cordis 插件入口）、`./typert`（生成的服务端）、`./remote`（生成的客户端）。
- 生成命令：`pnpm run generate:typert`（`scripts/generate-typert.mjs`）。
- **`actor` 不进 DTO 输入**：由 controller 从认证上下文推导后传入内核（v3 用 `actorOfInvocation`）。
- 幂等与并发：`requestId` 与 `expectedRev` 随请求传，服务端去重与乐观锁由内核负责。

## 4. 错误映射

- 内核的 `{ code, message, details? }` 映射成 `RemoteError`。
- 用 `declare module` 扩展 `RemoteErrorDetailsMap`，为每个错误码登记 `details` 形状（规格 §5.3）。
- 客户端按 `code` 路由，不解析 `message`。

## 5. 事件流

- `GET /api/v1/events?since=<seq>`：按 `seq` 升序推送，一帧一个事件。
- 断线重连用最后收到的 `seq` 重放；内核端口的 `readEvents`（规格 §4.3）提供按 `seq` 读取。
- 行级可见性：controller 按调用者权限过滤，无权事件不推送。
- 客户端把事件应用到本地 store；与服务端冲突时以服务端 `rev` 为准。

## 6. 端口的远程 provider

- 端口接口（规格 §4.3）可由 HTTP provider 实现，v3 的 `remote-backend.ts` 是同构先例。
- 远程 provider 必须满足端口不变量：写操作原子、事件 `seq` 单调递增、事件只追加。
- M2a 先交付本地 provider；远程 provider 视部署需要再定。

## 7. 部署形态

- 单机：客户端与宿主同进程（local 模式）。
- 分离：客户端连远端宿主（remote 模式，配置 `{ url, tokenEnv }`）。

## 8. M2a 交付与验收

**交付**：`@matter/item-controller`——DTO、Typert 契约、host 插件、SSE 路由、错误映射、`actor` 推导。

**验收**：

1. 客户端经远程契约创建、更新、查询 Item，字段与派生值正确。
2. SSE 订阅收到事件；断线后用 `since` 重放，不重不漏。
3. 错误 `code` 与 `details` 在客户端可见；`actor` 无法由客户端伪造。

## 9. 待定

- 鉴权与行级可见性的具体模型（等 M6 权限插件）。
- 是否需要离线写队列。
- 远程 provider 是否在 M2a 交付。
