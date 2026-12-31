# Matter V4 · Item 内核与 capability 机制 · 技术规格

- 状态：待评审
- 日期：2026-12-31
- 基线：matter-v4 main（2026-12-31，`2e8e558`）
- 相关文档：[产品规划](product-plan.md)、[Matter V4 定位](agent-first.md)、[架构地图](../architecture.md)

## 0. 结论摘要

Matter V4 只有一个核心实体 **Item**。Item 的能力（children / cycle / phase / milestone / acceptance / progress / health …）由 **capability 插件**提供：插件注册 capability，Item 按需挂/摘。**PRJ / ISS 不是两种实体**，而是同一个 Item 挂了不同 capability 之后的形状。

首批交付：`@matter/item` 包（纯内存实现）+ capability registry + attach/detach + 6 个内置 capability 骨架 + 测试与文档。

## 1. 范围

**做**：Item 公共字段；capability 定义、注册、挂/摘；依赖校验；变更事件；内置 capability 骨架；测试；文档。

**不做**（本包）：存储（SQLite）；HTTP/Remote 契约；UI；bots；决策队列；7 种视图；v3 兼容。

## 2. 领域模型

**Item**（唯一实体）只带公共字段，不含 PRJ/ISS 专有字段：

- `id`：唯一标识（`ITM-<n>` 形式待定，实现时定一种并写进 README）
- `title`：标题
- `status`：状态。首版最小：`open` / `in_progress` / `done` / `canceled`，并说明可扩展
- `rev`：修订号，每次写入 +1
- `createdAt` / `updatedAt`：时间
- `parentId?`：父项（可空）
- `capabilities`：已挂能力集合
- `fields`：能力字段，按 capability 命名空间存放（如 `fields.cycle = { start, end }`）

**Capability**（由插件注册）：

- `id`：如 `children`、`cycle`、`phase`、`milestone`、`acceptance`、`progress`、`health`
- `fields`：该能力带的字段 schema（最小即可）
- `dependsOn?`：依赖的其他 capability（如 `progress` 依赖 `children`）

**规则**：

- attach 时校验：依赖必须已挂；重复 attach 幂等或报错（实现时定一种，写进 README）。
- detach 时：若仍有别的 capability 依赖它，拒绝；并清除它带来的字段。
- detach 后不影响 Item 的公共字段与其他 capability。

## 3. 接口（建议）

```ts
createItem(input): Item
getItem(id): Item | undefined
updateItem(id, patch): Item
attachCapability(itemId, capabilityId): Item
detachCapability(itemId, capabilityId): Item
registerCapability(def: Capability): void
```

- **纯内存**、可注入（不要全局单例）；工厂 `createItemStore()` 之类，测试直接创建实例。
- **事件**：`item/created`、`item/updated`、`capability/attached`、`capability/detached`（最小）。

## 4. 内置 capability 骨架

| capability | 最小字段 | 依赖 |
|---|---|---|
| `children` | 无（仅表示「可以有子项」） | — |
| `cycle` | `start` / `end` | — |
| `phase` | `name` / `start` / `end` | — |
| `milestone` | `title` / `targetDate` | — |
| `acceptance` | `criteria: string[]` | — |
| `progress` | 派生值（由 children 计算，不存） | `children` |

**验收判据**：一个 Item 挂上 `children` + `milestone` 后，能在语义上「当项目形状看」——本包只要求数据形态成立，不要求 UI。

## 5. 包与文件

- 建议包目录 `packages/item/item`，包名 `@matter/item`（按 DSH `packages/*/*` 约定）。
- `package.json`、`tsconfig.json`、`tsconfig.test.json` 照 v3 `packages/storage/vocab` 的样式。
- `src/index.ts`、`tests/*.spec.ts`、`README.md`（Summary / Configuration / Model Experience / Known Limitations，按 DSH 包 README 规范）。
- 文档：新增子系统 reference 页（路径 `docs/subsystems/` 下）；更新 `docs/architecture.md` 的「现状/目标组成」。

## 6. 验证

- `pnpm run typecheck`、`pnpm run test:gates`、`pnpm run check:docs` 全绿。
- 测试覆盖：创建 Item；挂/摘 capability；依赖校验；事件；registry 注册/注销。

## 7. 风险与未决

1. **id 形式**：`ITM-n` 还是别的（影响将来持久化）。
2. **status 词表**：`open/in_progress/done/canceled` 还是沿用 v3 的七态——本包先最小。
3. **fields 存放**：`Record<capabilityId, Record<string, unknown>>` 还是强类型按 capability 声明——先弱类型 + schema，强类型后置。
4. **持久化**：本包不接 SQLite；下一包 `@matter/storage` 再定。

## Dev Note

本节非权威。`id` 形式与 `status` 词表可在实现时按最小可用原则自定，只要写进 README。
