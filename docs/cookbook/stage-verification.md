# 阶段真机验证

> 定位：每个阶段结束时的真机验证步骤与证据要求。验收标准归属[产品规划](../design/product-plan.md) §6；本页只写怎么验、留什么证据。

## 0. 通用要求

1. 从干净状态开始：`corepack pnpm install` 后按各期步骤执行。
2. 证据形式：终端输出、测试报告、截图或录屏 GIF（前端用 `record-browser-gif`）。
3. 证据归档到 `default-workspace/verification/<期>/`；结论写回本页对应小节。
4. 判定只认可观察的事实（输出、状态变化、截图）；「跑通了」不算通过。
5. 未通过项登记为待办，不带着红项进入下一期。

## M0 · 清基线

1. 干净 clone 后 `corepack pnpm install`。
2. 依次跑 `typecheck`、`check:docs`、`doc-sync`、`hygiene`、`test:gates`、`gate:tests`、`packages:fixtures`、`catalogs:fixtures`、`governance:fixtures`。
3. 确认 `packages`、`catalogs`、`governance` 的失败只来自「`packages/` 下没有包」。
4. 证据：CI 绿与本地九项输出。

## M1 · 内核

1. `pnpm run demo:item`：输出里出现创建的 Item、已挂能力、`progress` 派生值；摘掉能力后形状变化。
2. 契约序列化测试通过：无函数、`Date`、`Map`、`Set`；错误 `details` 可序列化。
3. 跑 `typecheck`、`typecheck:packages`、`packages`、`check:docs`、`hygiene`。
4. 前端：跑 client 门禁与单测；确认三视图原型用 mock 适配层渲染（本阶段无真机）。
5. 证据：demo 输出、测试报告、门禁输出。

## M2a · 远程契约层

1. 起最小 DSH Web 宿主并挂上 `@matter/item-controller`。
2. 在另一进程用生成的 remote client 创建、更新、查询 Item；确认字段与派生值正确。
3. 订阅 SSE；断线后用 `since` 重放，确认不重不漏。
4. 触发一次冲突与一次字段错误，确认客户端拿到 `code` 与 `details`。
5. 在请求里伪造 `actor`，确认服务端使用认证上下文的 actor。
6. 前端：用 `@matter/ui-matter` 的 remote 适配层（`createRemoteItemClient`）在另一进程经远程契约取数据并生成三视图 view model；浏览器 React 渲染与录屏归 M3a。
7. 证据：两端日志、重放记录、错误输出、三视图投影输出。

## M2b · 决策与时间线

1. `pnpm --filter @matter/item-controller build` 后跑 `node packages/api/item-controller/scripts/m2a-host/run-m2b.mjs --evidence default-workspace/verification/M2b`：隔离宿主挂载 `decision`，创建 decision / question / approval 三条 Item，Needs-you 队列经 `toDecisionQueueViewModel` 投影出 3 张卡。
2. 逐条 `answer`（含非法选项与重复回答拒绝），确认 open 队列为空、历史队列 3 条；`events({ itemId })` 回溯回答事件 `actor` / `at` / `changed`，`events({ since, limit })` 分页不重不漏，`toTimelineViewModel` 与 `toEvidenceViewModel` 合并断言。
3. 前端：`decision-views.ts` 投影在 Node 侧验证；浏览器决策卡、Timeline / Evidence 页签渲染与录屏归 M3a。
4. 证据归档到 `default-workspace/verification/M2b/`：`README.md`、`wp-m2b-output.txt`、`transcript.json`、`host-log.txt`、`gates.txt`。

## M3a · 呈现（列表 / 表格 / 看板 + 文档详情）

1. 浏览器里对同一批 Item 切换三种视图。
2. 打开文档详情，编辑正文，嵌入一个 Item 视图。
3. 证据：录屏 GIF。

## M3b · 呈现（进度 / 日历 / 卡片 / 地图）

1. 依赖关系与 geo 能力就位后，切换四种视图。
2. 地图用真实坐标；进度用真实子项状态。
3. 证据：录屏 GIF。

## M4 · bots

1. `pnpm run generate:typert`、`pnpm --filter @matter/item-controller build`、`pnpm --filter @matter/bot-controller build` 后跑 `node default-workspace/verification/M4/run-m4.mjs`：隔离 `HOME` / `DSH_HOME` / profile，挂两个 host 与 `default-workspace/verification/M4/scripted-llm-plugin/` 脚本化 LLM 适配器，断言场景 A 成功、B `[m4:fail-once]` 重试成功、C `[m4:fail-always]` 升级 decision 并 `answer`、D 伪造 `actor` 被剥离，退出码 `0`。
2. 确认真实 DSH 会话事件经 `session/events` 可读（`user/message`、`assistant/message`、`turn/start`、`step/start`）、Item 状态 `todo → in_progress → done`、Run 事件序列完整、三路 Timeline 合并（item / run / session）。
3. 证据归档到 `default-workspace/verification/M4/`：`README.md`、`run-m4.mjs`、`transcript.json`、`session-records.json`、`timeline.json`、`host-log.txt`、`wp-m4-output.txt`、`gates.txt`。
4. `pnpm run build:client` 后跑 `node default-workspace/verification/M4/run-m4-browser.mjs`：同一隔离宿主挂 `@matter/ui-matter`，无头 Chrome 经真实 UI 验证 Bots 面板（列表 / 选中 / 最近 Run / 刷新 / 390px 堆叠）、Item 详情「活动」页签（指派 Popover、派活、1s 轮询到终态、合并 Timeline、证据折叠）、`[m4:fail-once]` 重试、`[m4:fail-always]` 升级决策并回答、明暗主题对比，断言无 pageerror / console error / 外部请求，退出码 `0`。
5. UI 证据归档到 `default-workspace/verification/M4/`：`run-m4-browser.mjs`、`record.json`、`browser-output.txt`、`browser-host-log.txt`、`screenshots/*.png`；录屏 GIF 在 `.playwright-mcp/m4-wp4/m4-demo.gif`（gitignored）并在 PR 披露。

## M5 · 外部执行体

1. `pnpm run generate:typert`、`pnpm --filter @matter/item-controller build`、`pnpm --filter @matter/bot-controller build`、`pnpm --filter @matter/external-controller build` 后跑 `node default-workspace/verification/M5/run-m5.mjs`：隔离 `HOME` / `DSH_HOME` / profile，`assembleHost({ withBots: true, withExternal: true })` 挂 `@matter/external-controller/host`，独立进程 `fake-external-system.mjs` 经真实回环 HTTP 调 `POST /api/matterExternal/callback`（无 Cookie，仅 Bearer `receiptToken`）。
2. 确认一个 Item 能派给外部执行体并收回证据：`run-m5.mjs` 断言场景 A 成功（`accepted → in_progress → completed`、两条证据、Item `todo → in_progress → done`、四源 Timeline 含 external 条目与证据）、B 拒绝/失败升级 decision 并 `answer`、C 逾期由 sweeper 与回执前检查触发并 409、D 幂等/乱序/非法回退/终态拒绝、E 伪造 token / 未知字段 / 超限 / 405 / owner RPC 隔离 / actor 审计与 token 脱敏，退出码 `0`。
3. 证据归档到 `default-workspace/verification/M5/`：`README.md`、`run-m5.mjs`、`fake-external-system.mjs`、`transcript.json`、`timeline.json`、`host-log.txt`、`wp-m5-output.txt`、`gates.txt`（token / Cookie 不落证据）。
4. 前端只读呈现（活动 Timeline 四源、执行区外部任务与禁用 Bot 派活、详情 1s 轮询）由 `@matter/ui-matter` jsdom 单测覆盖，无浏览器验证与 GIF。

## M6 · 插件化

1. 跑 `pnpm run generate:typert`，再构建 `@matter/item-controller`、`@matter/bot-controller`、`@matter/external-controller` 与五个插件包（`pnpm --filter @matter/plugin-<name> build`）。
2. 跑 `node default-workspace/verification/M6/run-m6.mjs`（退出码 `0`）：隔离 `HOME` / `DSH_HOME` / profile `m6`，内核宿主挂三个 controller；阶段 0 基线跑内核场景 A 并产出归一化指纹；阶段 1 用 `dsh plugin --profile m6 add --offline link:<repo>/packages/plugins/<pkg>` 挂团队 / 权限 / 评论 / 通知 / 集成插件，`--dump-config` 断言五行，重跑场景 A 与基线逐字段相等，并验团队、成员权限（只读允许 / 内核写与插件管理拒绝 / SSE 401 / 吊销 401）、评论 actor 与分页、通知挂载扫描与去重 / ack / answered、集成回环 HTTP 成功与 `integration/provider-failed`、M5 匿名回调兼容；阶段 2 逐个 `dsh plugin --profile m6 remove @matter/plugin-<pkg>`（默认 notifications → comments → access → team → integration），每轮重启宿主重跑场景 A 与基线相等、被摘命名空间 404、权限摘掉后成员令牌 401，另以 `disabled: true` patch 验证停用；阶段 3 全摘并确认 profile 与基线等价、指纹一致。
3. 证据归档到 `default-workspace/verification/M6/`：`README.md`、`run-m6.mjs`、`baseline.json`、`transcript.json`、`comparison.json`、`dump-config-*.txt`、`host-log.txt`、`wp-m6-output.txt`、`gates.txt` 与 `fixtures/`（`fake-integration-system.mjs`、`seed-open-decision-plugin/`）；token / Cookie / 端口 / 隔离根脱敏并写后回读零泄漏。

## M7 · 七态与列表视图

1. 跑 `pnpm run generate:typert`，构建三个 controller、五个插件包与 `pnpm run build:client`，再跑 `node .playwright-mcp/web-host/start-web-host.mjs`（清空隔离根、重启并 seed 七态、负责人 / 排期 / 进度样例的宿主）。
2. 跑 `node default-workspace/verification/M7/run-m7-browser.mjs`（退出码 `0`，需刚 seed 的宿主）：无头 Chrome 逐条验证七态分组、行内容与几何、新建条目、行内改状态 / 改标题、打开详情返回、分组折叠持久化、搜索、筛选、排序、显示属性、紧凑密度、刷新、筛选空态、双标签冲突行内错误、成员只读拒绝、加载骨架、明暗主题与 390px 无横向溢出；写操作后刷新确认持久化。
3. 证据归档到 `default-workspace/verification/M7/`：`README.md`、`run-m7-browser.mjs`、`record.json`、`transcript.json`、`wp-m7-output.txt`、`gates.txt` 与 `screenshots/`；GIF 在 `.playwright-mcp/m7-wp3/m7-demo.gif`（1200×750、1.5×、结尾停留 2s、10fps，gitignored）。空态与刷新失败态在已 seed 宿主无法自然触发，由 `@matter/ui-matter` jsdom 单测覆盖并在 `README.md` 说明。
