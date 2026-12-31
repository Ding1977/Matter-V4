# M2b · 决策队列、回答、Timeline 与 Evidence 验证证据

验证日期：2026-12-31

一句话结论：M2b 真机验证通过——隔离 DSH 0.4.0-rc.1 宿主挂载 `decision` capability，经 `createRemoteItemClient` 与三个 view-model 投影完成三条决策（decision / question / approval）的创建、Needs-you 队列、逐条回答、历史队列、失败路径、事件分页、Timeline 合并与 Evidence 投影，18 项断言（含自检退出码）全部通过，异常项：无。

## 环境

| 项 | 值 |
|---|---|
| 宿主 CLI | `/tmp/dsh-bots-rc1-cli/node_modules/.bin/dsh`，`0.4.0-rc.1` |
| Node | `v24.13.1` |
| 隔离根 | `<tmpdir>/m2b-host`（`HOME=<root>/home`、`DSH_HOME=<root>/dsh-home`、profile `m2a`；复用 `assemble.mjs` 与 M2a 流程；运行结束停止宿主并清理，不触碰真实 `~/.dsh`） |
| 宿主启动 | `dsh --profile m2a --no-open --port 0`，本次端口 `65256`，启动耗时 `1427ms`；`/connect?token=...` 返回 `302` 并下发 1 个 Cookie（launch token 与 Cookie 不落盘） |
| 证据运行 | `node packages/api/item-controller/scripts/m2a-host/run-m2b.mjs --evidence default-workspace/verification/M2b`（退出码 `0`） |

## 验证结果（逐项）

1. **创建三条决策 Item**：`capabilities()` 含 `decision`（第 7 个内置 capability，`version: 1`）；创建 decision（`kind: 'decision'`、`options: ['A','B']`、`recommended: 'A'`、`sessionId: 'ses-m2b-decision'`）、question（`kind: 'question'`、仅 `prompt`）、approval（`kind: 'approval'`、`options: ['approve','reject']`、`recommended: 'approve'`、`sessionId: 'ses-m2b-approval'`）各一条，`state` 均缺省为 `open`，`rev: 1`。
2. **Needs-you 队列**：`list({ capability: 'decision', where: [decision.state eq open], orderBy: [createdAt asc] })` 返回 3 条（`ITM-1`、`ITM-2`、`ITM-3`）；`toDecisionQueueViewModel` 投影出 3 张卡，逐字段断言 `id` / `title` / `kind` / `state` / `prompt` / `options` / `recommended` / `sessionId` / `createdAt` / `updatedAt`，question 卡不造出不存在的可选字段。
3. **逐条回答**：decision 回答 `A`、question 回答自由文本、approval 回答 `approve`；三条均 `state: 'answered'`、`answer` 写入字段、`rev` 由 `1` 增至 `2`。
4. **队列状态**：回答后 open 队列为 0 条；历史队列 `where decision.state eq answered` 返回 3 条，投影卡片 `state` 全为 `answered`。
5. **失败路径**：decision 传 `answer: 'C'`（不在 `options`）→ `RemoteClientError` `item/field-invalid`，`details: { capabilityId: 'decision', field: 'answer', reason }`；已 answered 再回答 → `item/invalid`，`details: { field: 'state' }`。
6. **Timeline 事件读取**：`events({ itemId: ITM-1 })` 返回 `seq [1, 4]` 升序，回答事件 `item/updated`（seq 4）的 `payload` 含 `actor: 'user:owner'`、`at`、`changed: ['fields.decision']`、`item.fields.decision.state: 'answered'`、`answer: 'A'`、`rev: 2`；全局 `events({})` 为 `seq 1..6`，以 `limit: 2` 翻 3 页与全量一致、不重不漏且末页无 `next`；`limit: 0` 与 `limit: 501` → `item/invalid`，`details.field: 'limit'`。
7. **投影合并**：`toTimelineViewModel(itemEvents, 合成 sessionEvents)` 输出 5 条，按时间升序，同刻下 Matter 事件先于 DSH 事件（回答事件在同刻 DSH `deliverables/presented` 之前）；`toEvidenceViewModel(合成 sessionEvents)` 筛出 `presented` 2 条（其中一条带 `description`）与 `changes` 2 条（含 `binary` / `oversized` 标志）。
8. **退出码与宿主清理**：脚本断言全部通过时退出码为 `0`；以 `--selftest` 子进程触发合成断言失败，退出码为 `1`（`FAIL selftestSyntheticFailure`），验证失败路径非 0；宿主结束前存活并由脚本 `SIGTERM` 停止（`hostStopped: true`）。

## 异常项

无。

## 证据文件

| 文件 | 内容 |
|---|---|
| `README.md` | 本文件：日期、环境、逐项结果与复现命令 |
| `wp-m2b-output.txt` | 验证脚本完整终端输出（18 项 PASS/FAIL 与机器可读汇总） |
| `transcript.json` | 创建、队列卡片投影、回答、错误还原、事件分页、Timeline / Evidence 投影与自检结果（token / Cookie 已脱敏） |
| `host-log.txt` | 宿主启动日志（launch token 已脱敏） |
| `gates.txt` | 本地门禁结果 |

## 复现

```sh
pnpm --filter @matter/item-controller build
node packages/api/item-controller/scripts/m2a-host/run-m2b.mjs --evidence default-workspace/verification/M2b
```

可用 `--dsh <bin>` 或 `M2A_DSH_BIN` 指定宿主 CLI，`--keep` 保留隔离目录排查；`--selftest` 单独验证断言失败退出码非 0。

## 范围说明

本验证覆盖 M2b 的 Node 侧契约、状态机、事件流与 view-model 投影（`decision-views.ts`）；浏览器 React 决策卡、Timeline / Evidence 页签渲染与录屏归 M3a。
