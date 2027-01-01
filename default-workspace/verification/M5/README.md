# M5 · 外部执行体隔离宿主真机验证证据（WP3 Node）

验证日期：2027-01-01

一句话结论：M5 WP3 Node 真机验证通过——隔离 DSH 0.4.0-rc.1 宿主挂载 `@matter/item-controller/host`、`@matter/bot-controller/host` 与 `@matter/external-controller/host`，独立进程 `fake-external-system.mjs` 以真实回环 HTTP（无 DSH Cookie，仅 Bearer `receiptToken`）调用 `POST /api/matterExternal/callback`，覆盖成功、拒绝/失败升级、逾期升级、幂等/乱序、伪造与隔离五类场景，43 项断言全部通过，退出码 `0`；未暴露产品实现缺陷。

## 环境与驱动结论

| 项 | 值 |
|---|---|
| 宿主 CLI | `/tmp/dsh-bots-rc1-cli/node_modules/.bin/dsh`，`0.4.0-rc.1` |
| Node | `v24.13.1` |
| 隔离根 | `<tmpdir>/m5-host`（`HOME=<root>/home`、`DSH_HOME=<root>/dsh-home`、profile `m2a`；结束停止宿主与模拟外部系统并删除临时 root，不触碰真实 `~/.dsh`） |
| 挂载方式 | `assembleHost({ withBots: true, withExternal: true })`：overlay `insert` 追加 `matter-external-controller` 与 `matter-bot-controller`，`typert-loader.config.packages` 列出 `@matter/external-controller`（`withExternal` 默认 false） |
| 模拟外部系统 | 独立 Node 进程 `fake-external-system.mjs`，只用 `node:http` / `node:readline`；与 runner 用 stdin/stdout NDJSON 协议通信（`sequence` 多条回执或单条 HTTP 请求），从不读取 Cookie，请求不带到 DSH 认证面 |
| 真实调用链 | owner RPC `matterExternal/createExecutor`、`matterExternal/dispatch`、`matterExternal/getTask`、`matterExternal/listTasks`、`matterExternal/events`、`matterItems/*` → 独立进程经真实 HTTP `POST /api/matterExternal/callback` → DSH `webServer` exact 路由（`auth: 'anonymous'`）→ 每任务 token SHA-256 查表 → `ReceiptService.applyReceipt` → 任务/事件原子写入、Item 状态推进、升级 decision 创建；逾期由宿主 1000ms sweeper 与回执前检查两条路径触发 |
| 证据运行 | `node default-workspace/verification/M5/run-m5.mjs`（退出码 `0`，43/43 通过） |

## 逐项验证结果

1. **宿主与契约**：宿主启动 `~1.4s`，`/connect?token=...` 返回 `302` 并下发 1 个 Cookie；12 个内置 capability 不变（含 `assignment` v1）；`matterExternal/createExecutor` 创建 `EXT-1`（`type: 'system'`、`owner: 'user:owner'`）。
2. **场景 A（成功）**：创建 Item（`open`）→ `dispatch` 返回 `TASK-1` 与 43 字符 base64url `receiptToken`（明文只在此次响应出现）→ 模拟外部系统经真实 HTTP 发 `accepted(seq 1)` → `in_progress(seq 2)` → `completed(seq 3)`（summary + 合同 URL `deliverable` 与验收报告文本 `text` 两条 evidence），三次回调均 `200` 且 `cache-control: no-store`。断言：任务 `completed`、`lastReceiptSeq = 3`、evidence 两条与回执一致；Item 状态 `open → in_progress → done`，状态推进 actor 依次 `user:owner` / `external:EXT-1`；外部事件序列 `external/dispatched(user:owner) → external/accepted → external/progress → external/completed(external:EXT-1)`；外部派单未创建 Run、不改 `assignment`；Item + Run + External + Session 四源合并 Timeline 7 条（item 3、external 4），含 external 完成条目与两条证据。
3. **场景 B（拒绝/失败升级）**：两条 Item 分别回收 `rejected`（`TASK-2`、`summary: 外部系统拒绝：资源不足`）与 `failed`（`TASK-3`、`summary: 执行失败：脚本错误`），均 200 并进入终态；外部事件 `dispatched → rejected/failed → escalated`，最终 actor `external:EXT-1`、升级事件 `system`；各自创建 decision Item（`actor 'system'`、`title = 升级：<item.title>`、`options ['retry','cancel']`、`recommended 'retry'`、`prompt` 含 Item id / `TASK-<n>` / `EXT-1` / 原因与摘要、`parentId = null`、无 `sessionId`），需要你队列（`decision.state eq open`）可见；`matterItems/answer` 回答 `retry` 后 open 队列清空、answered 历史 1 条（拒绝）/ 2 条（两条都答完），不自动重派（任务仍 1 条），Item 保持 `in_progress`。
4. **场景 C（逾期升级）**：C1 派单 `TASK-4`（`deadlineAt = now + 150ms`），宿主 sweeper 将其转 `overdue`、`lastReceiptSeq = 0`，事件 `dispatched → overdue(system) → escalated(system, reason overdue)`，decision 创建（`actor system`、prompt 含 `TASK-4` / `EXT-1` / `逾期`、无 `sessionId` / `parentId`）；迟到 `completed(seq 1)` 回执 409 `external/task-closed` `{ taskId: 'TASK-4', status: 'overdue' }`，无新事件、不写 `external/completed`、任务与 Item 状态不变、升级只发生一次。C2 派单 `TASK-5`（`deadlineAt = now + 100ms`），回执前任务仍为 `dispatched`（实测走回执前检查路径）：迟到 `completed` 409 `external/task-closed`，先写 `overdue` + `escalated` 与 decision 再拒绝，不写 `completed`。
5. **场景 D（幂等/乱序）**：`TASK-6`：`accepted(seq 1)` 200；同 `seq 1` 重复回执 200 且事件数 2 不变；`in_progress(seq 2)` 200 事件数 3；旧 `seq 1` 回执 200 no-op，状态保持 `in_progress`、`lastReceiptSeq = 2`、事件仍 3；更高 `seq 3` 的 `accepted`（状态回退）409 `external/transition-invalid` `{ taskId, from: 'in_progress', to: 'accepted' }` 且不更新 `lastReceiptSeq`；`completed(seq 4)` 200（Item `done`）；完成后更高 `seq 5` 回执 409 `external/task-closed` `{ status: 'completed' }`，同 `seq 4` 重复 200 no-op，事件数保持 4。
6. **场景 E（伪造与隔离）**：缺 token 401 `missing-token`、错 token 401 `invalid-token`（均 `cache-control: no-store`）；拿 `TASK-1` token 改 `TASK-6` 403 `external/token-mismatch` `{ taskId: 'TASK-6' }` 且目标任务事件不变；夹带 `actor` / `executorId` / 未知字段均 400 `external/invalid` 并指向对应 field；body 70,000 字节 413 `external/invalid` `field: 'body'`；GET/PUT 非 POST 405 `external/invalid` `field: 'method'` + `allow: POST`；用 `receiptToken` 调 `/api/matterItems/list` 与 `/api/matterBots/listBots` 均被 DSH 认证拒绝为 401（owner Cookie 调 `listBots` 正常）；全量审计 22 条 Item 事件与 21 条外部事件，actor 只出现 `user:owner` / `external:EXT-1` / `system`，无 `bot:*` 伪造，Bot 事件流为空；token 在 `getTask` / `listTasks` / `events` / 事件 payload / 宿主日志 / 证据文件中零出现，证据文件写后回读扫描 0 泄漏。
7. **退出码与清理**：全部通过退出码 `0`（失败路径 `process.exitCode = 1` 并记录 `fatal` / 失败清单）；模拟外部系统与宿主均被停止，临时 root 删除，宿主结束前存活。

## 真机暴露并修复的缺陷

无产品实现缺陷暴露；未修改 `@matter/external`、`@matter/external-controller` 或 `assemble.mjs`。只新增验证脚本与证据（首轮脚本自身两处断言笔误已修正：C1 队列数量、D 变量名，不涉及产品代码）。

## 证据文件

| 文件 | 内容 |
|---|---|
| `README.md` | 本文件：日期、环境、驱动结论、逐项结果、缺陷与偏差说明 |
| `run-m5.mjs` | 隔离宿主装配、模拟外部系统进程驱动、场景 A–E 断言、四源 Timeline 合并、证据落盘（token / Cookie / launch token 脱敏，失败也落盘） |
| `fake-external-system.mjs` | 独立 Node 模拟外部系统进程：stdin/stdout NDJSON 协议，真实回环 HTTP 调回调路由（无 Cookie，仅 Bearer token），支持多步 `sequence` 与任意单请求 |
| `transcript.json` | 完整运行记录：环境、执行体、场景 A–E、RPC 调用、模拟外部系统请求摘要、审计与泄漏扫描、43 项检查（敏感值已脱敏） |
| `timeline.json` | 场景 A/C/D 的 Item + Run + External + Session 四源合并 Timeline |
| `host-log.txt` | 宿主启动日志（launch token 已脱敏） |
| `wp-m5-output.txt` | 验证脚本完整终端输出（43 项 PASS/FAIL 与汇总） |
| `gates.txt` | 本地门禁结果（`pnpm run check-all`） |
| `wp2-dump-config.txt` | WP2 已生成的 `--dump-config` 与回调可达探针证据（保留） |

## 复现

```sh
pnpm run generate:typert
pnpm --filter @matter/item-controller build
pnpm --filter @matter/bot-controller build
pnpm --filter @matter/external-controller build
node default-workspace/verification/M5/run-m5.mjs
```

可用 `--dsh <bin>`（或 `M2A_DSH_BIN`）、`--root <dir>`、`--evidence <dir>` 覆盖；`--keep` 保留隔离目录排查。

## 偏差与范围说明

- 场景 B 按 `rejected` 与 `failed` 各创建一条 decision 并分别回答 `retry`：拒绝后 open 队列清空、历史 1 条；失败后再次验证 open 队列可见、回答后清空、历史 2 条，覆盖规格中两种升级原因与“队列清空 / 历史”语义。
- 场景 C 覆盖 sweeper 与回执前检查两条逾期路径；C1 等 sweeper 转 `overdue` 后再发迟到完成回执（无新事件），C2 在任务仍活跃时发迟到完成回执（先写 `overdue` / `escalated` 再拒绝，不写 `completed`）。
- WP3 只做 Node 真机验证，不包含 WP4 浏览器 UI 验证与 Timeline 前端投影改动；验证脚本内按规格 §7 约定合并四源 Timeline（同刻排序 `item → run → external → session`），外部执行体不产生 DSH 会话与 Run，故四源中 Run / Session 为空。
- 证据中所有 receipt token、Cookie、launch token 均已脱敏；`transcript.json` 只保留 token 长度与形状标记，不保存明文。
