# M4 · bots 隔离宿主真机验证证据（WP3 Node / WP4 浏览器）

验证日期：2027-01-01

一句话结论：M4 WP3 Node 真机验证通过——隔离 DSH 0.4.0-rc.1 宿主同时挂载 `@matter/item-controller/host`、`@matter/bot-controller/host` 与验证专用脚本化 LLM 适配器插件，在无外网、无模型凭据下驱动真实 `ctx.agents` / `dsh-agent-loop` 完成场景 A 成功、B 失败一次重试成功、C 失败耗尽升级决策并回答、D `actor` 伪造被剥离，32 项断言全部通过，退出码 `0`。M4 WP4 浏览器真机验证通过——同一隔离宿主挂 `@matter/ui-matter`，无头 Chrome 经真实 UI 验证 Bots 面板、Item 详情「活动」页签（指派 / 派活 / 1s 轮询 / 合并 Timeline / 证据折叠）、`[m4:fail-once]` 重试、`[m4:fail-always]` 升级决策并回答、390px 窄容器与明暗主题对比，42 项断言全部通过，退出码 `0`，无 pageerror / console error / 外部网络请求；真机暴露并修复 1 处前端缺陷（嵌入远程 Item client 时未创建同源 Bots client）。

## 环境与驱动结论

| 项 | 值 |
|---|---|
| 宿主 CLI | `/tmp/dsh-bots-rc1-cli/node_modules/.bin/dsh`，`0.4.0-rc.1` |
| Node | `v24.13.1` |
| 隔离根 | `<tmpdir>/m4-host`（`HOME=<root>/home`、`DSH_HOME=<root>/dsh-home`、profile `m2a`；结束停止宿主并删除临时 root，不触碰真实 `~/.dsh`） |
| 挂载方式 | `assembleHost({ withBots: true, withScriptedLlm: true })`：overlay `insert` 追加 `matter-bot-controller` 与 `matter-scripted-llm`（`@matter-verification/scripted-llm/host`），并把 `default-workspace/verification/M4/scripted-llm-plugin/` 链接进 profile `node_modules` |
| 脚本化适配器 | 验证专用插件 `scripted-llm-plugin/index.mjs`（不进入任何发布包）在 `apply(ctx)` 调用 `ctx.llm.registerAdapter(['matter-scripted'], adapter)`；结构上实现 `providerInfo` / `providerRetryPolicy`（0 次重试）/ `resolveModel` / `prepareCall` / `stream(options)`，按 `StreamChunk` 协议产出 `block-start` / `text-delta` / `block-end` / `usage` / `finish` |
| 脚本标记 | 适配器读取 user 消息里的 `[m4:fail-once]`（按 `sessionId` 去掉尝试后缀聚合：该 Run 第 1 次模型调用返回错误 finish，第 2 次正常文本）与 `[m4:fail-always]`（每次错误 finish）；无标记返回固定文本 `M4 scripted run complete…`；Bot 记录填 `provider: 'matter-scripted', model: 'scripted'` |
| 真实调用链 | `matterBots/dispatch` → `BotRuntime` → `DshBotWorker` → 真实 `ctx.agents.create({ sessionId: 'matter-<runId>-<attempt>', meta: { cwd: <bot home> }, agentOptions: { provider: 'matter-scripted', model: 'scripted' } })` → `agent.followup(prompt)` → 真实 `dsh-agent-loop` 调 `ctx.llm.prepareCall` 命中脚本化适配器 → `whenIdle()` → 读 `session.readEvents()`（`assistant/message` / `turn/end`）→ `dispose()`；会话持久化为 `DSH_HOME/sessions/**/session.v4.jsonl.zstd`，结束后经 `session/events` 冷读回真实事件 |
| 证据运行 | `node default-workspace/verification/M4/run-m4.mjs`（退出码 `0`，32/32 通过） |

## 逐项验证结果

1. **宿主与契约**：宿主启动 `~1.3s`，`/connect?token=...` 返回 `302` 并下发 1 个 Cookie；`capabilities()` 含第 12 个内置 capability `assignment`（`version: 1`）；`matterBots` 与 `matterItems` RPC 正常。
2. **场景 A（成功）**：`createBot`（`BOT-1`，`provider: 'matter-scripted', model: 'scripted'`）→ 创建 Item（`open`）→ `assign`（挂 `assignment`、`assignee: 'BOT-1'`）→ `dispatch`（`RUN-1`，`queued`、`attempts: 0`、默认 `maxAttempts: 2`）→ 轮询 `getRun` 到 `succeeded`。断言：`attempts = 1`、`sessionId = matter-RUN-1-1`、`summary` 与 `evidence`（含 `kind: 'session'` 指向 `matter-RUN-1-1`）非空；Item 状态经事件序列 `open → in_progress → done`，两次状态更新 `actor = bot:BOT-1`；Item `item/created` 与 `capability/attached` `actor = user:owner`；Run 事件序列 `run/queued(user:owner, attempt 1) → run/started(bot:BOT-1, sessionId) → run/succeeded(bot:BOT-1, sessionId, summary, evidence)`；`session/events` 冷读 `matter-RUN-1-1` 含 `turn/start` / `step/start` / `user/message`（含派活 prompt 与 Item id/标题）/ `assistant/message`（文本与 `provider: 'matter-scripted', model: 'scripted'`）/ `step/end` / `turn/end(completed)`，磁盘 `session.v4.jsonl.zstd` 非空；Item + Run + Session 三路合并 Timeline 25 条、同刻排序 `item → run → session`。
3. **场景 B（重试）**：instructions 带 `[m4:fail-once]`、`maxAttempts: 2`；第 1 次会话 `matter-RUN-2-1` 返回错误 finish（会话含 `assistant/attempt`、`turn/end(error)`、无 `assistant/message`），Run 回 `queued` 并立即重试，第 2 次会话 `matter-RUN-2-2` 成功。断言：`status = succeeded`、`attempts = 2`、`sessionId = matter-RUN-2-2`；Run 事件序列 `run/queued → run/started → run/failed(willRetry: true, worker/failed) → run/queued(attempt 2, bot:BOT-1) → run/started(sessionId matter-RUN-2-2) → run/succeeded`；两条 `run/started` 指向两个不同会话；两个会话均落盘且可通过 `session/events` 读取；Item 重试不重复置 `in_progress`（仅两次状态更新）。
4. **场景 C（升级与回答）**：instructions 带 `[m4:fail-always]`、`maxAttempts: 2`；两次尝试均失败后 `status = escalated`、`attempts = 2`、`sessionId = matter-RUN-3-2`、`escalationItemId = ITM-4`，失败会话 `matter-RUN-3-1` / `matter-RUN-3-2` 均落盘。升级 decision Item：`title = 升级：M4 scenario C: escalation decision`、`parentId = null`、`fields.decision = { kind: 'decision', state: 'open', prompt: 'ITM-3 的执行失败：worker/failed …（run: RUN-3, session: matter-RUN-3-2）', options: ['retry','cancel'], recommended: 'retry', sessionId: 'matter-RUN-3-2' }`；`item/created` `actor = bot:BOT-1`；Needs-you 队列（`decision.state eq open`）含该 Item 1 条；`matterItems/answer`（owner）回答 `retry` 后 open 队列清空、历史队列 1 条，回答事件 `actor = user:owner`、`changed: ['fields.decision']`；`run/escalated` 事件存在且 `decisionItemId` 一致。
5. **场景 D（伪造）**：`createBot` 请求夹带 `actor` / `owner: 'bot:BOT-1'` → 返回 `BOT-2` 的 `owner = user:owner`，`bot/created` `actor = user:owner`；创建 Item 夹带 `actor: 'bot:BOT-2'`、`assign` 夹带 `actor: 'bot:BOT-2'`、`dispatch` 夹带 `actor: 'bot:BOT-2'` 与 `botId: 'BOT-2'` 均被剥离/忽略：`assignee = BOT-1`、`Run.botId = BOT-1`、`run/queued` `actor = user:owner`、`run/started` / `run/succeeded` `actor = bot:BOT-1`；全量审计所有 Bot 与 Item 事件：`bot:*` actor 只出现在 runtime 驱动的 `run/started` / `run/failed` / `run/succeeded` / `run/escalated`、重试 `run/queued(attempt > 1)`、状态推进 `item/updated(changed status)` 与升级 decision `item/created`，无任何 `bot:BOT-2` 事件；宿主清理前存活，`SIGTERM` 后退出且临时 root 删除。
6. **退出码**：全部断言通过时退出码 `0`；失败路径设置 `process.exitCode = 1` 并在证据中记录 `fatal` / 失败清单。

## 浏览器真机验证（WP4）

- 环境与驱动：同一隔离根（`HOME` / `DSH_HOME` / profile `m4-ui`，每轮开始前清理 root 避免旧会话文件冲突），`assembleHost({ withBots: true, withScriptedLlm: true, withUiMatter: true })`；全局 `playwright-core@1.59.1` 以 `channel: 'chrome'` 无头驱动系统 Chrome（1440×900，另测 390×844）。`--dump-config` 退出码 0，item / bot controller、scripted-llm、ui-matter 与 typert-loader 均挂载，stderr 空；宿主启动 ~1.3s，`/connect` 302 下发 1 个 Cookie。
- 种子（经真实 RPC）：`createBot` 创建 BOT-1 店员 Bot（`clerk`）与 BOT-2 调研 Bot（`research`），均 `provider: 'matter-scripted', model: 'scripted'`；创建 ITM-1「撰写上线方案」、ITM-2「失败一次后重试」、ITM-3「失败耗尽升级」（均挂 `document` / `acceptance` / `assignment`，初始未指派）。
- **Bots 面板**：列表显示 2 个 Bot、首项默认选中、名称 / 描述 / folder 与计数「2 个 Bot」；无 Run 时空态「该 Bot 还没有执行记录」；网格左列 `240px`；点刷新触发 `listBots` / `listRuns` 各 +1 次，等待 1.4s 无额外请求（无轮询）；有 Run 后每行 44px，状态点 `done` / `warning` 与状态文案、`RUN-1` / `RUN-2` 已写回证据、切换 BOT-2 看到 `RUN-3` 升级到决策 ITM-4 均正确。
- **成功场景（页面内指派 + 派活）**：打开 ITM-1 → 第四页签「活动」（四页签为 验收 / 证据 / 决策 / 活动）；未指派时「派活」禁用；点负责人打开 Popover 自动聚焦首项 `BOT-1`，选择「店员 Bot」后触发 `item/updated`「指派给 店员 Bot」；点「派活」后状态观察序列 `none → queued → running → succeeded`，1s 轮询期间调用 `getRun` / `events`，终态显示「已完成 第 1/2 次」、最近 `RUN-1` / 会话 `matter-RUN-1-1` / 已写回 1 条证据、Header 状态「已完成」；Timeline 含 `item/created`、`item/updated`（指派 / 状态 → 进行中 / 状态 → 已完成）、`run/queued`、`run/started`、`run/succeeded`，bot actor 为 `tone="info"` 的 `bot:BOT-1` 标签，证据折叠展开列出「会话记录 matter-RUN-1-1」。
- **重试场景**：ITM-2 页面内指派 BOT-1 后，经 RPC 用 `[m4:fail-once] [m4:delay:3500]` 派活并刷新页面；轮询观察到 `running → succeeded`，状态「已完成 第 2/2 次」，Timeline 含两条 `run/started`（`matter-RUN-2-1` / `matter-RUN-2-2`）、`run/failed`「第 1 次失败：worker/failed（将重试）」、`run/queued`「第 2 次尝试重新排队」与 `run/succeeded`「第 2 次成功 · 证据 1 条」。
- **升级场景**：ITM-3 页面内指派 BOT-2 后，经 RPC 用 `[m4:fail-always]` 派活并刷新；Run 终态 `escalated`（`RUN-3`，`escalationItemId = ITM-4`），Timeline 含两次 `run/failed` 与 `run/escalated`；「决策」页签出现升级 decision 卡（标题「升级：失败耗尽升级」、默认选中推荐项 `retry`），点「提交 Enter」回答后卡片「已回答」、chip「决策 待回答 0」，RPC 读回 `decision.state = answered` / `answer = retry` 且 open 决策队列为空。
- **390px 窄容器**：Bots 面板上下堆叠（列表 y=108 bottom=260，最近执行 y=511，同 x=24，宽 342），无横向溢出；活动页签侧栏宽 350，7 条 Timeline 行零溢出，文档无横向滚动。
- **明暗主题**：切换宿主主题属性 `body[data-ds-dark-theme]` 检查对比度——浅色 bot tag 4.23、正文 18.9、状态文字 18.9；深色 bot tag 6.75、正文 15.03、状态文字 15.03；背景由 `rgb(255,255,255)` 切到 `rgb(21,21,23)`，状态点绿色 `rgb(34,197,94)` 在两组背景上均可见。
- **健康与离线**：无 pageerror、无 console error、无外部网络请求；宿主结束前存活并由脚本 `SIGTERM` 停止。
- **GIF**：`.playwright-mcp/m4-wp4/m4-demo.gif`（gitignored）——1200×750、219 帧、时长 21.9s（源录屏 580 帧 / 29.9s，1.5× 加速、结尾停留 2s、10fps、128 色、上限 5 MiB），1,859,692 字节；15 张截图在 `screenshots/`（`00-bots-empty.png` 到 `14-activity-dark.png`）。

## 真机暴露并修复的缺陷

1. **WP4 浏览器真机**：从 Matter 主面板列表进入详情时，`MatterMainPage` 把自己创建的远程 Item client 作为 `client` 传给 `DocumentDetailPage`；`DocumentDetailPage` 原先只在 `providedClient === undefined` 时创建默认 Bots client，导致嵌入场景下负责人按钮禁用、无法指派。修复为识别远程 Item client（带 `subscribeEvents`）时同样创建同源 `createRemoteMatterBotsClient`，并补 `document-detail-bots.spec.tsx` 回归测试（断言 `listBots` / `listRuns` / `events` 请求与指派按钮可用）。
2. **WP3**：无 `@matter/bot` / `@matter/bot-controller` 产品缺陷暴露；仅扩展验证装配 `assemble.mjs` 支持 `withScriptedLlm` 挂载（默认关闭，不改变既有脚本行为）并新增验证脚本与证据。验证用脚本化适配器新增默认 1500ms 成功延迟与 `[m4:delay:<ms>]` 标记（仅验证插件，便于浏览器轮询观察 `running`）；已重跑 WP3 刷新 `transcript.json` / `session-records.json` / `timeline.json` / `wp-m4-output.txt` / `host-log.txt`，32/32 通过。

## 证据文件

| 文件 | 内容 |
|---|---|
| `README.md` | 本文件：日期、环境、驱动结论、逐项结果、复现与偏差 |
| `run-m4.mjs` | 隔离宿主装配、场景 A–D、会话事件读取、三路 Timeline 合并与证据落盘（token / Cookie 脱敏，失败也落盘） |
| `scripted-llm-plugin/` | 验证专用脚本化 LLM 适配器插件（`package.json` + `index.mjs`，含 `[m4:fail-once]` / `[m4:fail-always]` / `[m4:delay:<ms>]` 与默认 1500ms 成功延迟），不进入发布包 |
| `run-m4-browser.mjs` | WP4 浏览器验证脚本：隔离宿主装配、RPC 种子、无头 Chrome 真实 UI 操作、截图、CDP 录屏与 GIF 编码（token / Cookie 脱敏，失败也落盘） |
| `record.json` | WP4 浏览器 42 项断言、种子、Run / Timeline / Bots 面板 / 390px / 主题实测值、浏览器错误 / 警告 / 外部请求、GIF 摘要 |
| `browser-output.txt` | WP4 浏览器脚本完整终端输出（42 项 PASS/FAIL 与汇总） |
| `browser-host-log.txt` | WP4 浏览器隔离宿主启动日志（launch token 已脱敏） |
| `screenshots/` | WP4 15 张截图：`00-bots-empty.png`、`01-item-unassigned.png`、`02-assignee-popover.png`、`03-run-running.png`、`04-run-succeeded.png`、`05-evidence-expanded.png`、`06-retry-running.png`、`07-retry-succeeded.png`、`08-escalated.png`、`09-escalation-decision.png`、`10-decision-answered.png`、`11-bots-with-runs.png`、`12-bots-narrow.png`、`13-activity-narrow.png`、`14-activity-dark.png` |
| 录制产物 | GIF 与原始帧 / 中间视频位于 gitignored 路径 `.playwright-mcp/m4-wp4/`（`m4-demo.gif`、`demo.mp4`、`frames/`）；不提交进分支，PR 描述写本地路径（当前 `gh 2.92.0` 不支持 `--attach`） |
| `transcript.json` | 完整运行记录：环境、Bot / Item / Run、Item 与 Run 事件、会话摘要、时间线与全部检查（token / Cookie 已脱敏） |
| `session-records.json` | 各场景真实 DSH 会话事件摘要（事件类型序列、user / assistant 消息、assistant/attempt finish、turn/end、落盘文件） |
| `timeline.json` | 场景 A–D 的 Item + Run + Session 三路合并 Timeline |
| `host-log.txt` | 宿主启动日志（launch token 已脱敏） |
| `wp-m4-output.txt` | 验证脚本完整终端输出（32 项 PASS/FAIL 与汇总） |
| `gates.txt` | 本地门禁结果（`pnpm run check-all`） |
| `wp2-dump-config.txt` | WP2 已生成的 `--dump-config` 与 `matterBots` RPC 探针证据（保留） |

## 复现

```sh
pnpm run generate:typert
pnpm --filter @matter/item-controller build
pnpm --filter @matter/bot-controller build
node default-workspace/verification/M4/run-m4.mjs
pnpm run build:client
node default-workspace/verification/M4/run-m4-browser.mjs
```

可用 `--dsh <bin>`（或 `M2A_DSH_BIN`）、`--root <dir>`、`--evidence <dir>` 覆盖；浏览器脚本另支持 `--work <dir>`；`--keep` 保留隔离目录排查。若 `playwright-core` 不在全局 npm 树，可设 `M3A_PLAYWRIGHT_CORE` 指向其安装目录。

## 偏差与范围说明

- 脚本化适配器正常路径只产出文本 assistant 消息，不触发 `deliverables/presented` 工具事件，因此真机证据为 `kind: 'session'` 一条；`deliverables/presented` → `kind: 'deliverable'` 的提取规则由 `@matter/bot-controller` 单测覆盖。
- 场景 C 中宿主在 Run 终态 `escalated` 后仍保持 `Item.status = in_progress`（失败不自动回滚 Item 状态，符合 §5.2）；Run 的 `sessionId` 取最近一次失败会话 `matter-RUN-3-2`。
- WP4 浏览器验证覆盖真实 UI 指派 / 派活 / 活动 Timeline / Bots 面板 / 升级决策与回答 / 390px / 明暗主题与 GIF；脚本化适配器仅在验证 profile 挂载，默认 1500ms 成功延迟用于让 1s 轮询可观察 `running`，`[m4:delay:<ms>]` 覆盖重试场景时长（不动生产代码）。
- 浏览器种子 Item 在 `create` 时即挂 `assignment`（空字段），页面内指派走 `setFields` 产生 `item/updated`（changed `fields.assignment`），与线框「指派给 …」一致；未挂能力的首次指派走 `capability/attached`，Timeline 显示「挂载能力 assignment」。
- 重试 / 升级场景通过 RPC 带 instructions 派活后点详情顶栏「刷新」载入活跃 Run，再由页面 1s 轮询到终态；正常成功场景走页面「派活」按钮（无 instructions）。
- 明暗主题检查通过宿主 shell 的主题属性 `body[data-ds-dark-theme]` 切换（与 DSH boot-theme 写入的属性一致），检查状态点、actor 标签与正文/状态文字计算对比度。
- 浏览器脚本启动前清理隔离 root，避免失败运行残留的 `DSH_HOME/sessions` 与复用 `matter-RUN-<n>-<attempt>` 会话 id 冲突；结束时 `process.exit` 显式退出，防止未关闭连接挂住进程。
- 本机 `gh 2.92.0` 不支持 `gh pr create --attach`，GIF 仅保留在本地 gitignored 路径并在 PR 描述中披露；未安装任何新软件。
