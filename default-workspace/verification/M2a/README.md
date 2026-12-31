# M2a · 远程契约层验证证据（WP4：隔离宿主 + 跨进程）

验证日期：2026-12-31

一句话结论：M2a WP4 跨进程验证通过——隔离 DSH 0.4.0-rc.1 宿主挂载 `@matter/item-controller/host`，另一进程经 `/connect` 换 Cookie 后完成读/写/派生路径与两类错误断言，SSE 实时流与断线 `since` 重放不重不漏，伪造 `actor` 被剥离并以 `user:owner` 写入事件；29 项断言全部通过，异常项：无（前端三视图真机属 WP5，不在本次范围）。

## 环境

| 项 | 值 |
|---|---|
| 宿主 CLI | `/tmp/dsh-bots-rc1-cli/node_modules/.bin/dsh`，`0.4.0-rc.1` |
| Node | `v24.13.1` |
| 隔离根 | `<tmpdir>/m2a-host`（`HOME=<root>/home`、`DSH_HOME=<root>/dsh-home`、profile `m2a`；运行结束清理，不触碰真实 `~/.dsh`） |
| profile 挂载 | `cordis.patch.yml` 顶层 `insert` 行 `id: matter-item-controller` / `name: '@matter/item-controller/host'`；`typert-loader.config.packages` 含 `@deepseek-ai/dsh-file-reference` 与 `@matter/item-controller`；`node_modules/@matter/item-controller` 链接到仓库包 |
| 宿主启动 | `dsh --profile m2a --no-open --port 0`，本次端口 `61787`，启动耗时 `1297ms`（从 stdout 抓 `http://127.0.0.1:<port>/?token=...`，token 不落盘） |
| 证据运行 | `node packages/api/item-controller/scripts/m2a-host/run-m2a.mjs --evidence default-workspace/verification/M2a` |

## 验证结果（逐项）

1. **配置合成（`--dump-config`）**：controller 行与 `typert-loader` 包列表匹配；stderr 为空，无兼容性拒绝。
2. **认证**：`GET /connect?token=...` 返回 `302` → `./api/remote.mux` 并下发 1 个 Cookie；无 Cookie 的 RPC 与 SSE 请求均返回 `401`。
3. **RPC 读写与派生**：`capabilities` 列出 6 个内置能力且无 `derive`；`create` → `attach children` → `attach progress` → 建 2 个子项 → 子项状态 `open→in_progress→done`；`get(include:['progress'])`、`list(include:['progress'])`、`derive('progress')` 在 2 个子项时得到 `{ done: 0, total: 2, ratio: 0 }`，1 个 done 后得到 `{ done: 1, total: 2, ratio: 0.5 }`；`get` 未命中返回 `null`。
4. **错误映射**：`update` 带过期 `expectedRev` → `item/conflict`，`details: { itemId: 'ITM-1', rev: 3 }`；`attach('cycle', { values: { start: 42 } })` → `item/field-invalid`，`details: { capabilityId: 'cycle', field: 'start', reason: '...' }`。
5. **SSE**：写前建立 `GET /api/v1/events?since=0`，实时收到 `seq 1..7`（`item/created`×3、`capability/attached`×2、`item/updated`×2），帧 `id`/`event`/`data` 一致；断开后写入第 3 个子项（`seq 8`），重连 `?since=7` 只收到 `[8]`，不重不漏；无 Cookie 的 SSE 返回 `401`。
6. **伪造 actor**：`payload.args.request.actor = "user:fake"` 被生成 codec 剥离，创建成功且事件 `payload.actor` 为 `user:owner`（seq 1..7 全为 `user:owner`）；`payload.args` 顶层并列 `actor` 被拒为 `gateway/arguments-invalid`。

## 异常项

无。

## 证据文件

| 文件 | 内容 |
|---|---|
| `script-output.txt` | 验证脚本完整终端输出（29 项 PASS/FAIL 与机器可读汇总） |
| `transcript.json` | 全部 RPC 请求/响应、SSE 帧（含 `id`/`event`/`data` 原文）、伪造 actor 对照、`--dump-config` 行块 |
| `host-log.txt` | 宿主启动日志（launch token 已脱敏） |
| `gates.txt` | 本地门禁结果 |

## 复现

```sh
pnpm --filter @matter/item-controller build
pnpm --filter @matter/item-controller m2a:host
```

等价于 `node packages/api/item-controller/scripts/m2a-host/run-m2a.mjs --evidence default-workspace/verification/M2a`；可用 `--dsh <bin>` 或 `M2A_DSH_BIN` 指定宿主 CLI，`--keep` 保留隔离目录排查。profile 装配单独运行：`node packages/api/item-controller/scripts/m2a-host/assemble.mjs --root <dir>`。

## 范围说明

本次覆盖 M2a 验收第 1–5 项（宿主挂载、跨进程读写与派生、SSE 重放、冲突与字段错误、伪造 actor）；第 6 项前端三视图真机写入属于 WP5，尚未交付。
