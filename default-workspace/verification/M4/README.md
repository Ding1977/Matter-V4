# M4 · bots 隔离宿主 Node 真机验证证据（WP3）

验证日期：2027-01-01

一句话结论：M4 WP3 Node 真机验证通过——隔离 DSH 0.4.0-rc.1 宿主同时挂载 `@matter/item-controller/host`、`@matter/bot-controller/host` 与验证专用脚本化 LLM 适配器插件，在无外网、无模型凭据下驱动真实 `ctx.agents` / `dsh-agent-loop` 完成场景 A 成功、B 失败一次重试成功、C 失败耗尽升级决策并回答、D `actor` 伪造被剥离，32 项断言全部通过，退出码 `0`；真机未暴露 `@matter/bot` / `@matter/bot-controller` 产品缺陷，异常项：无（仅验证脚本自身断言修正）。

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

## 真机暴露并修复的缺陷

无 `@matter/bot` / `@matter/bot-controller` 产品缺陷暴露，产品代码未改；仅扩展验证装配 `assemble.mjs` 支持 `withScriptedLlm` 挂载（默认关闭，不改变既有脚本行为）并新增验证脚本与证据。

## 证据文件

| 文件 | 内容 |
|---|---|
| `README.md` | 本文件：日期、环境、驱动结论、逐项结果、复现与偏差 |
| `run-m4.mjs` | 隔离宿主装配、场景 A–D、会话事件读取、三路 Timeline 合并与证据落盘（token / Cookie 脱敏，失败也落盘） |
| `scripted-llm-plugin/` | 验证专用脚本化 LLM 适配器插件（`package.json` + `index.mjs`），不进入发布包 |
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
```

可用 `--dsh <bin>`（或 `M2A_DSH_BIN`）、`--root <dir>`、`--evidence <dir>` 覆盖；`--keep` 保留隔离目录排查。

## 偏差与范围说明

- 脚本化适配器正常路径只产出文本 assistant 消息，不触发 `deliverables/presented` 工具事件，因此真机证据为 `kind: 'session'` 一条；`deliverables/presented` → `kind: 'deliverable'` 的提取规则由 `@matter/bot-controller` 单测覆盖。
- 场景 C 中宿主在 Run 终态 `escalated` 后仍保持 `Item.status = in_progress`（失败不自动回滚 Item 状态，符合 §5.2）；Run 的 `sessionId` 取最近一次失败会话 `matter-RUN-3-2`。
- 本验证覆盖 Node 侧真实 DSH agent 执行、Remote 契约、事件流与三路 Timeline 投影；浏览器「执行 / 活动」页签、Bots 面板与录屏 GIF 归 WP4。
