# M6 · 插件化隔离宿主挂摘对比真机验证证据（WP6）

验证日期：2027-01-01

一句话结论：M6 WP6 隔离宿主真机验证通过——隔离 DSH 0.4.0-rc.1 宿主挂载内核宿主插件（item / bot / external controller），只用官方 `dsh plugin --profile m6 add --offline link:<repo>/packages/plugins/<pkg>` 与 `remove @matter/plugin-<pkg>` 挂摘五个插件，在阶段 0 基线、阶段 1 全挂、阶段 2 逐个摘除（notifications → comments → access → team → integration）、阶段 3 全摘与独立 `disabled: true` 停用验证中反复重启宿主并重跑固定内核场景 A；归一化内核指纹在全部 8 次对比中逐字段相等（digest `a696b553f1776a3c084376e3a27da0b112ef4bf1f975b7c42ef8d985db9c2e53`，diff 0），插件场景 B–G 全部通过，737 项检查全过，退出码 `0`；未暴露产品实现缺陷，未改动任何内核包或插件包源码。

## 环境与驱动结论

| 项 | 值 |
|---|---|
| 宿主 CLI | `/tmp/dsh-bots-rc1-cli/node_modules/.bin/dsh`，`0.4.0-rc.1` |
| Node | `v24.13.1` |
| 隔离根 | `<tmpdir>/m6-host`（`HOME=<root>/home`、`DSH_HOME=<root>/dsh-home`、profile `m6`）；另用 `<tmpdir>/m6-host-scan` 与 `<tmpdir>/m6-host-disabled` 两个独立 root；结束停止全部宿主并删除三个 root，不触碰真实 `~/.dsh` |
| 内核宿主 | `assembleHost({ root, repo, profileName: 'm6', withBots: true, withExternal: true })` 只装配 `@matter/item-controller`、`@matter/bot-controller`、`@matter/external-controller` |
| 挂载通道 | `dsh plugin --profile m6 add --offline link:<repo>/packages/plugins/<pkg>`（team → access → comments → notifications → integration）；`remove` 使用 `dsh plugin --profile m6 remove @matter/plugin-<pkg>`（pnpm 10.34.9 的 `remove` 不接受 `--offline`，移除只改本地 profile 文件） |
| 集成配置 | 挂载后向 profile `cordis.patch.yml` 追加按 id 覆盖行 `- id: matter-plugin-integration\n  config: {\"exampleEndpoint\":\"http://127.0.0.1:<port>/issue\"}`；`--dump-config` 可见 `exampleEndpoint`，摘除 integration 时移除该覆盖行使 profile 回到基线 |
| 集成模拟系统 | `default-workspace/verification/M6/fixtures/fake-integration-system.mjs` 的本机回环 HTTP 服务（`GET /issue`）；在 runner 进程内启动，DSH 宿主经真实回环 HTTP 访问，记录 4 次 GET（`M6-1` / `fail-500-1` / `fail-json-1` / `fail-state-1`），无外网、无凭据 |
| 通知挂载扫描种子 | 验证专用 bundle `fixtures/seed-open-decision-plugin/`（`@matter-verification/seed-open-decision`，不进入发布包）经官方 `dsh plugin add --offline link:` 挂载且排在 notifications 之前，`apply` 时经公开 `ctx.item.create` 创建一条 open decision，使 notifications 挂载扫描真实命中已有决策 |
| 证据运行 | `node default-workspace/verification/M6/run-m6.mjs`（退出码 `0`，737/737 通过，约 25 秒） |

## 阶段与内核指纹对比

内核场景 A 每次重启宿主后从空内存 store 开始，固定顺序执行：12 个内置 capability 与顺序；Item create / attach / setFields / detach / derive / list / get / events 分页；decision 队列 / answer；Bot create / assign；External executor create / dispatch / 无 Cookie 直连 HTTP 回调 completed；26 个内核 RPC 方法探测（11 + 8 + 7）与 30 个错误码探针。归一化剔除 `at` / `createdAt` / `updatedAt` / `lastSyncedAt` / `deadlineAt` 等时间戳、token 与哈希、回环端口与隔离根，键排序后 deep-equal；基线摘要：`itemCount 5`、`itemEvents 17`、`botEvents 1`、`externalEvents 2`、`errorProbes 30`、`surfaceMethods 27`。

| 阶段 | 动作 | 内核指纹 vs 基线 | 关键断言 |
|---|---|---|---|
| 阶段 0 | 仅内核宿主，`--dump-config` 无插件行 | 产出基线（digest `a696b553…`） | 12 capability 与顺序；A 场景 5 个 Item / 17 条 Item 事件；30 错误码与 27 方法探测；宿主无错误日志 |
| 阶段 1 | 官方 `add --offline link:` 依次挂五个插件，`--dump-config` 五行（integration 含 `exampleEndpoint`） | 相等，diff 0 | B–G 场景全部通过；内核事件词表 / actor 无变化；成员 token 不落任何内核事件 |
| 阶段 2.1 | `remove @matter/plugin-notifications` | 相等，diff 0 | `matterNotifications/list` 404；其余四插件命名空间仍工作；创建成员令牌留存供权限摘除后断言 |
| 阶段 2.2 | `remove @matter/plugin-comments` | 相等，diff 0 | `matterComments/list` 404；access / team / integration 仍工作 |
| 阶段 2.3 | `remove @matter/plugin-access` | 相等，diff 0 | `matterAccess/whoami` 404；team / integration 仍工作；阶段 2.1 获取的成员令牌打 `matterItems/list` 返回 401 |
| 阶段 2.4 | `remove @matter/plugin-team` | 相等，diff 0 | `matterTeams/listTeams` 404；integration 仍工作 |
| 阶段 2.5 | `remove @matter/plugin-integration`（并清理覆盖行） | 相等，diff 0 | `matterIntegrations/listLinks` 404；其余四个插件命名空间均不可用 |
| 阶段 3 | 全部摘掉后核对 profile | 相等，diff 0 | profile 依赖 / bundles / `cordis.patch.yml` / `node_modules/@matter` 与基线一致；归一化 `--dump-config` 与基线一致；五个插件行全部消失、命名空间全 404 |
| 停用验证 | 独立 root 官方挂 team 后追加 `disabled: true` patch | 相等，diff 0 | `--dump-config` 显示 `disabled: true`；`matterTeams/listTeams` 不激活（404）；内核行为不变 |

## 插件场景（阶段 1 全挂）

1. **A 内核场景**：与基线 deep-equal；Item 状态流转、decision 队列 / answer、Bot create / assign、External create / dispatch / 回调 completed（Item `open → in_progress → done`，回调 actor `external:EXT-1`）、错误码与 404 未知方法探测均与基线一致。
2. **B 团队**：`createTeam` / `getTeam` / `listTeams` / `addMember` / `removeMember` 往返；重复加 / 删成员幂等且不更新 `updatedAt`；`team/conflict`、`team/not-found`、`team/invalid` 映射正确，未知团队读取返回 null。
3. **C 权限**：owner `createMember` 返回 `MEM-1` 与 47 字符 `mat_` 令牌（明文只返回一次，目录 / 详情不含 token）；成员 Bearer 调 `matterAccess/whoami` → `user:MEM-1`，`matterItems/list` / `get` / `events` / `capabilities` 与 `matterTeams/listTeams` 通过；`matterItems/update`、`matterBots/createBot`、`matterAccess/createMember`、`matterNotifications/list`、`matterIntegrations/listLinks` 返回 `remote-access/denied`；成员打 SSE `GET /api/v1/events` 与 `session/list` 均 401；`revokeMember` 后 `whoami` / `list` 立即 401。
4. **D 评论**：owner 评论 `CMT-1` / `CMT-3` actor `user:owner`，成员评论 `CMT-2` actor `user:MEM-1`（请求伪造的 `author` / `actor` / `createdAt` 被剥离）；`list` 与 `events` 按游标 / `since` 分页不重不漏，`comment/added` seq 1/2/3 与 actor 顺序正确；`comment/item-not-found`、`comment/invalid` 映射正确；评论前后 Item 事件数（7）与 Item 数（5）不变。
5. **E 通知**：新建 open decision 产生且仅产生 1 条 `NTF-*`（`kind: decision-open`、`channel: memory`、`status: delivered`）；等待 500ms（5 个轮询周期）与再次 update 后仍 1 条；已通知后 answer 与 update 不再新增；创建即 answered 的 decision 不投递；`ack` 写 `ackAt` 且幂等，未知 id 返回 `notification/not-found`，`list` limit 1 游标翻页正确；独立挂载扫描 profile 中，种子插件在 notifications 之前创建 open decision `ITM-1`，notifications 挂载扫描产生 1 条通知且等待后不重复，新建 `ITM-2` 也恰 1 条。
6. **F 集成示例**：`linkItem` 创建 `LNK-1` → `syncLink` 经真实回环 HTTP 把 `state` 更新为 `in-progress`、`summary` 为 `Fake status for example/M6-1` 并写 `lastSyncedAt`；`fail-500-1` / `fail-json-1` / `fail-state-1` 均映射 `integration/provider-failed`（reason 分别 `unexpected-status` / `invalid-json` / `state-too-long`）；`listLinks` / `unlinkLink` 正常，摘链后 sync 返回 `integration/link-not-found`；错误映射 `integration/item-not-found` / `integration/provider-not-found` / `integration/invalid`；fixture 只收到 4 次 GET。
7. **G M5 回调兼容**：access 挂载时创建 `EXT-2` 与 `ITM-9`，`dispatch` 得 `TASK-2` 与 receiptToken，匿名无 Cookie 的真实 HTTP 回调仍 200 完成（`done`，状态推进 actor `user:owner` → `external:EXT-2`）；有效成员令牌打回调路由 401 `external/unauthorized`；receiptToken 打 `matterItems/list` 与 `matterAccess/whoami` 均 401；owner SSE 200 `text/event-stream`、owner / member `whoami` 映射不变。

## 真机暴露并修复的缺陷

无产品实现缺陷暴露；未修改 `@matter/item`、三个 controller、`@matter/bot`、`@matter/external`、`@matter/ui-matter` 或五个 `@matter/plugin-*` 包，也未改动 `assemble.mjs`。仅新增验证脚本、验证专用 fixture 与证据，并完成 M6 文档收口（cookbook、产品规划 M6 行、规格状态、前端规划 §10 结论、架构地图现状行与文档预算）。

## 证据文件

| 文件 | 内容 |
|---|---|
| `README.md` | 本文件：日期、环境、阶段与场景结果、缺陷与偏差说明 |
| `run-m6.mjs` | 隔离宿主装配、官方 `dsh plugin add/remove` 驱动、场景 A–G、阶段 0–3、停用验证、归一化指纹 deep-equal、证据落盘与脱敏后回读泄漏扫描（失败也落盘并设非零退出码） |
| `fixtures/fake-integration-system.mjs` | 本机回环集成模拟系统（WP5 已建，WP6 复用；只支持 `GET /issue`，按 externalId 前缀返回成功 / 500 / 非法 JSON / 超长 state） |
| `fixtures/seed-open-decision-plugin/` | 验证专用 DSH bundle 插件（`package.json` + `cordis.patch.yml` + `index.mjs`），仅在挂载扫描 profile 中使用，不在发布包中 |
| `baseline.json` | 阶段 0 内核场景 A 归一化指纹与摘要（digest、5 Item / 17 Item 事件 / 1 Bot 事件 / 2 External 事件 / 30 错误码探针 / 27 方法探测） |
| `transcript.json` | 完整运行记录：环境、阶段、检查明细、RPC 调用摘要、宿主日志、fixture 请求、清理与泄漏扫描（敏感值已脱敏） |
| `comparison.json` | 基线 vs 全挂 / 五个摘除步骤 / 全摘 / 停用的归一化指纹对比（digest、equal、diffCount、diffs） |
| `dump-config-phase0-baseline.txt`、`dump-config-phase1-all-plugins.txt`、`dump-config-phase1-scan.txt`、`dump-config-step-01..05-remove-*.txt`、`dump-config-phase3-all-removed.txt`、`dump-config-disabled.txt` | `dsh --profile m6 --dump-config` 插件行摘录（五行挂载、逐行摘除、全摘、种子 bundle 与 `disabled: true`；端口与隔离根已脱敏） |
| `host-log.txt` | 全部宿主启动日志（launch token、Cookie、成员 / 回执 token、端口、隔离根均已脱敏） |
| `wp-m6-output.txt` | 验证脚本完整终端输出（737 项 PASS / FAIL 与汇总、泄漏扫描结果） |
| `gates.txt` | 本地门禁结果（`pnpm run check-all`） |
| `wp1-plugin-mount.*`、`wp2-access-smoke.*`、`wp3-comments-smoke.*`、`wp4-notifications-smoke.*`、`wp5-integration-smoke.*` | WP1–WP5 已生成的冒烟脚本与输出（保留） |

## 复现

```sh
pnpm run generate:typert
pnpm --filter @matter/item-controller build
pnpm --filter @matter/bot-controller build
pnpm --filter @matter/external-controller build
for pkg in team access comments notifications integration; do pnpm --filter @matter/plugin-\$pkg build; done
node default-workspace/verification/M6/run-m6.mjs
```

可用 `--dsh <bin>`（或 `M2A_DSH_BIN`）、`--root <dir>`、`--evidence <dir>`、`--remove-order <a,b,c,d,e>` 覆盖；`--keep` 保留隔离目录排查。

## 偏差与范围说明

- **通知挂载扫描**：干净启动的内存内核 store 为空，无法自然存在「挂载前已有 open decision」。WP6 用验证专用 bundle 插件（在 notifications 之前 apply、只调用公开 `ctx.item.create`）种入一条 open decision，独立 scan profile 真实覆盖 notifications 挂载扫描与新建决策两条路径；生产包与内核无任何验证开关。
- **移除命令**：pnpm 10.34.9 的 `remove` 不接受 `--offline`，按规格 §4.3 使用 `dsh plugin --profile m6 remove @matter/plugin-<pkg>`（只改本地 profile 文件 / lockfile，无网络访问）。
- **禁用验证**：`disabled: true` 在独立 root 的独立 profile 中进行（官方挂载 team 后写 patch），不改主 profile 的阶段 2 状态；阶段 3 的 profile 等价断言仍基于主 profile。
- **集成 fixture 启动方式**：`fixtures/fake-integration-system.mjs` 导出的 `startFakeIntegrationSystem` 在 runner 进程内启动，便于记录并断言 4 次 GET 请求；DSH 宿主仍通过真实回环 HTTP 访问该端口。
- **范围**：M6 不新增 UI、不改 `ui-matter`，无浏览器验证与 GIF；场景 A 的 Bot 仅 create / assign（按规格不派 run）；所有插件 store 为进程内内存实现，每次重启宿主从零开始。
- **脱敏**：所有 launch token、Cookie、成员令牌、receiptToken、回环端口与隔离根在写出前脱敏；写出后对全部 15 个生成证据文件回读扫描（已知密钥、成员令牌前缀、认证头、Cookie、端口、隔离根）0 泄漏，扫描结果记录在 `transcript.json` 的 `leakScan`。
