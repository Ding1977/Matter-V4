# item

## 职责

`@matter/item` 是 Matter V4 的领域内核：唯一实体 Item、capability registry、存储端口与内存 provider、字段校验、查询表达式、事件总线与服务端派生。公开类型 JSON-safe，`derive` 只在服务端；规格见 [Item 内核规格](../design/item-kernel-spec.md)。

## 类型定义

### 实体与能力

- `Item`：`{ id, title, status, rev, createdAt, updatedAt, parentId, capabilities, fields }`，全 `readonly`；`id` 为 `ITM-<n>`（显示 `#<n>`），`rev` 从 1 起，`title` 1–500 字符，`fields` 按 capability id 命名空间。
- `ItemStatus`：`'backlog' | 'todo' | 'in_progress' | 'in_review' | 'done' | 'canceled' | 'duplicate'`，顺序固定；`create` 缺省 `todo`；内核只表达生命周期，业务状态由 capability 字段承载。
- `FieldType`：`'string' | 'number' | 'boolean' | 'date' | 'enum' | 'string[]' | 'ref' | 'object'`；`date` 为 ISO 8601 字符串。
- `FieldDef`：`{ type, required?, enum?, ref?, min?, max?, default? }`；`enum` 仅用于 `enum` 类型，`ref` 仅用于 `ref` 类型且取 `'item' | 'member'`；`min` / `max` 仅用于 `number` 闭区间，须有限且 `min <= max`，否则注册拒绝 `capability/invalid`。
- `CapabilityDescriptor`：`{ id, label, description?, fields, dependsOn?, version }`；可序列化，`id` 内置裸 id、插件 `<plugin>:<name>`。
- `Capability`：`CapabilityDescriptor & { derive?: (item, ctx) => unknown }`；`derive` 只在服务端，不进 `fields`、不落库。
- `DeriveContext`：`{ get(id): Item | undefined; list(query?): { items, next? } }`；`list` 省略 `include`，派生不递归。
- `Actor`：`string`，取 `bot:<id>` / `user:<id>` / `system`。
- 写操作输入：`CreateInput`（`title`、`status?`、`parentId?`、`capabilities?`、`fields?`、`actor`、`requestId?`）、`UpdatePatch`（`title?`、`status?`、`parentId?`、`expectedRev?`、`actor`）、`AttachInput`（`values?`、`actor`）、`DetachInput`（`actor`）、`SetFieldsInput`（`values`、`actor`）。

### 查询与视图

- `ItemQuery`：`{ parentId?, status?, capability?, where?, orderBy?, include?, limit?, cursor? }`；顶层条件与 `where` 为 AND，`limit` 1–500、默认 100。
- `FieldPredicate`：`{ path, op, value }`；`path` 为内置路径或 `<capabilityId>.<field>`，`op` 取 `'eq' | 'ne' | 'gt' | 'gte' | 'lt' | 'lte' | 'in' | 'contains'`。
- `OrderKey`：`{ path, dir }`；`dir` 取 `'asc' | 'desc'`，排序末位隐含 `id` 升序。
- `ItemView`：`Item & { derived?: Record<string, unknown> }`；`derived` 仅在请求 `include` 时出现，键为 capability id。
- `QueryResult`：`{ items: ItemView[], next? }`；`GetOptions`：`{ include? }`。

### 事件负载

- `item/created`：`{ item, actor, at, requestId? }`。
- `item/updated`：`{ item, changed, actor, at, requestId? }`；`changed` 为 `title`、`status`、`parentId` 或 `fields.<capabilityId>`。
- `capability/attached`、`capability/detached`：`{ itemId, capabilityId, actor, at, requestId? }`。

### 错误码

错误为 `ItemError`：`{ code, message, details }`，按 `code` 路由、不解析 `message`；`details` 必须 JSON-safe。`ITEM_ERROR_CODES` 共 18 个：

- `item/not-found`：`itemId`
- `item/invalid`：`{ field?, reason? }`
- `item/conflict`：`{ itemId, rev }`
- `item/transition-invalid`：`{ itemId, from, to }`
- `item/cycle`：`{ itemId, parentId }`
- `item/parent-not-found`：`parentId`
- `item/field-unknown`：`{ capabilityId, field }`
- `item/field-invalid`：`{ capabilityId, field, reason }`
- `item/field-required`：`{ capabilityId, field }`
- `capability/unknown`：`capabilityId`
- `capability/duplicate`：`capabilityId`
- `capability/invalid`：`{ capabilityId?, reason }`
- `capability/dependency-missing`：`{ capabilityId, missing }`
- `capability/already-attached`：`{ itemId, capabilityId }`
- `capability/not-attached`：`{ itemId, capabilityId }`
- `capability/in-use`：`{ capabilityId, usedBy }`
- `capability/no-derive`：`capabilityId`
- `capability/derive-failed`：`{ itemId, capabilityId, reason }`

### 服务与端口

- `ItemService`：`create`、`get`、`list`、`readEvents`（转发 `store.readEvents`）、`update`、`attach`、`detach`、`setFields`、`derive`；构造参数 `{ store, registry, events?, now?, requestIdCap? }`。
- `ItemStore`：`insert(item, events)`、`put(item, events)`、`get(id)`、`query(query?)`、`readEvents(query?)`、`attachedItemIds(capabilityId)`；`MemoryItemStore` 是内存 provider。`EventQuery` 为 `{ since?, limit?, itemId? }`，返回 `{ events, next? }`。
- 内置 capability：`children`、`cycle`、`phase`、`milestone`、`acceptance`、`progress`（依赖 `children`）、`decision`、`document`、`dependency`、`geo`、`schedule`、`assignment`、`priority`；仅 `children` 与 `progress` 带 `derive`，`BUILTIN_CAPABILITIES` 与 `registerBuiltinCapabilities()` 导出。

### 内置 document capability

- 字段：`blocks`（`string`，序列化 BlockNote 块树 JSON 文本，含 `matterItemView` 嵌入块）；无 `required`、无 `derive`。
- 语义：文档 Item 挂 `document` 后以 `setFields` 写 `blocks`（`[]` 为空文档）；内核只存字符串、不解析块树。

### 内置 dependency / geo / schedule / assignment / priority capability

- `dependency`：`blockedBy`（`string[]`，被哪些 Item 阻塞，单方向，元素为 Item id；不校验目标存在性）。
- `geo`：`lat`（`number`，-90..90）、`lng`（`number`，-180..180）、`label`（`string`）；越界拒绝 `item/field-invalid`。
- `schedule`：`start`、`end`（`date`）；不校验跨字段 `end >= start`。
- `assignment`：`assignee`（`string`，Bot id）；只表达当前归属，不复制 Run 状态。
- `priority`：`level`（`none | low | medium | high | urgent`，缺省 `none`）。
- 五者均无 `required`、无 `derive`、无 `dependsOn`，`version: 1`。

### 内置 decision capability

- 字段：`kind`（`decision | question | approval`，缺省 `decision`）、`state`（`open | answered`，缺省 `open`）、`prompt`、`options`、`recommended`、`answer`、`sessionId`；全部无 `required`、无 `derive`。
- 语义：`open → answered` 单向，仅 controller 的 `answer` 写入 `answer` 与 `state: 'answered'`（单次 `rev + 1`、单个 `item/updated`），回答者与时间取事件 `actor` / `at`；`answered` 再回答拒绝 `item/invalid`；`decision` / `approval` 的 `answer` 必须是 `options` 成员，`question` 接受任意非空字符串；Needs-you 队列为 `list({ capability: 'decision', where: [{ path: 'decision.state', op: 'eq', value: 'open' }] })`。

## 语义

- **状态机**：`ALLOWED_TRANSITIONS` 按七态矩阵允许转换：`backlog → todo | in_progress | canceled | duplicate`、`todo → backlog | in_progress | canceled | duplicate`、`in_progress → todo | in_review | done | canceled | duplicate`、`in_review → todo | in_progress | done | canceled | duplicate`、`done → todo | in_progress`、`canceled → backlog | todo`、`duplicate → todo`；其余转换拒绝 `item/transition-invalid`，同状态 `update` 是 no-op，重开直接 `update`。
- **字段不变量**：I-1 `fields` 只出现已挂 capability 命名空间，attach 写入、detach 清除，`create` 的 `fields` 键必须已在 `capabilities` 中；I-2 `fields[c]` 只含 `Capability.fields` 声明的键，未声明键拒绝 `item/field-unknown`；I-3 `required` 字段缺失拒绝 `item/field-required`，`default` 在缺省时填充；`number` 须有限且在 `min` / `max` 闭区间内，`enum` 值须在列表中。
- **capability 生命周期**：`register` 校验形状、拒绝重复 id（`capability/duplicate`），`dependsOn` 必须已注册且不能依赖自身（`capability/invalid`）；`attach` 要求依赖已挂（`capability/dependency-missing`）且未重复挂载（`capability/already-attached`）；`detach` 检查已挂能力依赖（`capability/in-use`）；`unregister` 检查注册依赖与已挂 Item；依赖均为直接依赖；`create` 的 `capabilities` 同样校验依赖并去重保序。
- **派生与 include**：`progress` 只统计 `status === 'done'` 的子项，`total` 含全部子项，`ratio = total === 0 ? 0 : done / total`；`derive(item, ctx)` 在读取时计算，不进 `fields`、不落库；`get` / `list` 的 `include` 为已挂且有 `derive` 的能力写入 `derived[capabilityId]`，未挂或无 `derive` 时省略，派生抛错映射为 `capability/derive-failed`；`derive(id, capabilityId)` 只算一条，无派生拒绝 `capability/no-derive`；`ctx.list` 不带 `include`，避免递归派生。
- **事件**：端口写入成功后同步投递，按写入顺序；`on(event, handler, onError?)` 返回幂等退订函数；订阅者快照遍历，单个订阅者抛错交给自己的 `onError`（未提供则丢弃，`onError` 自身抛错也丢弃），不回滚写入、不打断其他订阅者，也不进入错误码表；负载不含派生值。
- **requestId 幂等**：仅 `create` 支持；同一 `requestId` 且签名（`title`、`status`、`parentId`、`capabilities`、`fields`、`actor` 稳定序列化）一致时返回首次 Item，签名不同拒绝 `item/conflict`；内存 service 保留最近 1024 条。
- **rev 乐观锁**：`create` 置 `rev = 1`；每个写操作 `rev + 1` 并更新 `updatedAt`；`update` 的 `expectedRev` 不匹配拒绝 `item/conflict`；端口 `put` 拒绝 `rev` 不大于当前值（`item/conflict`）。
- **查询**：过滤条件与 `where` 为 AND；`capability` 数组要求全部已挂；未声明的 `where` / `orderBy` 路径、非法操作符、越界 `limit` 拒绝 `item/invalid`；`orderBy` 缺省 `createdAt` + `id` 升序，缺失值排在末尾；游标为 base64url JSON 数组，取严格大于游标键的项，`next` 是下一页 `cursor`。
- **存储端口**：每个写方法原子，Item 与事件同成功或同失败；端口不分配 id、不生成事件、不校验字段、不解释 `fields`；事件只追加且不可修改，端口分配单调递增 `seq`；不提供 `delete`；`readEvents` 按 `seq` 升序，`since` 取 `seq > since`，`next` 为末条 `seq`。
- **actor**：每个写方法必填 `actor` 并进入事件负载；它是服务端输入，远程 DTO 不暴露。

## 已知限制

- 只有内存实现（`MemoryItemStore`），无持久化 provider；`@matter/item-store` 属于后续包。
- 不提供 `delete`；取消用 `canceled`，重复用 `duplicate`（仅状态语义，无 `duplicateOf` 字段），事件流只追加。
- 内核不含远程契约层：HTTP/Typert/SSE 由 `@matter/item-controller` 提供，`Capability.derive` 不过远程边界。
- 单进程单 service：`ITM-<n>` 计数器与 `requestId` 幂等记录只在内存，跨进程不共享。
- 业务包覆盖率门禁 `package-coverage` 已接入 `tests` 聚合，要求 `packages/*/*/src/**/*.ts` 每个文件四维 100%；前端 `@matter/ui-matter` 提供 mock 与 remote 适配层、三视图 view model 投影。
