# M6 · 插件化（团队、权限、评论、通知、集成）· 技术规格

- 状态：设计稿（M6 规格；WP1 已实现插件接入与团队插件 `@matter/plugin-team`，WP2 已实现权限插件 `@matter/plugin-access`，WP3 已实现评论插件 `@matter/plugin-comments`，WP4 已实现通知插件 `@matter/plugin-notifications`，WP5 已实现集成示例插件 `@matter/plugin-integration`，WP6 尚未实现）
- 日期：2027-01-01
- 基线：matter-v4 `main`（2027-01-01，M5 合并后）；DSH 宿主 `0.4.0-rc.1`（`/tmp/dsh-bots-rc1-cli/node_modules/@deepseek-ai`，cordis 4.3.0）
- 依据：[产品规划](product-plan.md) §3、§4、§5、§6（M6 行）、§7、§8、§9；[Matter V4 定位](agent-first.md) §9、§10；[Item 内核规格](item-kernel-spec.md) §3、§4、§6、§12；[M2a 远程契约层](remote-contract.md)；[M2b 决策与时间线](m2b-decision-spec.md)；[M3a 呈现层](m3a-presentation-spec.md)；[M3b 呈现层](m3b-presentation-spec.md)；[M4 bots](m4-bots-spec.md)；[M5 外部执行体](m5-external-spec.md)；[前端规划](frontend-plan.md) §10；[阶段真机验证](../cookbook/stage-verification.md) M6 小节；DSH 0.4.0-rc.1 包只读核查（`dsh-typert-protocol`、`dsh-client-connection`、`dsh-api-remote-access`、`dsh-api-gateway`、`dsh-plugin-manager`、`dsh-app-boot`、`dsh-package-manifest`、`dsh-host-authentication-token`、`dsh-experimental-liveshare`、`dsh-client-ui-account-notifications`、`dsh-schedule`、`dsh-mcp-client`、`dsh-experimental-forge`）
- 标注约定：「已定」= 本规格拍板的决定；「建议默认（待拍板）」= 本规格推荐、等待用户在 §15 确认的方向选择（确认前按建议默认实施）；全部决策见 §14、§15。

## 1. 状态、依据与基线

| 项 | 值 |
|---|---|
| 状态 | 设计稿（M6 规格；WP1 已实现插件接入与团队插件，WP2 已实现权限插件，WP3 已实现评论插件，WP4 已实现通知插件，WP5 已实现集成示例插件，WP6 待落地） |
| 日期 | 2027-01-01 |
| 代码基线 | `main`（2027-01-01，M5 合并后）；`@matter/item` 有 12 个内置 capability（含 `assignment`）；`@matter/item-controller` 有 `matterItems` 11 个方法、SSE `GET /api/v1/events` 与 `resolveCaller`（已预留 `member` / `bot` 分支但只认 owner）；`@matter/bot` / `@matter/bot-controller` 与 `@matter/external` / `@matter/external-controller` 已交付；`@matter/ui-matter` 有七视图、文档详情四页签、三/四源 Timeline 与 Bots 面板，客户端 bundle 约 7.7MB |
| DSH 调研基线 | `dsh 0.4.0-rc.1`；插件 profile/bundle/patch、`dsh plugin` 本地离线 add/remove、`PrincipalMap` 声明合并、`ctx.connection.createPeer`、`ctx.connection.authentication.register`、`ctx.remoteAccess.registerPolicy` 与 Gateway 非 owner `remoteAccess.decide` 均已按源码/类型/本机探针实际核对（§4、§5、§12） |
| 调研结论 | 插件可挂可摘在 Matter 边界上成立：每个插件是独立 workspace 包 + Cordis 插件行，经 DSH profile 的 bundle patch 挂载，`dsh plugin --profile <name> add/remove --offline link:<dir>` 与 `disabled: true` patch 可离线完成挂摘；DSH 有完整但较重的非 owner 权限链路（`member` 最小通路可行）；DSH 没有通用的评论/通知/集成领域面（账号通知、schedule、MCP、forge/connectors 各管自身场景）；视图独立成包成本高收益低；真机验证可复用隔离宿主 + 官方插件通道，无外网、无模型凭据 |
| 依据 | [产品规划](product-plan.md) §6（M6 行）；[阶段真机验证](../cookbook/stage-verification.md) M6 小节；[M4 bots](m4-bots-spec.md) 与 [M5 外部执行体](m5-external-spec.md) 的已定模型与验证基线 |

**关键调研事实（2027-01-01 只读与探针核查）**：

- **插件机制**：DSH profile 在 `$DSH_HOME/profiles/<name>`，由 `package.json` 的 `dsh.profile.bundles`（有序）与 `cordis.patch.yml` 叠加组成；包 manifest 的 `dsh.manifestVersion: 1` + `dsh.bundle.patch` 指向 patch 文件（单个或有序列表，相对包根）；patch 支持 `insert` 插入行、按 `id` 覆盖 `config` / `disabled` 等键；`dsh plugin --profile <name> add --offline link:<abs dir>` 会保留已有 bundles、把本地插件以 symlink 加入 profile、自动把包名追加到 `dsh.profile.bundles`，`remove` 反向移除；`dsh --profile <name> --dump-config` 能显示插入行与 `disabled: true`；Web 的 **Plugins** 页（`dsh-plugin-manager` + `dsh-client-ui-plugin-manager`）正是对同一 profile 读写。
- **权限面**：`PrincipalMap` 是可声明合并的调用者身份映射（`owner` 内置；`share-viewer` 是 LiveShare 先例）；`ctx.connection.createPeer({ principal, interactions? })` 在进程内创建 Peer，身份不能从线缆设置；`ctx.connection.authentication.register(provider)` 注册 `AuthenticationProvider.authenticate(request): PeerScope | undefined`（`ConnectionTrustRequest` 带 `headers`、`method`、`url` 等；宿主 token 认证是同一接口的先例）；`ctx.remoteAccess.registerPolicy(kind, policy)` 注册 `{ bindings(principal), explain? }`，Gateway 对非 owner 调用先解析资源（无声明时默认 `global`）再调 `remoteAccess.decide({ principal, action, resources, args })`，拒绝时抛 `remote-access/denied`；`allows(resource)` 可做列表过滤，`invalidate(principal?)` 推送快照。
- **评论 / 通知 / 集成现状**：DSH 没有通用评论服务；`dsh-client-ui-account-notifications` 只是账号菜单上方的服务端公告条，`dsh-schedule` 是给会话投递指令的持久提醒，`dsh-message-feedback` 是会话消息评分，`dsh-action-cards` 是答案下方动作卡，都不是 Matter 领域通知通道；`dsh-mcp-client` / `dsh-mcp-manager` / `dsh-client-ui-connectors` 是给 agent 挂外部 MCP 工具与账号，`dsh-experimental-forge` / `dsh-forge-gitlab` 是代码托管 PR/MR 读写，均可作未来集成提供方参照，但不是 Matter 的 Item 集成实体。
- **视图独立成包**：当前 `ui-matter` 的 7 个视图共享 `domain/*-views.ts` 投影、`MatterViewKind`、工具栏 / 筛选 / 显示面板、`view-state.ts` 与大量 CSS Module；`lib/client.js` 7.7MB 主要来自 BlockNote 编辑器 vendor（`editor-vendor.ts` 312KB 源码）与地图世界数据，拆视图不会显著减小单页体积，却会新增跨包 domain 契约、多个 client 插件与门禁注册数。

## 2. 结论摘要

M6 交付**插件化机制**与一组**最小可挂可摘插件**，使「团队、权限、评论、通知、集成成为插件」且挂摘不改内核行为。M6 的「插件化」落在 DSH 既有插件体系上，不自建插件管理器、不 fork DSH：每个插件是一个独立 workspace 包（`@matter/plugin-*`），带 `dsh.bundle.patch`、Cordis host 插件、可选 client 插件入口与自己的 Typert Remote 命名空间；挂载 = 在 profile 里加入该插件行（`dsh plugin add --offline link:<dir>` 或 bundle patch `insert`），摘除 = `dsh plugin remove` 或 patch `disabled: true` / 删除行；插件卸载经 Cordis `ctx.effect` 释放路由、订阅、定时器、Peer、policy 与监听器。

M6 **零改动内核**：`@matter/item`、`@matter/item-controller`、`@matter/bot`、`@matter/bot-controller`、`@matter/external`、`@matter/external-controller`、`@matter/ui-matter` 不改代码；12 个内置 capability、`matterItems` / `matterBots` / `matterExternal` 的方法与错误码、内核事件词表、SSE 路由、M5 回调路由与 7 视图全部保持原样。插件只通过 `ctx.item` 公开服务与自己的存储/事件流工作，新增能力全在插件包内。

**收敛范围（四档，详见 §3）**：内核不动；**最小实现（必做）**为 `@matter/plugin-team`（Team 实体与成员）、`@matter/plugin-access`（`member` 主体、Bearer token 认证 Provider、非 owner policy 与 `matterAccess`）、`@matter/plugin-comments`（Item 评论记录 + 独立事件流 + `matterComments`）、`@matter/plugin-notifications`（决策队列监听 + 适配器接口 + 记录型适配器 + `matterNotifications`）；**可选示例插件**为 `@matter/plugin-integration`（集成链接接口 + `example` 提供方，验证用本地模拟外部系统，不接真实 GitHub / Linear / 日历 / 邮件）；**明确推后**为真实第三方集成、真实桌面 / 邮件通知通道、视图独立成包、逐 Item 权限、bot / external 直连 RPC、证据防篡改审计、离线写队列、桌面壳差异与前端插件 UI。

**权限取最小通路**：只新增 `member` 主体（`PrincipalMap` 声明合并 + `AuthenticationProvider` 校验 `Authorization: Bearer mat_...` + `createPeer({ principal })` + `remoteAccess.registerPolicy('member', ...)`），只把 `POST /api/matter*/<method>` 的 Matter RPC 授予成员，默认只读内核（`matterItems` 的 get / list / events / derive / capabilities）与 `matterAccess/whoami`，插件可通过 `ctx.matterAccess.registerMemberActions` 追加自身动作（评论插件允许成员发表评论）；成员调用写内核或未授权动作返回 `remote-access/denied`。`resolveCaller` 现有 `member` 分支首次变为可达，actor 为 `user:<memberId>`（如 `user:MEM-1`）；owner 行为不变。**不开放** bot / external 主体直连 RPC：M5 `POST /api/matterExternal/callback` 保持独立 exact + anonymous + 每任务一次性 `receiptToken` 路由，不迁入 Provider、不创建非 owner Peer；团队不是权限的前提，二者插件各自独立。

**评论 / 通知 / 集成模型**：评论是插件自有 `Comment` 实体（`CMT-<n>`，按 `itemId` 关联）+ 独立 `comment_events` 事件流（`comment/added`），不是 Item capability、不写内核事件；通知是「决策队列 + 渠道适配器」：监听 Item 内核事件（只读）发现 `decision.state = open` 的 Item，经 `NotificationAdapter` 投递并记录 `Notification`（`NTF-<n>`，可 ack），不拥有决策队列、不改决策状态；集成留给通用 `IntegrationLink` + `IntegrationProvider` 接口与 1 个可选示例插件（`example` 提供方向配置的本地回环端点同步状态/摘要），真实提供方推后。

**前端与真机验证**：M6 不新增 UI、不改 `ui-matter`、不新增槽位 / 路由 / locale / CSS，视图不拆包（建议默认，见 §15 P6 / P7）；阶段真机验证用隔离宿主 + 真实 `dsh plugin --profile m6 add/remove --offline link:<repo>/packages/plugins/<pkg>`，先跑内核基准指纹，再挂全部插件（验证团队 / 权限 / 评论 / 通知 / 集成示例 / M5 回调兼容），随后**逐个摘掉**并每次重跑同一内核场景，断言前后内核指纹逐字段一致、被摘插件的命名空间与服务消失、无残留副作用；无外网、无模型凭据，证据归档 `default-workspace/verification/M6/`。

**待拍板**：§15 列出 8 项方向选择（权限开放面、团队是否绑定权限、评论建模、通知渠道、集成深度、视图拆包、M6 是否含 UI、跨期遗留项去留），每项给出推荐默认与理由；其中 Q4 / Q10–Q12 / Q16 等已被本规格按建议默认落为可实施口径，用户若改选只需调整对应 WP，不影响内核零改动前提。

## 3. 范围与边界

### 3.1 四档收敛

| 档 | 内容 | 说明 |
|---|---|---|
| 内核（不可摘，零改动） | `@matter/item`（Item 内核、12 个内置 capability、registry、存储端口、事件流、查询、派生）；`@matter/item-controller`（`matterItems` 11 方法、SSE、`resolveCaller`）；`@matter/bot` + `@matter/bot-controller`（Bot / Run / `matterBots` 8 方法）；`@matter/external` + `@matter/external-controller`（Executor / Task / `matterExternal` 7 方法 / 回调路由）；`@matter/ui-matter`（七视图、文档详情、决策卡、Timeline / Evidence、Bots 面板） | 本规格不新增第 13 个内置 capability、不改任何既有 RPC / 错误码 / 事件词表 / 路由 / UI 组件树；插件化不能靠改内核来「让插件接上」 |
| 最小实现（M6 必做） | `@matter/plugin-team`、`@matter/plugin-access`、`@matter/plugin-comments`、`@matter/plugin-notifications`；插件包契约与 profile 挂摘机制；隔离宿主「挂摘前后对比」真机验证与证据 | 四个插件各自独立可挂可摘；权限插件提供 `member` 最小非 owner 通路；评论与权限打通「成员可读 + 可评论、不可写内核」；通知证明内核只读轮询与适配器边界 |
| 可选示例插件 | `@matter/plugin-integration`：`IntegrationLink` / `IntegrationProvider` 接口、`example` 提供方、`matterIntegrations` 4 方法、本地模拟外部系统验证 | 作为集成品类「可挂可摘的插件示例」交付；真实 GitHub / Linear / 日历 / 邮件提供方、OAuth、webhook、双向写全部推后；不阻塞核心挂摘对比 |
| 明确推后 | 真实第三方集成（GitHub / Linear / 日历 / 邮件）、真实桌面 / 邮件通知通道、视图独立成包（7 视图 / 文档详情拆包）、前端插件 UI（评论 / 团队 / 通知面板、浏览器 GIF）、逐 Item 权限与行级可见性、bot / external 主体直连 RPC、证据防篡改审计 / 不可变审计、离线写队列、桌面壳与 Web 差异、SQLite / 跨进程持久化、M4/M5 已知限制（队列/状态进程内、bot 会话未注入 `MEMORY.md` / skill） | 理由见 §10 与 §15；这些项都需要跨期投入或额外产品决策，不能塞进最后一期而牺牲「挂摘不影响内核」的验收性 |

### 3.2 范围边界表

| 维度 | 本规格覆盖 | 不在本规格 | 权威出处 |
|---|---|---|---|
| 插件机制 | 插件包形态（`dsh.bundle.patch` + Cordis host/可选 client 入口 + Typert Remote）、挂载 / 摘除 / 停用、plugin 间可选服务依赖与卸载释放 | 自建插件市场 / 安装器 / 权限审批 UI；fork DSH；HMR 热切换语义 | [产品规划](product-plan.md) §4；[Matter V4 定位](agent-first.md) §10、§11；DSH `dsh-plugin-manager` / `dsh-app-boot` |
| 团队 | `Team`（`TEAM-<n>`）+ 成员 actor 列表的创建 / 读取 / 列出 / 加成员 / 移除成员；内存 store；`matterTeams` 5 方法 | 团队权限 / 角色、团队绑定 Item 字段、团队与 Bot 归属同步、团队删除/归档、UI | [产品规划](product-plan.md) §4；§15 P2 |
| 权限 | `member` 主体、Bearer token 认证 Provider、`createPeer`、`remoteAccess` policy（全局资源白名单）、成员目录与吊销、`matterAccess` 5 方法、插件动作注册 seam；与 M5 回调路由共存 | 多用户团队角色 / 逐 Item ACL / 行级过滤、OAuth / SSO、成员会话直连 DSH `session/*`、bot / external 直连 RPC、token 轮换 UI | [产品规划](product-plan.md) §8、§9；[M4 bots](m4-bots-spec.md) §6；[M5 外部执行体](m5-external-spec.md) §6 |
| 评论 | `Comment`（`CMT-<n>`）实体、`CommentStore` 端口与内存 provider、`comment_events` 独立事件流、`matterComments` 3 方法、成员评论（经权限插件） | 评论编辑 / 删除 / 回复线程 / @ 提醒 / 富文本、内嵌到内核事件或 capability、Timeline UI 第五源合并 | [Matter V4 定位](agent-first.md) §9.1；本规格 §6 |
| 通知 | 决策队列 watcher（只读轮询内核事件 + 挂载时扫描）、`Notification`（`NTF-<n>`）记录与 ack、`NotificationAdapter` 接口、内置记录型适配器、`matterNotifications` 2 方法 | 桌面通知、邮件 / Webhook 真实投递、通知去重持久化、优先级 / 静默 / 重试退避、决策状态机变更 | [前端规划](frontend-plan.md) §6；[M2b 决策与时间线](m2b-decision-spec.md) §3 |
| 集成 | 通用 `IntegrationLink`（`LNK-<n>`）与 `IntegrationProvider` 接口、`example` 提供方（配置本地回环端点）、`matterIntegrations` 4 方法、模拟外部系统验证 | GitHub / Linear / 日历 / 邮件真实适配器、OAuth、webhook、双向写、文件/附件同步 | [产品规划](product-plan.md) §4；本规格 §6.4 |
| 契约 | 5 个新 Remote 命名空间与错误码；既有命名空间零变更；DTO JSON-safe；Typert 五产物 | 新 SSE / Typert stream 方法、修改既有方法/错误码、新的内核 capability / 事件 | [M2a 远程契约层](remote-contract.md) §4、§6 |
| 前端 | 无；视图留在 `@matter/ui-matter` | 插件 UI、新槽位 / 路由 / locale / CSS、视图拆包、浏览器录屏 GIF | [前端规划](frontend-plan.md) §10 |
| 验证 | 领域 / controller / 门禁单测 + 隔离宿主真机「挂摘前后对比」（含 M5 回调兼容与本地模拟集成系统） | 真实外网、真实第三方服务与凭据、真实模型调用、浏览器真机 | [阶段真机验证](../cookbook/stage-verification.md) M6 小节 |

**边界规则**：内核只通过 `ctx.item` 公开服务（`get` / `list` / `readEvents` 只读消费）向插件暴露事实；插件不得直接 import `@matter/item-controller` / `@matter/bot-controller` / `@matter/external-controller` 内部模块，不得写 DSH 会话日志，不得改内核事件词表、错误码或 capability registry。插件自有事实（Team / Member / Comment / Notification / IntegrationLink）各有唯一归属包与内存 store，不塞进 Item 字段、不新建内核表。插件对插件只通过 Cordis 可选服务（`ctx.matterAccess` 等）协作，缺失时退化为仅 owner 可用；每个插件卸载后不能留下路由、监听器、定时器、Peer 或 policy 残留。**一个事实一个家**：权限判定归 `@matter/plugin-access` 与 DSH Gateway，评论归 `@matter/plugin-comments`，通知归 `@matter/plugin-notifications`，团队归 `@matter/plugin-team`，集成链接归 `@matter/plugin-integration`。

## 4. 插件模型

### 4.1 DSH 插件机制实查与 Matter 的挂摘语义

| 机制 | 实际行为（DSH 0.4.0-rc.1） | Matter M6 用法 |
|---|---|---|
| Cordis 插件 | host 插件导出 `name` / `inject` / `apply(ctx, config)`；服务与注册经 `ctx.effect` / `ctx.provide` 绑定 Fiber 生命周期，卸载自动释放；client 插件经 `dsh.client.entry` 注册槽位 | 每个 Matter 插件是 Cordis host 插件；卸载清理全部副作用；M6 无 client 插件，只保留包级约定 |
| profile 与 bundle | profile 在 `$DSH_HOME/profiles/<name>`，`package.json` 的 `dsh.profile.bundles` 有序叠加；包 manifest `dsh.manifestVersion: 1` + `dsh.bundle.patch: './cordis.patch.yml'` 声明该 bundle 的行；patch 支持 `insert`、按 `id` 覆盖 `config` / `disabled` | 每个插件包带 `cordis.patch.yml`，内含一条 `insert` 行（`id: matter-plugin-<name>`、`name: '@matter/plugin-<name>/host'`、`config: {}`）；加入 `dsh.profile.bundles` 即挂载 |
| 官方挂摘通道 | `dsh plugin --profile <name> <pnpm args...>` 把参数转发给 profile 目录里的 pnpm；`add --offline link:<abs dir>` 离线可用，保留已有 bundles / 依赖 / `cordis.patch.yml` 并把包加入 `dsh.profile.bundles`；`remove --offline <pkg>` 反向移除；`dsh --profile <name> --dump-config` 打印叠加后的树（含 `disabled: true` 与 patch 来源） | M6 真机验证用官方通道逐个挂载与摘除；`--dump-config` 作为挂载证据；不写自定义安装器 |
| 停用 | profile `cordis.patch.yml` 写 `- id: matter-plugin-<name>\n  disabled: true`（plugin manager 切换开关写同一形态）；HMR 开启时热生效，无 HMR 时重启生效 | 支持停用作为「摘掉但保留依赖」的形态；隔离验证用重启保证确定性，同时至少验证一次 `disabled: true` 显示与不激活 |
| 插件清单 / 峰谷 | `dsh-host-plugin-inventory` 的 `pluginInventory/list` 是只读 Loader 快照（entry id / module / 是否启用 / fiber phase）；`dsh-client-ui-plugin-manager` 是同一 profile 的 Web 管理页 | 不在 M6 实现 Matter 专属插件管理页；未来若要展示 Matter 插件，复用 DSH 现有 Plugins 页与 inventory |
| profile 身份判定 | 仅声明 `dsh.profile.bundles` 的包会按 bundle 顺序解析；当前 Matter 包均为 `private: true`，`peerDependencies` 只列 `@deepseek-ai/cordis` 与 `@deepseek-ai/dsh-typert-protocol`，不声明 `engines.dsh`，不会触发版本范围拒绝 | 新插件包沿用同一 manifest 形状与 peer 范围，避免 DSH 兼容性误拒 |

**“插件可挂可摘”在 Matter 边界上的含义（已定）**：可挂 = 把独立插件包加入 profile 并启动 / 重载宿主后，其 Cordis host 插件激活、服务与 Remote 命名空间可用、Typert 契约可路由；可摘 = 从 profile 移除或停用该行并重启 / 重载后，插件服务、Remote 命名空间、路由、订阅、定时器、Peer 与 policy 全部消失，**内核包代码、内核状态机、既有 Remote 方法 / 错误码 / 事件词表、12 个内置 capability、SSE 与 M5 回调路由、`ui-matter` 呈现层均不改变**；挂摘前后同一内核场景的投影逐字段一致（§7）。挂摘是 profile 组合层面的变更（重启或 HMR 重组），不做进程内半卸载或运行中替换插件实现；数据库 / 内存 store 不跨宿主重启保留（M6 内存 provider，与 M4/M5 一致）。

### 4.2 插件包形态与接入点

| 包 | 路径 | profile 行 id | Remote 命名空间 / 错误前缀 | Cordis 服务 | `inject` | 职责 |
|---|---|---|---|---|---|---|
| `@matter/plugin-team` | `packages/plugins/team` | `matter-plugin-team` | `matterTeams` / `team/*` | `ctx.matterTeams`（`TeamService`） | `[]`（可选 `matterAccess`） | Team 与成员 actor 列表；独立于 Item / 权限 |
| `@matter/plugin-access` | `packages/plugins/access` | `matter-plugin-access` | `matterAccess` / `access/*` | `ctx.matterAccess`（`MatterAccessService`） | `['connection', 'connection:authentication', 'remoteAccess']` | `member` 主体、成员 token 认证 Provider、Peer 缓存 / 吊销、`member` policy、成员动作注册 seam |
| `@matter/plugin-comments` | `packages/plugins/comments` | `matter-plugin-comments` | `matterComments` / `comment/*` | `ctx.matterComments`（`CommentService`） | `['item']`（可选 `matterAccess`） | Item 评论记录与 `comment_events`；向 access 注册成员动作 |
| `@matter/plugin-notifications` | `packages/plugins/notifications` | `matter-plugin-notifications` | `matterNotifications` / `notification/*` | `ctx.matterNotifications`（`NotificationService`） | `['item']` | 决策 watcher、适配器注册、Notification 记录与 ack |
| `@matter/plugin-integration` | `packages/plugins/integration` | `matter-plugin-integration` | `matterIntegrations` / `integration/*` | `ctx.matterIntegrations`（`IntegrationService`） | `['item']` | 通用集成链接、`IntegrationProvider` 注册、内置 `example` 提供方（可选示例插件） |

**包 manifest 与 exports 约定（已定）**：包名 `@matter/plugin-<name>`，位于 `packages/plugins/<name>`（命中根 `pnpm-workspace.yaml` 的 `packages/*/*`）；`private: true`、`type: module`、`engines.node >=24`；`dsh: { manifestVersion: 1, bundle: { patch: './cordis.patch.yml' } }`；`exports` 至少含 `./host`（`lib/host.js` + `lib/host.d.ts`）、`./typert`（生成的 `lib/typert.host.js` / `.d.ts`）、`./remote`（生成的 `lib/typert.remote-client.js` / `.d.ts`），与既有 controller 的五产物模式同构（`generate:typert` 生成后由 `tsc -b` 构建）；`dependencies` 只含 `@matter/item`（需要时）与 `zod 4.6.6`；`peerDependencies` 为 `@deepseek-ai/cordis ~4.3.0` 与 `@deepseek-ai/dsh-typert-protocol >=0.3.0-rc.2 <0.5.0`；`devDependencies` 复用根版本（`dsh-typert-generator 0.3.0-rc.2`、`dsh-typert-protocol 0.4.0-rc.1`、`@types/node`）；每个包带 `README.md`（Summary / Configuration / Model Experience / Known Limitations）与 `tsconfig.json` / `tsconfig.test.json`、`tests/`、`scripts/generate-typert.mjs`（转发根生成器）。根 `tsconfig.host.json` 增加新包的 paths 与 references；`docs/dependency-catalog.md` / `docs/module-graph.md` 在实现 PR 重新生成。**不允许**：引入第三方运行时依赖、import 其他 controller 实现包、在 DTO 中使用 `unknown` / 函数 / `Date` / `Map` / `Set`、要求 DSH 新 API 或 fork DSH。

**可选 client 入口约定（保留，不在 M6 实现）**：若未来插件带 UI，可在同一包内声明 `dsh.client.entry` + `src/client/apply/index.ts`（与 `@matter/ui-matter` 同构的 contract / domain / apply 三层与 `dsh.client.inject`），经 DSH `slots` 向 `main` / `sidebar.panellist` / `sidebar.right.pane.tab` 注册，并使用独立 locale namespace 与 CSS Module；浏览器 bundle 同样走 `window.__ModuleLoader__` 打包约定。M6 不创建任何 client 入口，不改 `ui-matter`。

### 4.3 挂载与摘除操作（离线可用）

```yaml
- insert:
    - id: matter-plugin-comments
      name: '@matter/plugin-comments/host'
      config: {}
```

- 挂载（官方通道）：先构建插件包（`pnpm --filter @matter/plugin-<name> build`），再执行 `dsh plugin --profile <name> add --offline link:<repo>/packages/plugins/<name>`；命令把包以 symlink 加入 profile 的 `node_modules`、登记依赖并把包名追加到 `dsh.profile.bundles`；bundle 的 `cordis.patch.yml` 插入对应行。也可在已组装的隔离 profile 的 `cordis.patch.yml` 里直接写等价 `insert` 行（与既有 `assemble.mjs` 对 controller 的挂法一致）。
- 摘除：`dsh plugin --profile <name> remove @matter/plugin-<name>` 移除依赖与 bundle 选择（pnpm 10.34.9 的 `remove` 不接受 `--offline`，移除只改本地 lockfile / node_modules，无需网络）；或保留依赖仅停用：在 profile `cordis.patch.yml` 写 `- id: matter-plugin-<name>\n  disabled: true`。`dsh --profile <name> --dump-config` 必须显示插入 / 停用变化。
- 隔离宿主验证始终使用独立 `HOME` / `DSH_HOME` / profile，不触碰真实 `~/.dsh`；每阶段重启宿主从干净内存 store 开始（M6 不测内存持久化）。

### 4.4 与既有 controller、宿主与视图槽位的关系

- 既有 controller（item / bot / external）仍是内核宿主插件，由隔离 profile 的 `cordis.patch.yml` 挂载并注册 `typert-loader` 契约；新插件包是并列的 DSH 插件，编译 / 运行时只依赖 `@matter/item` 的公开类型与服务或 Cordis 服务，不修改 controller。
- `@matter/ui-matter` 不感知新插件；M6 不新增槽位注册、不改 `apply/index.ts`、`apply.spec.ts` 注册数（保持 6 个注册 / 4 个页签）。未来插件 UI 走 §4.2 的 client 入口约定，不改变视图壳职责。
- 可选服务依赖用 `ctx.inject(['matterAccess'], (scope) => ...)`（Cordis 标准注入）：`matterAccess` 存在时注册成员动作，缺失时插件仍以 owner-only 激活；访问插件卸载时注入作用域自动回收注册。禁止反向依赖：`plugin-access` 不依赖 `plugin-team` / `plugin-comments` / `plugin-notifications` / `plugin-integration`；`plugin-team` 不依赖 `plugin-access`。

## 5. 权限层

### 5.1 DSH 权限面实查（0.4.0-rc.1 类型与先例）

| 接口 | 实际签名 / 行为 | 仓库内先例 |
|---|---|---|
| `PrincipalMap` 声明合并 | `declare module '@deepseek-ai/dsh-typert-protocol' { interface PrincipalMap { ... } }`；每个条目是带唯一字面量 `kind` 的 JSON 值，不带凭据；`Principal = PrincipalMap[keyof PrincipalMap]`；内置只有 `owner: { kind: 'owner' }` | `dsh-experimental-liveshare` 合并 `share-viewer: { kind: 'share-viewer', shareId, actor }` |
| `createPeer` | `ctx.connection.createPeer(options: { principal: Principal; interactions?: 'answer' \| 'none' }): PeerScope`；Peer 身份由进程内 Host 代码固定，线缆上无字段可设置；Peer 随读取 `ctx.connection` 的 Context 释放；`PeerScope` 含 `id`、`ctx`、`principal`、`signal`、`interactions`、`dispose()` | `dsh-host-authentication-token`、`dsh-client-remote-connection` 创建 owner Peer；LiveShare `viewer-lifecycle` 为每个 share 读者创建 `share-viewer` Peer |
| `AuthenticationProvider` | `ctx.connection.authentication` 是 `ConnectionAuthentication` 服务（`Service`）；`register(provider: AuthenticationProvider): () => Promise<void>` 把校验器追加在已有注册之后并绑定调用方 Fiber；`AuthenticationProvider.authenticate(request: ConnectionTrustRequest): PeerScope \| undefined`；`ConnectionTrustRequest` 含 `headers`、`method?`、`url?`、`signal?`、`socket?`；`authenticate()` 返回第一个存活 Peer，无 provider 接受则 401 | `dsh-host-authentication-token` 用 Cookie / API token 返回 owner Peer |
| `remoteAccess.registerPolicy` | `ctx.remoteAccess` 是 `RemoteAccessService`；`registerPolicy<K extends Exclude<keyof PrincipalMap, 'owner'>>(kind: K, policy: RemoteAccessPolicy<PrincipalMap[K]>): () => void`；policy = `{ bindings(principal): readonly RemoteAccessBinding[]; explain?(request): string \| undefined }`；binding = `{ role: { name, resource, actions }, resource, condition? }`；同一 kind 重复注册抛错；`invalidate(principal?)` 重算快照 | LiveShare `share-host` 注册 `share-viewer` policy（`viewer-access-policy.ts` 按 share 状态同步计算 binding） |
| Gateway 判权 | 非 owner 调用先按 descriptor 解析资源（方法无 `resources` reader 且无 lookup/context 资源时默认 `[{ kind: 'global' }]`），再调 `remoteAccess.decide({ principal, action: '<namespace>/<method>', resources, args })`；拒绝抛 `remote-access/denied`（details `{ action, reason }`）；`allows(resource)` 用于列表过滤；转发事件同样先判权（action `event:<name>`） | `dsh-api-gateway/src/index.ts` 与 `access.ts` |
| 资源类型 | `RemoteAccessResource = { kind: 'global' } \| { kind: <declared>; id }`；新 kind 需合并 `TypertResourceMap` 并在域包注册默认解析；无声明即用 `global` | `session` / `workspace` 由对应域声明 |
| 宿主请求认证流 | `dsh-host-webserver` 的 `webserver/authorize` bail 事件接收 `{ headers, method?, url: URL, transport, signal?, socket? }` 与路由 `auth` 策略；`dsh-client-connection` 先做 Host/Origin 检查，`anonymous` 直接放行，`required` 调 `ctx.connection.authentication.authenticate(facts)`，通过后把 Peer 交给路由 handler 或 `/api` 共享通道 | M5 回调路由用 exact + `anonymous` 自验 token；M2a SSE 用 exact + `required` |

### 5.2 M6 权限最小实现（已定）

- **主体**：新增 `member`（`PrincipalMap` 合并 `member: { readonly kind: 'member'; readonly id: string }`；运行时身份对象只含 `kind` 与 `id`，不带 token）。不新增 `bot` / `external` 主体（M4 已有 `bot` 保留分支但不可达；M5 不经过 `resolveCaller`）。**不新增资源类型**：Matter RPC 方法未声明资源 reader，Gateway 默认走 `global`，policy 绑定 `resource: { kind: 'global' }` 即可（记录为已知限制：无逐 Item ACL）。
- **成员目录**：`@matter/plugin-access` 持有内存 `MemberStore`：`Member` = `{ id: 'MEM-<n>', name: string, createdAt: number, revokedAt?: number }`（name 1–64 字符，去首尾空白、拒绝控制字符，可重名）；`createMember` 生成 32 字节随机 base64url token 并加 `mat_` 前缀（47 字符），明文只在 `createMember` 响应返回一次；store 只保存 `sha256(token)`（hex）→ `memberId` 的索引与成员记录，不存明文；`listMembers` / `getMember` / 事件 / 日志 / 证据都不含 token 或哈希；`revokeMember` 写 `revokedAt`、移除哈希索引、`dispose()` 该成员的缓存 Peer 并 `remoteAccess.invalidate(principal)`。
- **认证 Provider**：插件在 `apply` 中调用 `ctx.connection.authentication.register({ authenticate(request) { ... } })`，仅当以下全部满足时才返回该成员的 Peer（经 `ctx.connection.createPeer({ principal: { kind: 'member', id } })` 创建并按 memberId 缓存，Peer 随插件 Context 释放）：`Authorization` 头是 `Bearer mat_<...>` 且令牌哈希命中有效成员；`request.method === 'POST'`；`request.url` 的 pathname 匹配 `^/api/matter[A-Za-z0-9]*/[A-Za-z0-9]+$`（只放行 Matter RPC 端点；**不放行** SSE `GET /api/v1/events`、exact Fetch 路由、`/connect`、`/api/remote.mux` 升级、非 Matter 命名空间如 `session/*` / `plugin-manager/*`）。不满足返回 `undefined`，让后续 provider 或 401 处理。吊销或成员失效时先销毁缓存 Peer，使 `request.peer.signal` 中止、在途调用被 Gateway 拒绝；Provider 注册随插件卸载自动注销，摘掉权限插件后成员令牌立即 401。
- **Policy 白名单**：`registerPolicy('member', { bindings(principal) { ... }, explain(request) { ... } })`，`bindings` 每次从当前成员状态与动作集合同步计算：成员未吊销且存在时返回一条 `resource: { kind: 'global' }` 的 binding，`role.actions` = 固定内核只读动作 `['matterItems/get', 'matterItems/list', 'matterItems/events', 'matterItems/derive', 'matterItems/capabilities', 'matterAccess/whoami']` 与经 `ctx.matterAccess.registerMemberActions(actions)` 注册的插件动作；成员不存在 / 已吊销返回 `[]`（拒绝，理由 `member-not-found` / `member-revoked`）；未列动作由 Gateway 返回 `remote-access/denied`（details `{ action, reason: 'no-allow' | 'member-revoked' | ... }`）。
- **动作注册 seam**：`ctx.matterAccess.registerMemberActions(actions: readonly string[]): () => void` 只接受 `<namespace>/<method>` 形式字符串并拒绝内核写、`matterBots/*`、`matterExternal/*` 与非 `whoami` 的 `matterAccess/*` 动作，内部按引用计数加入集合并在变化时 `remoteAccess.invalidate()`；返回 disposer 撤销本插件注册。`matterComments` 在可选注入 `matterAccess` 时注册 `['matterComments/add', 'matterComments/list', 'matterComments/events']`；`matterTeams` 注册 `['matterTeams/getTeam', 'matterTeams/listTeams']`。**禁止**插件把 `matterItems/create` / `update` / `attach` / `detach` / `setFields` / `answer`、`matterBots/*`、`matterExternal/*`、`matterAccess/createMember` / `listMembers` / `revokeMember` 等写动作加入成员集合（单元测试断言固定集合不含这些动作）。
- **`resolveCaller`**：三个 controller 的 `resolveCaller` 源码不动，其 `member` 分支（`user:<id>`）首次可达；成员调用 `matterComments/add` 时评论 `author = user:MEM-1`；owner 仍为 `user:owner`；请求 DTO 不含 `actor`，Gateway codec 剥离多余字段；无 invocation 的进程内调用仍为 `user:owner`。未知 kind / 缺 id 仍抛 `UnknownPrincipalError`。
- **`matterAccess` RPC**：owner-only 的 `createMember` / `getMember` / `listMembers` / `revokeMember` 与成员可调用的 `whoami`（返回 `{ actor, kind, id? }`，owner 为 `{ actor: 'user:owner', kind: 'owner' }`，成员为 `{ actor: 'user:MEM-1', kind: 'member', id: 'MEM-1' }`）。成员目录不要求团队存在；团队插件不要求权限插件存在（§5.4）。

**成员动作矩阵（已定）**：

| 动作 | owner | member（权限插件挂载后） | 说明 |
|---|---|---|---|
| `matterItems/get` / `list` / `events` / `derive` / `capabilities` | 允许 | 允许（固定只读） | 成员读全部 Item 与事件；无逐 Item 过滤（已知限制） |
| `matterItems/create` / `update` / `attach` / `detach` / `setFields` / `answer` | 允许 | 拒绝 `remote-access/denied` | 内核写只归 owner（与 M4/M5 边界一致） |
| `matterBots/*` / `matterExternal/*` | 允许 | 拒绝 `remote-access/denied` | 不开放 bot / external 主体与写面；外部回执仍走回调路由 |
| `matterAccess/whoami` | 允许 | 允许 | 验证主体与 actor 推导 |
| `matterAccess/createMember` / `getMember` / `listMembers` / `revokeMember` | 允许 | 拒绝 `remote-access/denied` | 成员目录由 owner 管理 |
| `matterComments/add` / `list` / `events` | 允许 | 仅在评论插件挂载且权限插件挂载时允许 | 成员评论 actor 为 `user:<memberId>` |
| `matterTeams/getTeam` / `listTeams` | 允许 | 仅在团队插件挂载且权限插件挂载时允许 | 成员只读团队；写操作 owner-only |
| `matterNotifications/*`、`matterIntegrations/*`（示例） | 允许 | 拒绝 | M6 不向成员开放通知与集成示例 |
| `GET /api/v1/events`（SSE）与 DSH `session/*` | 允许 | 401 / 策略拒绝 | Provider 不放行非 RPC POST 路径；`session/*` 无 member 动作 |

### 5.3 与 M5 `receiptToken` 回调路由的关系（已定）

M5 的 `POST /api/matterExternal/callback` 保持 exact 路由 + `auth: 'anonymous'` + handler 自验每任务一次性 Bearer `receiptToken` 的实现，**不升级为 AuthenticationProvider、不创建 external Peer、不经过 `resolveCaller`、不进 Gateway**。原因：回调 token 只绑定一条任务，事件 actor 固定 `external:<executorId>`，外部系统不需要 Typert envelope / Cookie / Peer 生命周期；迁入 Provider 反而扩大非 owner 攻击面。共存边界：webserver 对 `auth: 'anonymous'` 路由直接放行、不调用 Provider；成员 Provider 只接受 `Authorization: Bearer mat_...` 且只限 Matter RPC POST 路径，因此成员令牌打回调路由会被 M5 handler 判为无效 token 返回 401，回调 `receiptToken` 打 owner RPC 仍被 Provider 拒绝（401）；两者互不认领。`resolveCaller` 不新增 `external` 分支。若未来外部系统需要读 Matter RPC，再在权限插件声明 `external` 主体 + Provider + policy，作为后续演进，不在 M6。

### 5.4 bot 与团队关系（已定）

`bot` 主体直连 RPC 仍不开放：Bot 执行由 `@matter/bot-controller` 进程内 `BotRuntime` 受信派生 `bot:<botId>` 写内核（M4 已定），M6 不创建 bot Peer、不注册 bot policy、不开放 bot token；`resolveCaller` 的 `bot` 分支继续不可达。**团队不是权限的必要前提**：`@matter/plugin-access` 的成员目录独立存储，`@matter/plugin-team` 只提供 Team 与成员 actor 列表；两个插件可各自单独挂载，均不 import 对方；团队不存在时权限仍工作，权限不存在时团队仍 owner-only 工作；未来要「团队决定权限」再引入可选服务协作，M6 不做。Team 模型见 §6.1。

## 6. 团队 / 评论 / 通知 / 集成

### 6.1 团队插件（`@matter/plugin-team`，最小实现）

- **模型**：`Team` = `{ id: 'TEAM-<n>', name: string, description?: string, owner: 'user:owner', members: string[], createdAt: number, updatedAt: number }`；`name` 1–64 字符去空白、拒绝控制字符、全局唯一（重复 `team/conflict`）；`description` ≤500 字符；`owner` 固定 `user:owner` 由服务端写；`members` 是 actor 字符串列表（`^(?:user|bot):[A-Za-z0-9._-]+$`，单条 ≤100 字符，去重保序）。内存 `TeamStore` 端口（`insertTeam` / `putTeam` / `getTeam` / `getTeamByName` / `listTeams`）与 `MemoryTeamStore`；M6 不提供事件流（团队是当前状态，不是 Timeline 事实；若未来要审计再追加插件自有事件流）。
- **`matterTeams` 5 方法**：`createTeam(request: { name; description? })` → `Team`；`getTeam(teamId)` → `Team | null`；`listTeams()` → `readonly Team[]`（`createdAt` / `id` 升序）；`addMember(teamId, request: { actor })` → `Team`（成员已存在则幂等 no-op 不更新 `updatedAt`；非法 actor `team/invalid`；团队不存在 `team/not-found`）；`removeMember(teamId, request: { actor })` → `Team`（不存在成员幂等 no-op；未知团队 `team/not-found`）。owner 可写，成员只读（经 `matterAccess` 注册 `matterTeams/getTeam` / `listTeams`）。错误码 3 个：`team/invalid`、`team/not-found`、`team/conflict`。DTO JSON-safe、无 `actor` 入参（`actor` 仅 addMember/removeMember 的 **成员值**字段，调用者 actor 仍由 principal 推导且只用于事件/审计；M6 无团队事件因而仅校验格式）、无删除团队。

### 6.2 评论插件（`@matter/plugin-comments`，最小实现）

- **模型**：`Comment` = `{ id: 'CMT-<n>', itemId: string, author: Actor, body: string, createdAt: number }`；按 `itemId` 关联 Item，**不是 Item capability、不写 Item 字段、不写内核事件**；`@matter/plugin-comments` 不新增 capability（12 个内置 capability 与插件 capability 命名空间约定都保持原样，不使用 `<plugin>:<name>` 能力）。`body` 去首尾空白后 1–4000 字符、拒绝 NUL；`author` 由 `resolveCaller(this.ctx.invocation)` 推导（owner 为 `user:owner`，成员为 `user:<memberId>`），请求 DTO 禁止 `author` / `actor` / `createdAt`。`CommentStore` 端口：`insertComment(comment, event)`（评论与事件原子写入）、`getComment(id)`、`listComments({ itemId?, limit?, cursor? })`、`appendEvent(event)`、`readEvents({ itemId?, since?, limit? })`；`MemoryCommentStore` 持有共享 `comment_events`（`seq` 单调只追加，与 M4 `RunStore` / M5 `ExternalTaskStore` 同构，独立 `seq` 空间，不碰内核事件 `seq`）。
- **事件**：`comment/added`，payload `{ comment, actor, at }`，`itemId` 列在事件行上；与内核事件形状对齐但只存在于评论插件自己的事件流；不进入 `matterItems/events`、不进入 DSH 会话日志。M6 不做编辑 / 删除 / 回复线程 / @ 提醒。
- **`matterComments` 3 方法**：`add(itemId, request: { body })` → `Comment`（先校验 body 与 Item 存在：Item 不存在或非法 `comment/item-not-found`；body 非法 `comment/invalid`；插入评论 + `comment/added` 原子写入）；`list(request?: { itemId?; limit?; cursor? })` → `{ comments: Comment[]; next?: string }`（按 `createdAt` / `id` 升序，默认 50、最大 200，opaque base64url 游标）；`events(request?: { itemId?; since?; limit? })` → `{ events: CommentStoredEvent[]; next?: number }`（按 `seq` 升序，默认 100、最大 200，`next` 为末条 `seq`）。错误码 2 个：`comment/invalid`、`comment/item-not-found`。
- **与权限协作**：`apply` 用 `ctx.inject(['matterAccess'], (scope) => scope.effect(() => scope.matterAccess.registerMemberActions(['matterComments/add','matterComments/list','matterComments/events']), 'matter-plugin-comments: member actions'))` 可选注册；权限插件缺失或已卸载时仅 owner 可调用，评论功能仍工作。与 M4/M5 兼容：评论不改 `Run` / `ExternalTask` / `assignment`；未来 Timeline UI 可将 `matterComments/events` 作为第五源合并，M6 不做 UI。

### 6.3 通知插件（`@matter/plugin-notifications`，最小实现）

- **触发模型（已定）**：通知不是决策队列的拥有者，只是「决策队列 → 渠道适配器」的桥。内核 `ItemService` 无事件订阅 API，插件只读轮询 `ctx.item.readEvents` 内核事件流（`item/created`、`item/updated`、`capability/attached`，周期 `Config.pollIntervalMs` 默认 100ms，`ctx.effect` 清理定时器）：挂载时记下事件流当前末尾 `seq` 并扫描一次已有 open decision（`item.list({ capability: 'decision', where: [{ path: 'decision.state', op: 'eq', value: 'open' }] })`），随后每周期读 `seq > cursor` 的新事件，对事件涉及的 Item 通过 `ctx.item.get(itemId)` 读取快照，判定「挂了 `decision` 且 `fields.decision.state === 'open'`」；按 `(decisionItemId, channel)` 去重（已通知过不再重复投递；答复后不再投递；不提供撤回/重开）；轮询读取、快照读取与适配器异常均隔离，不打断宿主。不修改 Item / decision 字段、不写内核事件、不调用 `answer`。
- **记录与适配器**：`Notification` = `{ id: 'NTF-<n>', decisionItemId: string, kind: 'decision-open', channel: string, status: 'delivered' | 'failed', createdAt: number, ackAt?: number, error?: string }`；`NotificationAdapter` = `{ channel: string; send(input: { notification: Notification; decisionItemId: string; itemTitle: string }): Promise<void> | void }`；`ctx.matterNotifications.registerAdapter(adapter): () => void` 注册渠道（重复 channel 拒绝，卸载自动注销），内置 `memory` 记录适配器（始终成功投递，记录即证据）；每次投递写一条 `Notification`（适配器抛错则 `status: 'failed'` + `error`，不重试、不阻塞内核写）；同一决策对每个已注册 channel 各一条记录。**M6 不实现桌面 / 邮件 / Webhook 适配器**（无凭据、无外网；接口留给后续渠道插件），不复用 DSH 账号通知条 / schedule / action-cards。
- **`matterNotifications` 2 方法（owner-only）**：`list(request?: { limit?; cursor? })` → `{ notifications: Notification[]; next?: string }`（按 `createdAt` / `id` 升序，默认 100、最大 500）；`ack(notificationId)` → `Notification`（写 `ackAt`；已 ack 幂等返回当前记录；不存在或非法 `notification/not-found`）。错误码 2 个：`notification/invalid`、`notification/not-found`。可选注入 `matterAccess` 时不注册成员动作（成员不可读通知）。与 M4/M5 兼容：bot 运行失败 / 外部任务升级创建的 `decision` Item 同样走内核事件被通知插件发现；通知插件不修改升级链与 `answer` 行为。

### 6.4 集成示例插件（`@matter/plugin-integration`，可选示例）

- **接口与实体**：`IntegrationLink` = `{ id: 'LNK-<n>', itemId: string, provider: string, externalId: string, url?: string, state?: string, summary?: string, lastSyncedAt?: number, createdAt: number, updatedAt: number }`；`IntegrationProvider` = `{ id: string; sync(input: { link: IntegrationLink }): Promise<{ state: string; summary?: string }> | { state: string; summary?: string } }`；`ctx.matterIntegrations.registerProvider(provider): () => void` 注册提供方（重复 id 拒绝，卸载注销）；`provider` id 匹配 `^[a-z][a-z0-9-]{0,31}$`，`externalId` 1–200 字符，`url` ≤1000 字符；内存 `IntegrationStore` 端口 + `MemoryIntegrationStore`；无事件流（链接记录保存 `state` / `summary` / `lastSyncedAt`；未来需要审计时再加插件自有事件流）。
- **内置 `example` 提供方**：插件配置 `Config` = `{ exampleEndpoint?: string; syncTimeoutMs?: number }`（默认 `syncTimeoutMs: 5000`）；`apply` 注册 `example` 提供方：`sync` 用 `fetch` 对 `GET <exampleEndpoint>?provider=<provider>&externalId=<externalId>` 发起真实回环请求（`AbortSignal.timeout(syncTimeoutMs)`），期望 200 JSON `{ state: string; summary?: string }` 并校验长度（state ≤100、summary ≤1000）；未配置 `exampleEndpoint`、网络/超时/非 200/JSON 非法/字段超限统一映射 `integration/provider-failed`（details `{ linkId, provider, reason }`）。真实 GitHub / Linear / 日历 / 邮件提供方不在 M6；未来提供方作为独立插件注册到同一服务，不修改本插件。
- **`matterIntegrations` 4 方法（owner-only）**：`linkItem(itemId, request: { provider; externalId; url? })` → `IntegrationLink`（校验 Item 存在 `integration/item-not-found`、provider 已注册 `integration/provider-not-found`、参数合法 `integration/invalid`、同 Item+provider+externalId 不重复 `integration/invalid`）；`listLinks(request?: { itemId?; provider?; limit?; cursor? })` → `{ links: IntegrationLink[]; next?: string }`（默认 50、最大 200，按 `createdAt` / `id` 升序）；`syncLink(linkId)` → `IntegrationLink`（调用提供方并更新 `state` / `summary` / `lastSyncedAt` / `updatedAt`；链接不存在 `integration/link-not-found`）；`unlinkLink(linkId)` → `IntegrationLink`（删除并返回原记录；不存在 `integration/link-not-found`）。错误码 5 个：`integration/invalid`、`integration/item-not-found`、`integration/link-not-found`、`integration/provider-not-found`、`integration/provider-failed`。
- **离线真机验证**：隔离宿主启动一个本地回环 HTTP 模拟外部系统（Node `http`，类似 M5 `fake-external-system.mjs`），在插件 row config 配置 `exampleEndpoint: http://127.0.0.1:<port>/issue`；owner 经 RPC `linkItem` → `syncLink` → 断言 `state` / `summary` / `lastSyncedAt` 更新（含一次失败模拟 → `integration/provider-failed`）→ `unlinkLink`；无外网、无凭据，token 不出现。真实第三方提供方、OAuth、webhook、写回外部系统明确推后（§15 P5）。

## 7. 内核不变性

- **内核不可动清单（任何挂摘前后必须完全一致）**：`@matter/item` 源码与测试（12 个内置 capability 及顺序、`version: 1`、字段 / 派生 / 错误码 / 事件词表 / `ItemStore` 端口）；`matterItems` 11 个方法（get / list / create / update / attach / detach / setFields / answer / events / derive / capabilities）与错误码；SSE `GET /api/v1/events` 路径与帧形状；`matterBots` 8 方法、`bot:*` 错误码、`Run` 状态机；`matterExternal` 7 方法、`external/*` 错误码、`POST /api/matterExternal/callback` exact anonymous 路由与 token 校验；`resolveCaller` 三份源码与 owner / member / bot 映射；`@matter/ui-matter` 组件、槽位注册数（6 注册 / 4 页签）、路由与 locale 键；`assemble.mjs` 既有 controller 装配行为。
- **插件可动清单**：`packages/plugins/*` 五个新包、profile bundle 选择与 `cordis.patch.yml` 插件行、隔离验证脚本与证据；实现 PR 只允许对根接线做必要增补（`tsconfig.host.json` paths/references、`assemble.mjs` 可选的插件挂载/停用参数、生成目录与文档预算），不得修改内核包源码或既有契约。
- **不变性不变量**：插件挂载与摘除不改变内核 RPC 的方法集合、DTO 形状、错误码集合、事件 kind 集合与 capability 描述符；插件不向内核事件流写事件，不向 capability registry 注册/注销能力，不改 `Item` 字段；权限插件通过 DSH 自带 Gateway 拒绝非授权成员调用，不改变 owner 调用路径与 actor；评论/通知/集成只写各自内存 store / 事件流；任一插件卸载后其 Cordis 服务键、Remote 命名空间、HTTP 路由、定时器、事件订阅、Peer 与 policy 均不可见且无错误日志；其他插件可选依赖缺失时自动降级为 owner-only 或不提供成员动作，不阻塞激活。
- **「挂摘前后对比」验收口径（已定）**：隔离宿主按固定内核场景产出**归一化内核指纹**（记录：`capabilities()` 的 id/version/字段/依赖/派生顺序；固定种子下的 Item 快照与派生值；Item 事件序列的 kind / actor / changed / item 字段；决策队列与 `answer` 结果；`matterBots` 的 Bot / assign 结果；`matterExternal` 执行体 / 派单 / 直连回调完成的 `ExternalTask` 与事件 actor；方法清单与错误码清单）；归一化只剔除时间戳、随机 token 与其派生字段、临时端口；基线（不挂任何插件）与每个「挂载 / 逐个摘掉 / 全部摘掉」阶段必须逐字段 deep-equal。附带断言：`--dump-config` 行存在/消失与 `disabled: true` 正确；插件命名空间在挂载时返回预期结果、摘除后端点不可用（Gateway 返回未知方法/命名空间错误或 404/401）；成员令牌在权限插件挂载时可按矩阵调用、摘除后 401；内核指纹对比失败即退出码非 0，证据落盘。

## 8. 契约变更

**既有契约零变更（已定）**：`matterItems` 11 方法、`matterBots` 8 方法、`matterExternal` 7 方法及其错误码、`matterItems/events` / SSE 帧、`Item` / `Bot` / `Run` / `ExternalExecutor` / `ExternalTask` / `EvidenceRef` DTO 全部不变；`@matter/item` 仍 12 个内置 capability；不新增内核事件 kind；不新增 SSE 或 Typert stream 方法。新增内容全部在插件命名空间与插件自有 DTO / 错误码（`RemoteErrorDetailsMap` 声明合并）：

| 命名空间 | 方法（参数 → 返回） | 权限 | 错误码 |
|---|---|---|---|
| `matterTeams` | `createTeam({ name, description? }) → Team`；`getTeam(teamId) → Team \| null`；`listTeams() → Team[]`；`addMember(teamId, { actor }) → Team`；`removeMember(teamId, { actor }) → Team` | owner 全部；member 只在权限插件挂载时允许 `getTeam` / `listTeams` | `team/invalid`、`team/not-found`、`team/conflict` |
| `matterAccess` | `createMember({ name }) → { member, token }`；`getMember(memberId) → Member \| null`；`listMembers() → Member[]`；`revokeMember({ memberId }) → Member`；`whoami() → { actor, kind, id? }` | owner 全部；member 仅 `whoami` | `access/invalid`、`access/not-found`（成员认证失败为 HTTP 401；拒绝调用为 Gateway `remote-access/denied`） |
| `matterComments` | `add(itemId, { body }) → Comment`；`list({ itemId?, limit?, cursor? }) → { comments, next? }`；`events({ itemId?, since?, limit? }) → { events, next? }` | owner 全部；member 仅在权限插件挂载时允许全部 3 个（评论 author 为 `user:<memberId>`） | `comment/invalid`、`comment/item-not-found` |
| `matterNotifications` | `list({ limit?, cursor? }) → { notifications, next? }`；`ack(notificationId) → Notification` | owner-only（member 拒绝） | `notification/invalid`、`notification/not-found` |
| `matterIntegrations`（可选示例） | `linkItem(itemId, { provider, externalId, url? }) → IntegrationLink`；`listLinks({ itemId?, provider?, limit?, cursor? }) → { links, next? }`；`syncLink(linkId) → IntegrationLink`；`unlinkLink(linkId) → IntegrationLink` | owner-only（member 拒绝） | `integration/invalid`、`integration/item-not-found`、`integration/link-not-found`、`integration/provider-not-found`、`integration/provider-failed` |

- **actor 与 token**：`actor` 一律由 `resolveCaller(this.ctx.invocation)` 推导，DTO 不接受 `actor` / `author` / `owner`；`member` 首次可达，actor 为 `user:<memberId>`；`owner` 仍为 `user:owner`；`bot` 分支仍不可达；`external` 临时回调路由仍由 token 推导 `external:<executorId>`。成员 token 只出现在 `createMember` 响应一次（明文），其余 DTO 只含成员元数据；存储只留 SHA-256。
- **Typert wire 约束**：所有新 DTO 是纯 JSON 值（无函数 / `Date` / `Map` / `Set` / `unknown` / `bigint`）；枚举用 string literal union；可选字段用 `?`；分页游标为 opaque base64url string，`events` 的 `next` 为末条 `seq`；每个插件包生成五份 Typert exports 并通过 `verify-package-exports`；插件包之间不共享 DTO，需要共享的类型放回所属域包或声明为结构切片。
- **DSH profile 契约**：插件包 manifest 的 `dsh.bundle.patch`、`dsh.profile.bundles` 顺序与 `cordis.patch.yml` `insert` / `disabled` 行是新增的运行期挂摘契约；`ctx.matterAccess.registerMemberActions`、`ctx.matterNotifications.registerAdapter`、`ctx.matterIntegrations.registerProvider` 是插件间 Cordis 服务契约（可选依赖，不作为跨包 import）。

## 9. 前端

- **无前端改动（已定）**：M6 不改 `@matter/ui-matter` 的任何文件（contract / domain / apply / views / CSS / locale 均不变），不新增路由、槽位注册、侧栏入口、详情页签或面板；`apply.spec.ts` 保持 6 个注册 / 4 个页签；不新增 `locale/*.json` 键；不更新 mock-client；不跑浏览器真机、不录 GIF。理由：M6 验收是「挂摘前后内核行为不变」，评论 / 团队 / 通知 / 集成的最小实现先稳定 host 契约与权限边界；插件 UI 若纳入会引入新槽位、组件几何对齐与浏览器证据，属于额外 WP 且需用户确认（§15 P7）。
- **视图不独立成包（建议默认，§15 P6）**：7 视图与文档详情继续留在 `@matter/ui-matter`。成本：拆包需要把 `MatterMainPage` 的视图切换、`MatterViewKind`、`view-helpers` / `viewport-hooks` / `view-state` / `Toolbar` / `FilterPanel` / `DisplayPanel` / `EmbeddedItemView` 与 `domain/*-views.ts` 投影切成跨包契约，多个 client 插件各自注册槽位并共享 store，更新 `client-domain-graph` / `client-route-resolution` / `apply.spec` 注册数，且 `lib/client.js` 7.7MB 主要来自共享 BlockNote vendor 与地图数据，拆包不能显著减小体积；收益是未来单视图独立发布，当前无此需求。保留 §4.2 的 client 插件包约定，待有独立发布需求再按视图拆。
- **门禁**：所有客户端门禁（`client-packages`、`client-domain-graph`、`client-route-resolution`、`client-ui-i18n`、`locale-metadata`、`locale-dictionaries`、`css-selectors`、`theme-attributes`）保持原样通过（无新增客户端文件）。

## 10. 约束

- **i18n / CSS / 主题**：无新增 UI 文案、`aria-label`、`title`、`placeholder` 或 CSS Module；若未来插件带 client 入口，必须经 `t()` 本地化、CSS Module 顶层选择器限定、只消费 `--dsw-*` / `--dsh-*`、不硬编码 `data-theme`、满足 390px / coarse 规则。
- **安全**：成员 token 32 字节随机、`mat_` 前缀、明文仅创建响应一次、服务端只存 SHA-256、日志 / 事件 / DTO / 证据零出现（验证脚本做泄漏扫描与脱敏）；Provider 只在 POST `/api/matter*/<method>` 放行成员，不放行 SSE、exact Fetch、`/connect`、升级、非 Matter 命名空间；policy 默认拒绝（未列动作 `remote-access/denied`），固定动作集不含任何内核写、Bot / External、成员管理；吊销即销毁 Peer 并使在途调用失败；插件卸载释放 Provider / policy / Peer；M5 回调路由保持匿名 + 每任务一次性 token 自验；集成示例只连配置的本地回环端点，不带凭据、不落密钥；不把 token / Cookie / 绝对 home 路径写进日志或证据。
- **离线**：所有插件只用内存 store；集成示例真机验证用本机回环 HTTP 模拟外部系统；挂摘使用 `dsh plugin --offline link:`；验证全程无外网、无模型凭据、无第三方凭据；现有 M4/M5 验证不受影响。
- **服务端依赖**：插件包纯 TypeScript，只依赖 `@matter/item`（需要时）、`zod` 与 Node 标准库（`node:crypto` / `node:http` / `fetch`），不引入第三方依赖；按 M2a/M4/M5 规则用 `peerDependencies` 引用 `cordis` 与 `dsh-typert-protocol`，用 `ctx.get()` 取 DSH 服务（结构化接口，不 import 宿主实现包）；不新增内核错误码、不改 `ItemStore` 事件词表、不 fork DSH、不要求 DSH 新 API。
- **错误处理**：全部错误按 `code` 路由（不解析 `message`）；`details` 必须 JSON 可序列化；插件错误映射进 `RemoteErrorDetailsMap` 并转 `RemoteError`；回调路由 / HTTP 错误形状不变；Provider 认证失败按 DSH 规则返回 `undefined`（最终 401），不以自定义状态码破坏连接层。
- **明确推后与理由**：证据防篡改审计 / 不可变审计需要哈希链、只追加持久化与 SQLite，属于 M2b 开放问题（§9 待拍板 3），M6 保持「事件 + actor + 证据引用」现状；离线写队列需要冲突处理（`expectedRev`）与桌面/Web 一致性设计，前端规划 §10 明确待定；桌面壳差异需要桌面真机；M4/M5 已知限制（进程内队列、重启丢状态、token 轮换、bot 会话未注入 `MEMORY.md` / skill）在权限插件与挂摘验证中不扩大范围；逐 Item 权限需要资源类型声明与所有 RPC 的方法资源 reader 改造，超出「最小非 owner 通路」；真实第三方集成与通知渠道受无外网 / 无凭据验证条件限制，先接口 + 示例。

## 11. 测试计划

| 类 | 用例 |
|---|---|
| 插件包与构建 | 每个插件包 `tsc -b` 与 `generate:typert` 产出 5 产物；`verify-package-exports` 通过；DTO JSON round-trip（无函数 / `Date` / `Map` / `Set` / `unknown`）；错误码集合与 `RemoteErrorDetailsMap` 键一致；`cordis.patch.yml` 行 id / name / config 正确；插件包 tsconfig 与 `tsconfig.host.json` paths/references 对齐 |
| 团队单测 | `createTeam` 校验 name 长度 / 控制字符 / 唯一冲突；description 上限；owner 固定；`getTeam` 未知返回 null；`listTeams` 排序；`addMember` actor 格式 / 去重幂等 / 未知团队 `team/not-found`；`removeMember` 幂等 / 未知团队；`matterTeams` 5 方法 RPC 往返；无 `actor` 调用者入参 |
| 权限单测 | 成员 token 生成 / 哈希索引 / 明文只返回一次；`createMember` / `getMember` / `listMembers` / `revokeMember` / `whoami`；Provider 路径 / 方法 / 头校验矩阵（正确 token + POST `/api/matterItems/list` 通过；GET SSE、`/api/v1/events`、`/connect`、`/api/session/list`、`/api/plugin-manager/*` 返回 undefined；缺失 / 错 token / 吊销后返回 undefined）；Peer 按成员缓存与吊销销毁；`registerPolicy('member')` binding 随成员状态与动作注册变化；固定动作集断言（不含内核写 / bots / external / access 管理）；`explain` 理由；注销 Provider / policy / Peer 的卸载清理；动作注册 disposer 撤销后再次调用被拒 |
| 评论单测 | body 校验（trim、1–4000、NUL 拒绝）；Item 不存在 `comment/item-not-found`；`add` 原子写入评论 + `comment/added`；`list` 过滤 / 排序 / 游标分页不重不漏；`events` 按 itemId / since / limit 分页、seq 单调；actor 来自 principal（owner `user:owner` / member `user:MEM-1`），请求带 `author` / `actor` 被剥离或拒绝；成员动作注册可选注入（无权限插件时 owner-only 仍工作） |
| 通知单测 | 挂载扫描已有 open decision 投递；轮询 `ctx.item.readEvents` 发现 `item/created` / `item/updated` / `capability/attached` 事件中的 open decision（含后挂 decision 能力与事件分页）；已通知去重；answered 不再投递；内置 `memory` 适配器记录；自定义适配器注册 / 重复 channel 拒绝 / 抛错记录 `failed` 不阻塞；`list` 分页 / `ack` 幂等 / 未知 id；卸载清理轮询定时器与适配器（之后新增决策不产生记录） |
| 集成示例单测 | `linkItem` 校验 Item / provider / 参数 / 重复；`listLinks` 过滤 / 分页；`syncLink` 用注入 fetch / 本地 stub 更新 state / summary / lastSyncedAt；未配置 endpoint、超时、非 200、非法 JSON、字段超限映射 `integration/provider-failed`；`unlinkLink`；provider 注册 / 重复 / 卸载；不访问外部系统写接口 |
| 契约与权限集成（单测 / Context 级） | `new Context()` + 权限插件 + 假 Gateway / 真 `remoteAccess`：member 调用固定只读动作 allow、写动作 `remote-access/denied`；评论插件注册后 member 调 `matterComments/add` allow 且 actor `user:MEM-1`；无 policy 时 deny；无权限插件时 member 不可达（无 Provider）；owner 调用一切不变；M5 回调路由未受影响（access 注册 Provider 后匿名 exact 仍不调用认证、token 校验照常） |
| 门禁 | `pnpm run typecheck`、`typecheck:packages`、`generate:typert`、`packages`、`check:docs`、`doc-sync`、`hygiene`、客户端门禁无变化；新插件 `.ts` 文件 per-file 100% 覆盖率（沿用仓库覆盖率门禁） |
| 隔离宿主真机（L2，WP6） | `default-workspace/verification/M6/run-m6.mjs`：隔离 `HOME` / `DSH_HOME` / profile，挂 `@matter/item-controller/host` + `@matter/bot-controller/host` + `@matter/external-controller/host`（内核宿主），无外网 / 无模型凭据。阶段 0 基线：跑固定内核场景 A（能力 12 与顺序；Item create / attach / setFields / detach / derive / list / get / events；decision 队列 / answer；Bot create / assign；External executor create / dispatch / 直连回调 completed；方法/错误码清单），产出归一化 `baseline.json`。阶段 1 挂载：用真实 `dsh plugin --profile m6 add --offline link:<repo>/packages/plugins/<pkg>` 依次挂 team / access / comments / notifications / integration；`--dump-config` 断言 5 行；跑同一内核场景 A 断言与基线 deep-equal；跑插件场景：B 团队 CRUD / 成员；C 权限（创建成员、成员 Bearer 调 `whoami` / `matterItems/list` / `get` / `events` 通过，调 `matterItems/update` / `matterBots/createBot` / `matterAccess/createMember` 得 `remote-access/denied`，成员打 SSE 401，吊销后 401）；D 评论（owner + member 评论，actor 分别 `user:owner` / `user:MEM-1`，列表 / 事件分页）；E 通知（挂载后扫描与新建 open decision 都产生 `NTF-*` 记录且不重复，ack；bot/外部升级 decision 同理可选）；F 集成示例（本地回环模拟外部系统，`linkItem` → `syncLink` 成功与失败 → `unlinkLink`）；G M5 回调兼容（member 挂载时外部回执匿名路由仍 200，成员 token 打回调 401，回调 token 打 RPC 401）。阶段 2 逐个摘掉：按 `dsh plugin --profile m6 remove --offline @matter/plugin-<pkg>` 逐个移除（notifications → comments → access → team → integration，顺序可配置），每次重启宿主并重跑内核场景 A 与基线 deep-equal，断言被摘命名空间不可用、权限摘掉后成员请求 401、无错误日志；另做一次 `disabled: true` patch 停用验证（`--dump-config` 显示 disabled 且插件不激活）。阶段 3 全部摘掉：profile 与基线等价，内核指纹一致。证据：`transcript.json` / `baseline.json` / `comparison.json` / `dump-config-*.txt` / `host-log.txt` / `wp-m6-output.txt` / `gates.txt`，token / Cookie 脱敏并写后回读扫描零泄漏；退出码 0，失败非 0 |

**「挂摘前后对比」造法与判定（已定）**：不写测试后门、不给生产代码加验证开关；内核场景只使用既有 RPC 与真实 HTTP 回调，插件场景只使用新插件公开 RPC；每阶段重启宿主使内存 store 从零开始，固定种子 / 顺序保证归一化指纹可比；对比用脚本内置 deep-equal（对象排序键、剔除 `at` / `createdAt` / `updatedAt` / `lastSyncedAt`、token 明文与哈希、临时端口与证据路径）；任何内核字段差异或非预期 actor / 事件即失败。集成示例的模拟外部系统放在 `default-workspace/verification/M6/fixtures/`（本地 `node:http` 服务，类似 M5 `fake-external-system.mjs`），不发布、不进生产包。

## 12. 依赖与版本

调研结论（2027-01-01 只读核查 + 本机离线探针；安装留待实现 PR）：

| 项 | 结论 |
|---|---|
| DSH 宿主 | `0.4.0-rc.1`（`cordis 4.3.0`、`dsh-typert-protocol 0.4.0-rc.1`）；权限最小实现只用已有服务/接口：`@deepseek-ai/cordis`（Plugin Context / 服务）、`@deepseek-ai/dsh-typert-protocol`（`@Remote`、`PrincipalMap`、`RemoteErrorDetailsMap`）、`ctx.connection.createPeer`、`ctx.connection.authentication.register`、`ctx.remoteAccess.registerPolicy` / `decide` / `invalidate`；不新增 DSH 包、不要求 DSH 新 API、不 fork |
| 插件挂摘通道 | `dsh plugin --profile <name> add --offline link:<abs dir>` / `remove <pkg>`（pnpm 10.34.9 的 `remove` 不接受 `--offline`）已用本机探针验证离线可用并保留既有 profile bundles / patch；`dsh --profile <name> --dump-config` 显示 `insert` 行与 `disabled: true`；bundle manifest `dsh.manifestVersion: 1` + `dsh.bundle.patch` 生效；隔离 profile 沿用 `assemble.mjs` 的 `dsh-base` + `dsh-web-app` 组合并追加插件 bundle |
| DSH 权限先例 | `dsh-host-authentication-token`（`ConnectionAuthentication.register` + `createPeer`）、`dsh-experimental-liveshare`（`PrincipalMap` 合并 + `share-viewer` 主体 + `registerPolicy` + `createPeer`）、`dsh-api-gateway`（非 owner `remoteAccess.decide` 与 `remote-access/denied`）、`dsh-api-remote-access`（policy binding / snapshot / `allows`）均已核对类型与实现 |
| 新工作区包 | `@matter/plugin-team`（`packages/plugins/team`）、`@matter/plugin-access`（`packages/plugins/access`）、`@matter/plugin-comments`（`packages/plugins/comments`）、`@matter/plugin-notifications`（`packages/plugins/notifications`）、`@matter/plugin-integration`（`packages/plugins/integration`，可选示例）；每个包依赖 `@matter/item`（需要时）与 `zod 4.6.6`，peer `@deepseek-ai/cordis ~4.3.0` / `@deepseek-ai/dsh-typert-protocol >=0.3.0-rc.2 <0.5.0`，开发依赖复用根版本 |
| 根接线 | `tsconfig.host.json` 加 5 个 paths 与 references；根 `scripts/generate-typert.mjs` 自动发现 workspace 的 Typert 包（实现 PR 确认产生 5 个新包产物）；`packages/api/item-controller/scripts/m2a-host/assemble.mjs` 增加可选 `plugins` / `disabledPlugins` 参数（仅验证用；不改变既有 `withBots` / `withExternal` / `withUiMatter` / `withScriptedLlm` 行为）；每个新包 `README.md` 与 `docs/subsystems/` 不强制新子系统页（插件领域小，README 承载契约；若实现 PR 认为需要则新增并登记） |
| 第三方依赖 | 不新增浏览器依赖；服务端不新增运行依赖（`zod` 已为既有 controller 依赖）；验证不引入测试框架新依赖（复用 `node:test` / vitest 与 Node 标准库 `http` / `crypto`） |
| 验证专用 fixture | 本地模拟集成系统 `default-workspace/verification/M6/fixtures/fake-integration-system.mjs`（只挂验证脚本，不发布）；M6 不需要脚本化 LLM 适配器（不派 bot Run） |

## 13. 交付物

| WP | 文件边界 | 验收点 |
|---|---|---|
| WP1 插件接入与团队插件 | `packages/plugins/team/`（`package.json`、`tsconfig.json`、`tsconfig.test.json`、`cordis.patch.yml`、`README.md`、`src/{types,store,service,errors,remote,host,index}.ts`、`scripts/generate-typert.mjs`、`tests/`）；根 `tsconfig.host.json`（paths + references）；`packages/api/item-controller/scripts/m2a-host/assemble.mjs`（可选插件挂载 / 停用参数）；`scripts/doc-budgets.manifest.json`（新包 README 若在预算范围） | `@matter/plugin-team` 构建 + 5 产物；`matterTeams` 5 方法 RPC 往返与 3 错误码；`dsh plugin --profile ... add --offline link:<dir>` / `remove` 与 `--dump-config` 离线可用；owner-only 与成员只读（经 access）测试；包 README 达标；`typecheck` / `typecheck:packages` / `packages` 绿 |
| WP2 权限插件（`member` 最小通路） | `packages/plugins/access/`（`package.json`、`cordis.patch.yml`、`README.md`、`src/{types,members,store,errors,provider,policy,service,remote,host,index}.ts`、`scripts/generate-typert.mjs`、`tests/`）；`tsconfig.host.json` 增补；根生成器产物 | `PrincipalMap` 合并 `member`；Provider 仅放行 POST `/api/matter*/<method>` 且校验 `Bearer mat_`；Peer 缓存 / 吊销销毁；`remoteAccess.registerPolicy('member', ...)` 固定只读 + 动作注册 seam；`matterAccess` 5 方法；成员调用矩阵测试（allow / `remote-access/denied` / 401）；卸载清理 Provider / policy / Peer；token 不泄漏；`matterItems` / `matterBots` / `matterExternal` 源码零改动 |
| WP3 评论插件 | `packages/plugins/comments/`（`package.json`、`cordis.patch.yml`、`README.md`、`src/{types,store,service,errors,remote,host,index}.ts`、`scripts/generate-typert.mjs`、`tests/`）；`tsconfig.host.json` 增补 | `matterComments` 3 方法 + 2 错误码；评论与 `comment/added` 原子写入；独立 `seq` 事件流分页；actor 主体验证（owner / `user:MEM-1`）；可选注入 `matterAccess` 注册成员动作与卸载撤销；无权限插件时 owner-only 仍工作 |
| WP4 通知插件 | `packages/plugins/notifications/`（`package.json`、`cordis.patch.yml`、`README.md`、`src/{types,store,adapters,watcher,service,errors,remote,host,index}.ts`、`scripts/generate-typert.mjs`、`tests/`）；`tsconfig.host.json` 增补 | `matterNotifications` 2 方法 + 2 错误码；挂载扫描 + 只读轮询 `ctx.item.readEvents` 发现 open decision；`(decisionItemId, channel)` 去重；内置 `memory` 适配器与注册 / 注销；失败记录不阻塞；卸载后不再投递；通知插件只读不改决策 |
| WP5 集成示例插件（可选） | `packages/plugins/integration/`（`package.json`、`cordis.patch.yml`、`README.md`、`src/{types,store,providers,service,errors,remote,host,index}.ts`、`scripts/generate-typert.mjs`、`tests/`）；`tsconfig.host.json` 增补；`default-workspace/verification/M6/fixtures/fake-integration-system.mjs`（验证用本地回环 HTTP 服务） | `matterIntegrations` 4 方法 + 5 错误码；`IntegrationProvider` 注册 / 注销；内置 `example` 提供方经配置端点同步成功与失败映射 `integration/provider-failed`；不写外部系统、不落凭据；可选挂摘不影响内核 |
| WP6 隔离宿主挂摘真机与证据 | `default-workspace/verification/M6/run-m6.mjs`、`default-workspace/verification/M6/fixtures/fake-integration-system.mjs` + `README.md`、`baseline.json`、`transcript.json`、`comparison.json`、`dump-config-*.txt`、`host-log.txt`、`wp-m6-output.txt`、`gates.txt`；`docs/cookbook/stage-verification.md` M6 小节补可执行命令与证据清单；`docs/architecture.md` 现状 / 包地图补插件包（实现落地后）；`frontend-plan.md` §10 标注视图拆包决定（如实现 PR 需要）；新包 README 文档预算登记 | 阶段 0 基线、阶段 1 全挂（A–G 场景）、阶段 2 逐个摘掉 / 停用、阶段 3 全摘；每次内核场景与基线 deep-equal；插件命名空间 / 服务 / 副作用消失；成员 token 401；M5 回调兼容；无外网无凭据；证据脱敏零泄漏；退出码 0，失败非 0；`check:docs` / `doc-sync` / `typecheck` / 全量门禁绿 |

**文档（实现 PR 同步）**：本规格（状态更新）；`docs/cookbook/stage-verification.md` M6 小节命令与证据清单；`docs/architecture.md` 现状与包地图（插件包落地后）；`docs/design/frontend-plan.md` §10 标注视图不拆包与离线 / 桌面推后结论；`docs/subsystems/` 如有新插件子系统页则同步（README 亦可承载）；每个新插件包 `README.md`；`docs/dependency-catalog.md` / `docs/module-graph.md` 重新生成；`scripts/doc-budgets.manifest.json` 对应上限。**本规格 PR 只改** `docs/design/m6-plugins-spec.md`、`docs/architecture.md` 文档地图、`scripts/doc-budgets.manifest.json`。

## 14. 已定决策

| # | 决策 | 决定 | 性质 |
|---|---|---|---|
| Q1 | 插件形态 | 插件是独立 workspace 包 `@matter/plugin-<name>`（`packages/plugins/<name>`），带 `dsh.bundle.patch`、Cordis host 插件、可选 client 入口与自有 Typert Remote；不自建插件管理器、不 fork DSH、不改内核包 | 已定 |
| Q2 | 挂摘机制 | 用 DSH 官方 profile 通道：`dsh plugin --profile <name> add/remove --offline link:<dir>` + bundle patch `insert` / `disabled: true`；`--dump-config` 为证据；挂摘是 profile 组合变更（重启 / 重组），不做运行中半卸载 | 已定 |
| Q3 | 内核不变性 | M6 零改动 `@matter/item` / 三个 controller / `@matter/bot` / `@matter/external` / `ui-matter`；12 个内置 capability、既有 RPC / 错误码 / 事件词表 / 路由 / UI 全不变；插件只写自有 store / 事件流 | 已定 |
| Q4 | 权限开放面 | 只新增 `member` 主体（`PrincipalMap` 合并 + Bearer `mat_` Provider + `createPeer` + `remoteAccess.registerPolicy('member', ...)` 全局白名单）；不放行 bot / external 直连 RPC；不放行成员 SSE / DSH `session/*`；最多「内核只读 + 插件注册动作」 | 建议默认（待拍板，§15 P1） |
| Q5 | M5 回调共存 | `POST /api/matterExternal/callback` 保持 exact + anonymous + 每任务一次性 `receiptToken` 自验，不迁 Provider、不建 external Peer、`resolveCaller` 不加 external 分支；Provider 只认领 Matter RPC POST 路径，两者互不认领 | 已定 |
| Q6 | 团队与权限关系 | 团队插件独立（Team + members，无事件流）；权限插件不依赖团队；团队不是权限前提；二者可选协作（团队可选向 access 注册成员只读动作） | 建议默认（待拍板，§15 P2） |
| Q7 | 评论建模 | 评论是插件自有 `Comment` 实体 + `comment_events` 独立事件流（`comment/added`），按 `itemId` 关联；不是 Item capability、不写 Item 字段与内核事件；成员可评论由 access 动作注册允许 | 建议默认（待拍板，§15 P3） |
| Q8 | 通知模型 | 通知 = 决策队列只读 watcher + `NotificationAdapter` 接口 + 内置 `memory` 记录适配器 + `Notification` 记录和 ack；只读轮询 `ctx.item.readEvents` 内核事件（含挂载扫描），不拥有/修改决策；M6 不做桌面 / 邮件真实通道 | 建议默认（待拍板，§15 P4） |
| Q9 | 集成范围 | 通用 `IntegrationLink` / `IntegrationProvider` 接口 + 1 个可选示例插件 `@matter/plugin-integration`（`example` 提供方连配置的本地回环端点，模拟外部系统验证）；真实 GitHub / Linear / 日历 / 邮件推后 | 建议默认（待拍板，§15 P5） |
| Q10 | 视图拆包 | 7 视图与文档详情留在 `@matter/ui-matter`，M6 不拆包；保留 client 插件入口约定供未来独立发布 | 建议默认（待拍板，§15 P6） |
| Q11 | M6 前端范围 | 无 UI 改动、无新槽位 / 路由 / locale / CSS、无浏览器验证与 GIF；`apply.spec` 保持 6 注册 / 4 页签 | 建议默认（待拍板，§15 P7） |
| Q12 | 跨期遗留项 | 证据防篡改审计、离线写队列、桌面壳与 Web 差异、逐 Item 权限、bot 会话记忆 / 技能注入、M4/M5 进程内队列与持久化明确推后，不在 M6 展开 | 建议默认（待拍板，§15 P8） |
| Q13 | 存储与状态 | 所有插件用内存 store（进程内单宿主），无 SQLite / 跨进程恢复；与 M4/M5 口径一致；重启丢插件状态属已知限制 | 已定 |
| Q14 | 真机验证形态 | 隔离宿主 + 真实 DSH + 官方 `dsh plugin --offline link:` 挂 / 摘；固定内核场景归一化指纹在基线、全挂、逐个摘掉、停用、全摘各阶段 deep-equal；插件场景含团队 / 权限 / 评论 / 通知 / 集成示例 / M5 回调兼容；无外网无模型凭据；证据 `default-workspace/verification/M6/` | 已定 |
| Q15 | actor 与 token | 插件 RPC 的 actor 一律由 `resolveCaller` 从 principal 推导（owner `user:owner`、member `user:<id>`），DTO 不接受 `actor` / `author` / `owner`；成员 token 明文只在 `createMember` 返回一次、服务端只存 SHA-256、吊销销毁 Peer；请求 / 事件 / 日志 / 证据零泄漏 | 已定 |
| Q16 | 依赖与实现边界 | 不新增第三方运行依赖（zod 已存在）；服务端只依赖 `@matter/item`、Node 标准库与 DSH 既有结构化服务；不 import 宿主实现包；不要求 DSH 新 API；Typert 五产物与包门禁沿用既有规范 | 已定 |

## 15. 待拍板

以下为方向性选择，推荐默认已写进 §14 与工作包；若用户不改选，实现按推荐默认实施。

| # | 方向性问题 | 选项 | 推荐默认与理由 |
|---|---|---|---|
| P1 | 权限开放到什么程度（对应 product-plan §9 权限何时引入） | A 只做 `member` 最小通路（内核只读 + 插件注册动作 + 评论写）；B 同时开放 bot / external 主体直连 RPC（每个 controller 增 provider / policy / Peer）；C 只做权限骨架（不接既有 `matterItems`，只在自有命名空间演示 deny/allow） | **A**：满足「一个 non-owner 验证通路」且真正让成员读 Item、发评论；不触碰 M4 bot 进程内写入模型与 M5 一次性 token 回调模型；C 无法证明成员能访问真实内核数据；B 扩大攻击面且无产品需求 |
| P2 | 团队是否作为权限的前提 | A 团队插件独立（Team 实体 + members），权限插件自有成员目录，不互相依赖；B 团队拥有成员凭据与角色，权限插件读团队；C 团队只留接口不实现 | **A**：权限由 owner 直接发成员令牌即可工作，团队不阻塞权限；B 会把多用户角色模型提前引入且增加耦合；C 无法满足「团队成为插件」的挂摘演示 |
| P3 | 评论如何建模 | A 插件自有 `Comment` 实体 + 独立事件流；B 作为 Item capability（`plugin:comment` 字段或线程）；C 写内核 `item/comment` 事件 | **A**：内核零改动、不增加第 13 个 capability、不改事件词表；B 会把多变评论塞进单字段/新 capability 并污染形状查询；C 违反 M1/M2b 事件词表约束 |
| P4 | 通知渠道做到哪 | A 适配器接口 + 内置记录型适配器，不接真实渠道；B 另做 DSH Web 通知条 / 桌面通知；C 做真实邮件 / Webhook 投递 | **A**：隔离宿主无外网无凭据，仍能用记录验证「决策队列 → 适配器」；B 需新增 UI 与浏览器验证；C 需凭据且不可离线复现 |
| P5 | 集成做到哪 | A 通用接口 + 1 个可选示例插件（`example` 提供方 + 本地模拟外部系统）；B 真实 GitHub 适配器（走 `gh` CLI）；C 只留接口不写示例插件 | **A**：可挂可摘演示完整且离线可验；B 依赖本机 `gh` 登录与外网，CI 不稳定；C 无法在真机验证集成插件形态 |
| P6 | 视图是否独立成包 | A 留在 `@matter/ui-matter`，M6 不拆包；B 把 7 视图与文档详情拆成多个 client 插件包 | **A**：当前共享 domain 投影 / 工具栏 / 视图状态 / CSS，拆包会引入跨包契约与门禁改动，bundle 体积也主要由 BlockNote 与地图数据决定（§9）；待有独立发布或按需加载需求再拆 |
| P7 | M6 是否包含插件 UI | A 不做 UI，host / Remote + 挂摘真机对比验收；B 追加评论页签、团队面板、通知列表等 UI 与浏览器录屏 GIF | **A**：M6 验收「挂摘前后对比」是宿主行为；B 需要新槽位、组件对齐与浏览器证据，范围显著膨胀，可作为后续独立期；若用户要 B，需追加 WP 与前端门禁验证 |
| P8 | 跨期遗留项是否纳入 M6 | A 明确推后（证据防篡改审计、离线写队列、桌面壳差异、逐 Item 权限、bot 记忆 / 技能注入、SQLite 持久化）；B 至少纳入一项（如证据哈希审计或离线写队列） | **A**：这些项各自需要独立数据模型 / 存储 / 桌面验证，塞进最后一期会挤掉插件化主验收；已在 §10 与 Dev Note 记录为后续开放项 |

## 16. Dev Note

本节非权威。本规格写于 2027-01-01，依据当日只读核查的 DSH `0.4.0-rc.1` 包与类型、本机 `dsh plugin --profile <name> add/remove --offline link:<dir>` 与 `--dump-config` 探针、v4 M1–M5 规格与现有 7 个 workspace 包；未修改任何产品代码，未运行项目门禁以外的验证。实现时若 WP2 实测 `AuthenticationProvider` 在真实 `/api` 共享通道上对 `Authorization` 头的处理与类型推断不符，以 DSH 实际行为为准修正 §5.2 对应行（不回退到修改内核）；若 WP6 发现 `dsh plugin` 在真实隔离 profile 上与既有 controller symlink 冲突，以 WP1 的 `assemble.mjs` 插件参数或直接 patch 行作为兜底并记录。开放项：多实例 / SQLite 持久化、真实通知与集成提供方、逐 Item 权限与行级过滤、证据防篡改审计、离线写队列、桌面壳差异、bot 会话记忆 / 技能注入、external / bot 直连 RPC 的 Peer 与 policy。
