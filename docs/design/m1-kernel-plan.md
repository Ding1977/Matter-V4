# M1 · Item 内核实施计划

- 基线：`main`，在 M0 清基线之后开工
- 依据：[产品规划](product-plan.md) §6、[Item 内核规格](item-kernel-spec.md)

## 0. 目标与验收

M1 交付一个纯内存的 Item 内核：capability registry、attach/detach、事件流、6 个内置 capability、终端入口脚本、测试与文档；并行交付客户端外壳骨架与三视图的 mock 原型。

验收全部可执行：

1. `pnpm run demo:item` 打印一段可读输出：创建 Item → 挂 `children` + `milestone` → 建两个子项并把其中一个置为 `done` → 打印已挂能力与 `progress` 派生值 → 摘掉 `milestone` 后形状变化。
2. `pnpm run typecheck`、`pnpm run typecheck:packages`、`pnpm run check:docs`、`pnpm run hygiene`、`pnpm run packages` 全绿。
3. 包 README、子系统页与架构地图索引齐备。
4. 契约序列化测试绿：公开 DTO 的 JSON round-trip 无函数、`Date`、`Map`、`Set`；错误 `details` 可序列化。
5. 前端门禁绿：`client-packages`、`client-domain-graph`、`client-route-resolution`、`client-ui-i18n`、`locale-metadata`、`locale-dictionaries`、`css-selectors`、`theme-attributes`；三视图 view model 用 mock 数据投影。

真机验证步骤与证据要求见[阶段真机验证](../cookbook/stage-verification.md)。M1 期间前端不做真机验证，最小 DSH Web 宿主在 M2a 开头起。

## 1. 已定决策的实施影响

规格 §12 的 Q1–Q17 已全部拍板；下表只写实施影响，取舍理由见 Agent Notes。

| # | 决定 | 实施影响 |
|---|---|---|
| Q1 | `ITM-<n>`，内核分配 | 内存 provider 用单调计数器；持久化包要提供序列来源 |
| Q2 | 七态词表 | `backlog / todo / in_progress / in_review / done / canceled / duplicate`，默认 `todo`；状态机写死在内核，插件不能加状态 |
| Q3 | 内置裸 id、插件 `<plugin>:<name>` | registry 注册时校验命名空间 |
| Q4 | 依赖必须已注册 | `register` 校验 `dependsOn`，否则 `capability/invalid` |
| Q5 | 允许无 `children` 有子项 | `parentId` 写入只校验成环与父存在，不看能力 |
| Q6 | `fields_json` | 端口按命名空间存取，不解释内容 |
| Q7 | 只提供 `list({ capability })` | 不实现 `shapeOf` |
| Q8 | 内置能力全部无必填 | `attach` 不带值也成功；`required` 校验对内置能力不触发 |
| Q9 | 同步、按序、异常隔离 | `on(event, handler, onError?)`；写入不回滚 |
| Q10 | 缺省 `createdAt` + `id` 升序 | cursor 由末位 `id` 保证稳定 |
| Q11 | 幂等带内容比对 | 内存实现保留最近 1024 条 `requestId` |
| Q12 | 不提供 `delete` | 只实现 `canceled`；事件流只追加 |
| Q13 | ISO 8601 字符串 | `date` 校验接受 `Date.parse` 可解析的字符串 |
| Q14 | `actor` 必填 | 每个写方法的输入都要 `actor`；演示入口用 `system` |
| Q15 | 端口写操作原子 | 内存实现一次写入；持久化实现要事务 |
| Q16 | 查询表达式 | `src/query.ts` 定义类型；provider 实现 `where` 与 `orderBy` |
| Q17 | 重开直接 `update` | 不新增动作；状态机允许 `done → todo | in_progress`、`canceled → backlog | todo`、`duplicate → todo` |
| M1-1 | 业务包覆盖率门禁 | M1 结束前接上 per-file 100% 覆盖 lane；现在覆盖率只跑 fixture 语料 |
| M1-2 | 前后端并行编排 | WP1 同时落前后端两个包骨架；前端在 WP2 后开工，用 mock 适配层；最小 DSH Web 宿主放 M2a 开头 |

## 2. 包骨架

`packages/item/item/`：

| 路径 | 内容 |
|---|---|
| `package.json` | `@matter/item`、`private: true`、`type: module`、`license`、`version` 与其他包一致 |
| `tsconfig.json` | 继承根配置，`paths` 指向 `src/index.ts` |
| `tsconfig.test.json` | `typecheck:packages` 要求每个包都有 |
| `README.md` | `## Summary`、`## Model Experience`（三个固定 H4）、`## Known Limitations and Deferred Work` |
| `src/index.ts` | 类型、错误码常量表、导出 |
| `src/errors.ts` | `{ code, message }` 构造；17 个 code 集中一处 |
| `src/registry.ts` | `CapabilityRegistry` |
| `src/service.ts` | `ItemService` |
| `src/store.ts` | 存储端口接口 + 内存 provider |
| `src/query.ts` | `ItemQuery` / `FieldPredicate` / `OrderKey` / `ItemView` 类型 |
| `src/validate.ts` | 字段校验（zod schema） |
| `src/events.ts` | 事件总线与订阅 |
| `src/capabilities.ts` | 6 个内置 capability：`CapabilityDescriptor` + 服务端 `derive` |
| `tests/*.spec.ts` | 规格 §10 的测试计划 |
| `scripts/demo.ts` | 终端入口 |

`packages/client/ui-matter/`（`@matter/ui-matter`，客户端外壳）：

| 路径 | 内容 |
|---|---|
| `package.json` | `dsh.client.entry` 指向 `src/client/`、`type: module`、`private: true`、`version` 与其他包一致 |
| `tsconfig.json`、`tsconfig.test.json` | 与后端包同要求 |
| `README.md` | 四段结构（`## Summary`、`## Model Experience` 三个 H4、`## Known Limitations and Deferred Work`） |
| `src/client/contract/` | 契约类型：从 `@matter/item` import，不复制第二份 |
| `src/client/domain/` | store 与 mock 适配层（接口与 remote client 一致） |
| `src/client/apply/` | 路由、槽位注册、三视图原型 |
| `locale/en.json` | i18n 基准 |

### 2.1 技术栈

| 项 | 选择 |
|---|---|
| 运行时依赖 | zod 4.6.6（与 DSH 一致）与 node 标准库，客户端可安全 import |
| 字段校验 | zod schema（`src/validate.ts`） |
| 事件总线 | 手写 `src/events.ts`，同步投递、订阅者异常隔离 |
| id | `ITM-<n>`，内核单调计数器；端口不分配 id |
| 测试 | vitest（仓库既有） |
| 类型与构建 | tsc + `tsconfig.test.json`（`typecheck:packages` 要求） |
| lint | oxlint（仓库既有） |

## 3. 根配置接线

这些改动属于 M0；M1 只在 M0 之后的基线上加自己的接线。

| 文件 | 改动 |
|---|---|
| `tsconfig.host.json` | 清掉 v3 的 `paths` 与 `references`，改为 `@matter/item` |
| `vitest.config.ts` | 删掉指向 v3 客户端测试文件的别名 |
| `package.json` | 删 v3 遗留脚本（`smoke:matter-host`、`build:web`、`test:llm` 等），加 `demo:item` |
| `.github/workflows/ci.yml` | 删掉 19 个 v3 包的 `--filter` 构建步骤 |

## 4. 工作包

### 4.1 后端（`@matter/item`）

| WP | 内容 | 依赖 | 完成标志 |
|---|---|---|---|
| WP1 | 前后端双包骨架、README、配置（同一个 PR 落地） | M0 | `packages` 门禁绿 |
| WP2 | 类型、错误码常量表与 `details` 形状、事件负载类型、查询表达式、`CapabilityDescriptor` | WP1 | 类型检查绿；前端可开工 |
| WP3 | `CapabilityRegistry`：注册、依赖校验、注销保护 | WP2 | registry 测试绿 |
| WP4 | 存储端口 + 内存 provider（含 `readEvents`）；`ItemService`：create / get / list / update / attach / detach / setFields / derive、rev、幂等 | WP3 | service 测试绿 |
| WP5 | 6 个内置 capability、`progress` 派生与 `include` 附带返回 | WP4 | 派生测试绿 |
| WP6 | 事件总线：4 类事件、`actor`、订阅退订、异常隔离 | WP4 | 事件测试绿 |
| WP7 | 终端入口 `demo:item` | WP5、WP6 | 验收第 1 条成立 |
| WP8 | 包 README、子系统页、架构地图索引、规格状态更新 | WP7 | `check:docs` 绿 |
| WP9 | 契约序列化测试：DTO JSON round-trip、错误 `details` 可序列化 | WP7 | 验收第 4 条成立 |

### 4.2 前端（`@matter/ui-matter`，M1 期间并行）

客户端架构、槽位与视图分批见[前端规划](frontend-plan.md)；M1 期间前端只跑到 mock 适配层为止。

| FE | 内容 | 依赖 | 完成标志 |
|---|---|---|---|
| FE1 | 客户端骨架（三层、路由、locale、`dsh.client.entry`；槽位注册推迟到 M2a） | WP1 | client 门禁绿 |
| FE2 | 契约类型层（import `@matter/item` 类型、`ItemClient` 接口、descriptor 驱动列定义） | WP2 | 类型检查绿 |
| FE3 | mock 适配层（`createMockItemClient`） | FE2 | 单测绿 |
| FE4 | 三视图 view model（`toListViewModel` / `toTableViewModel` / `toBoardViewModel`，纯函数，用 mock 数据） | FE3 | 验收第 5 条成立；真机验证在 M2a |

仓库当前没有 react 与 DSH client 依赖，React 组件与槽位注册在 M2a 依赖到位后做。

## 5. M1 结束时的门禁

`typecheck`、`typecheck:packages`、`check:docs`、`doc-sync`、`hygiene`、`packages`、`test:gates` 全绿；前端 client 门禁全绿；业务包覆盖率 lane 按 M1-1 的结论接入。

## 6. M1 不做

- 不做持久化：存储端口留给 `@matter/item-store`。
- 不做远程传输层：Typert 契约生成、SSE 事件流、controller 包都在 M2a，见[远程契约设计](remote-contract.md)。
- 不做 `delete`、权限、多用户、搜索、批量操作。
- 不做 Timeline / Evidence 与 Decision：它们是 M2b。
- 不做前端真机验证：最小 DSH Web 宿主在 M2a 开头起。
- 不做前端真实数据层：M1 用 mock 适配层，M2a 替换成 remote client。

## 7. 风险

| 风险 | 对策 |
|---|---|
| 规格与实现漂移 | 每个 WP 完成时同步规格；类型变更在同一变更里更新子系统页 |
| 100% 覆盖把实现逼成「为测试写代码」 | 未覆盖行按死代码删除，不补无意义测试 |
| 错误码散落触发重复代码门禁 | 17 个 code 集中成一张常量表 |
| 终端入口与内核耦合 | 入口只调用公开 API，不 import 内部模块 |
| 契约漂移（前后端并行） | 契约类型只在 `@matter/item`；前端 import 不复制；变更顺序是规格 → `@matter/item` → 前端 |
| 门禁半边红 | 前后端骨架同一个 PR 落地，包语料一次成型 |
