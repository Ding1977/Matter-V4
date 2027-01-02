# M7 · 七态状态模型与列表视图重做 · 技术规格

- 状态：已实现（M7，WP1–WP5；七态内核、列表视图 Linear 对齐、优先级能力、保存视图与隔离宿主验收）
- 日期：2027-01-01
- 基线：matter-v4 `main`（2027-01-01，M6 WP6 后）；v3 只读参照 `~/projects/matter-v3/packages/`；Linear 官方文档见 §13
- 依据：[产品规划](product-plan.md) §3、§6；[Item 内核规格](item-kernel-spec.md) §3.4、§5、§10、§12；[M3a 技术规格](m3a-presentation-spec.md) §4；[M4 技术规格](m4-bots-spec.md)；[M5 技术规格](m5-external-spec.md)；[前端规划](frontend-plan.md)；[阶段真机验证](../cookbook/stage-verification.md)
- 标注约定：「已定」= 本规格拍板的决定；全部决策见 §11。

## 1. 状态、依据与基线

| 项 | 值 |
|---|---|
| 状态 | 已实现（M7；WP1–WP5 已交付七态内核、列表视图 Linear 对齐、优先级能力、保存视图与隔离宿主验收） |
| 日期 | 2027-01-01 |
| 代码基线 | `main`（2027-01-01，M6 WP6 后）；`@matter/item` 为四态内核（`open / in_progress / done / canceled`）；`@matter/ui-matter` 有七视图原型，列表行为 44/32px、按状态分组、本地折叠、三列（状态点 / 编号 / 标题 + 状态文字 / 更新时间） |
| v3 参照 | `~/projects/matter-v3/packages/storage/vocab/src/index.ts`（`ISSUE_STATUSES` 七态）；`packages/pm/issue/src/index.ts`（状态写入与 close gate）；`packages/client/ui-matter/src/client/templates/list-template.{tsx,module.css}`（列表模板）；`views/WorkspaceView.tsx`、`ListToolbar.tsx`、`DisplayPanel.tsx`、`FilterBuilder.tsx`、`IssueCreateDialog.tsx`、`icons.tsx`、`locale.ts` |
| 拍板口径 | 状态模型回到 v3 七态；本轮只做列表视图，做到可交付、真实交互，不再铺其余视图与插件界面 |
| 视觉口径 | 90% 对齐 v3（几何、字号、颜色语义、分组与行结构）+ 10% 融合 DSH / opencode v2（DSH token、`ui-primitives` 控件、焦点环、菜单与弹窗材质） |

## 2. 结论摘要

M7 只做两件事：第一，把 `@matter/item` 的 `ItemStatus` 从四态改回 v3 七态 `backlog / todo / in_progress / in_review / done / canceled / duplicate`，新建默认状态为 `todo`，机器人运行时与外部执行体的自动推进映射为 `todo|backlog → in_progress → done`。第二，把列表视图做到可交付：新建条目（输入标题 → 创建 → 留在列表并选中）、行内改状态（调 `matterItems/update` 写库）、行内改标题、点击行打开文档详情、按状态分组并持久化折叠、搜索、筛选、排序、列显示（负责人 / 排期 / 进度 / 更新时间 / 创建时间）、密度切换、刷新、空 / 载 / 错三态。所有写操作走既有 `matterItems/*` RPC，不使用本地假状态。

WP5 第二轮 Linear 对齐补齐三件事：列表顶部改为保存的视图 tabs（内置全部条目 + 新建 / 重命名 / 删除 / 设为默认），七种形态切换移入显示面板顶部；内核追加第 13 个内置 capability `priority`（`level` 五档，行前导常显优先级图标，支持筛选 / 排序 / 分组）；筛选面板改为可搜索 ghost 字段选择器 → 值菜单 → 条件行的真实流程。

不在本轮：其余六个视图的视觉重做（只做状态枚举适配）、嵌入视图交互、多选与批量、拖拽排序、条目标题右键菜单、分页、服务端持久化、插件 UI。

## 3. 范围与边界

| 维度 | 本规格覆盖 | 不在本规格 | 权威出处 |
|---|---|---|---|
| 内核状态 | `ITEM_STATUSES` 七态、`ALLOWED_TRANSITIONS` 七态转换、默认状态 `todo`、校验与错误码沿用 | 插件扩展状态、自定义工作流、状态历史表 | [Item 内核规格](item-kernel-spec.md) §3.4 |
| 下游推进 | `BotRuntime`、`External` 派单 / 完成回执、升级 decision 的 Item 默认状态、progress 派生口径 | 新自动推进站（评审自动流转）、`duplicateOf` 关系字段 | [M4 技术规格](m4-bots-spec.md)、[M5 技术规格](m5-external-spec.md) |
| 列表视图 | 新建、行内改状态、行内改标题、打开详情、分组 / 折叠（持久化）、搜索、ghost 筛选流程、排序、属性列、密度、刷新、三态、保存视图 tabs（`matter.views.v1`）、显示面板七形态切换、优先级图标、390px、i18n、a11y | 多选与批量、拖拽排序、条目右键菜单、分页、URL 共享筛选 | [前端规划](frontend-plan.md) §4 |
| 其余六视图 | 编译与状态枚举适配（七态标签、颜色、看板列、过滤器选项、测试 fixture） | 视觉重做、交互重做、嵌入视图点击交互 | [M3a 技术规格](m3a-presentation-spec.md)、[M3b 技术规格](m3b-presentation-spec.md) |
| 数据与契约 | 只用既有 `matterItems/get|list|create|update|capabilities`；新增内置 capability `priority`（第 13 个）；客户端保存视图 localStorage `matter.views.v1` | 新 RPC、新错误码、服务端 SQLite 持久化 | [Item 内核规格](item-kernel-spec.md) §5、§6；【远程契约](remote-contract.md) |
| 验证 | 内核与客户端单测、门禁、隔离 Web 宿主真机验收与录屏 GIF | 旧期验证证据重写（历史证据冻结） | [阶段真机验证](../cookbook/stage-verification.md) |

**边界规则**：状态词表只有一个家 `@matter/item` 的 `ITEM_STATUSES` / `ALLOWED_TRANSITIONS`；客户端通过 `contract` 重导出引用，不自建第二份词表或转换表。列表视图是服务端 `list(query)` 结果的客户端投影；写操作以服务端返回的 `Item` 为准，不做乐观状态伪装。

## 4. 七态状态模型

### 4.1 词表与语义（已定）

| 值 | 中文 | English | 语义 | 分类（对照 Linear） | 终态 |
|---|---|---|---|---|---|
| `backlog` | 待排期 | Backlog | 记下来了但尚未排期 / 不承诺现在做 | Backlog | 否 |
| `todo` | 待办 | To do | 已接受、待开工；新建默认状态 | Unstarted | 否 |
| `in_progress` | 进行中 | In progress | bot、外部执行体或人已开工 | Started | 否 |
| `in_review` | 评审中 | In review | 已有产物，等待人或另一个 bot 验收 / 审核 | Started | 否 |
| `done` | 已完成 | Done | 产物与证据已交付 | Completed | 是 |
| `canceled` | 已取消 | Canceled | 决定不做 | Canceled | 是 |
| `duplicate` | 重复 | Duplicate | 与已有条目重复（仅状态语义，M7 无 `duplicateOf` 字段） | Duplicate | 是 |

- 中文标签逐字沿用 v3 `locale.ts`（`status_backlog` 等 7 条）；英文标签采用 v3 与 Linear 一致写法（`To do` / `In progress` / `In review` / `Done` / `Canceled` / `Duplicate` / `Backlog`）。
- 词表顺序固定为 `backlog → todo → in_progress → in_review → done → canceled → duplicate`；分组、看板列、过滤器选项、状态菜单目标都按此顺序过滤或排序。

### 4.2 v3 对照与改动

- v3 `ISSUE_STATUSES` 即上述七态，语义对齐 GitHub `state` / `state_reason`（`done`→closed/completed、`canceled`→closed/not_planned、`duplicate`→closed/duplicate）；v3 新建工单默认 `todo`。
- v3 的 `setIssueStatus` 不校验转换表，只对 `done` 有 close gate（需要 `deliverable` 文档链接或 `noDeliverableReason`）；v4 保留 M1 已发布的显式 `ALLOWED_TRANSITIONS` 并把七态纳入。**改动**：不移植 close gate（v4 没有交付物文档链接模型，且会阻断 bot / 外部完成推进）；`done` 只需合法转换。
- v3 的 `duplicate` 可由关系「标记为重复」自动进入；v4 没有关系模型，M7 只能经 `update` 手动进入，后续集成或 bot 也可写。
- v4 旧四态数据映射（仅用于迁移 fixture / 文档，本仓服务端仍是内存存储、无落盘迁移）：`open → todo`，其余 `in_progress / done / canceled` 原样。

### 4.3 转换规则表（已定）

| from \ to | backlog | todo | in_progress | in_review | done | canceled | duplicate |
|---|---|---|---|---|---|---|---|
| backlog | — | ✅ | ✅ | — | — | ✅ | ✅ |
| todo | ✅ | — | ✅ | — | — | ✅ | ✅ |
| in_progress | — | ✅ | — | ✅ | ✅ | ✅ | ✅ |
| in_review | — | ✅ | ✅ | — | ✅ | ✅ | ✅ |
| done | — | ✅ | ✅ | — | — | — | — |
| canceled | ✅ | ✅ | — | — | — | — | — |
| duplicate | — | ✅ | — | — | — | — | — |

- 规则概括：未开工的 `backlog ↔ todo` 可互换，两者都能直接开工或终结；`in_progress` 可进入 `in_review` / `done` / `canceled` / `duplicate`，也可退回 `todo`（暂停待重排）；`in_review` 可通过回 `in_progress`（退回修改）或 `todo`，也可结束为 `done` / `canceled` / `duplicate`；终态重开为 `done → todo | in_progress`、`canceled → backlog | todo`、`duplicate → todo`。
- 未列出的转换一律拒绝 `item/transition-invalid`（`details: { itemId, from, to }`）；同状态 `update` 不算转换、不报错（`status === item.status` 时跳过转换校验）。重开无单独动作，直接 `update`（沿用 Q17）。

### 4.4 与 bot / external / decision / progress 的关系

| 消费方 | 现状（四态） | M7 映射 |
|---|---|---|
| 新建 Item 默认值 | `open` | `todo`（`service.create` 与 `createSignature` 两处默认值） |
| `BotRuntime` 首次尝试启动 | `status === 'open'` → `in_progress` | `status === 'todo' || status === 'backlog'` → `in_progress`（actor `bot:<id>`）；重试不改状态 |
| `BotRuntime` 成功 | `status === 'in_progress'` → `done` | 不变（`in_progress → done`，actor `bot:<id>`）；失败不改状态；`in_review` 不自动推进 |
| `External` 派单 | `status === 'open'` → `in_progress` | `status === 'todo' || status === 'backlog'` → `in_progress`（actor 为调用人）；对 `done / canceled / duplicate / in_review` 只派单不改状态 |
| `External` 完成回执 | `status === 'in_progress'` → `done` | 不变（actor `external:<executorId>`）；`rejected / failed / overdue` 不改 Item 状态 |
| 升级 decision Item | `create` 不传 status（默认 `open`） | 不传 status，随默认变为 `todo`；决策队列仍按 `fields.decision.state === 'open'`，与 Item 状态无关 |
| `decision.state` / `acceptance` / `Run.status` / `ExternalTaskStatus` | 各自独立词表 | 不变；只有 `Item.status` 改七态 |
| `progress` 派生 | `done` 只数 `status === 'done'`，`total` 为全部子项 | 不变：仅 `done` 计入 `done`；`total` 含全部状态子项（含 `canceled` / `duplicate`）；`ratio = total === 0 ? 0 : done / total`。不移植 v3 的四桶（completed / canceled / duplicate / started） |

- `in_review` 的来源：M7 不由 bot / 外部自动写入，仅由人（列表行内改状态或详情）或后续评审型 bot 经 `update` 设置；语义是「产物已出、等待验收」，结束方式为 `done` 或退回 `in_progress`。
- `duplicate` 的来源：M7 仅手动 `update`；不做 `duplicateOf` 字段与自动跳转。
- 不强行重开：已 `done / canceled / duplicate` 的 Item 允许被派单或运行，但自动推进只按上表执行，不把终态改回 `in_progress`。

### 4.5 视图分组顺序与颜色

- 分组顺序 = `ITEM_STATUSES`：`backlog`、`todo`、`in_progress`、`in_review`、`done`、`canceled`、`duplicate`（沿用 v3 `ISSUE_STATUSES` 与 Linear 类别顺序）。
- 状态字形（14×14px，v3 `views/icons.tsx` 形态；颜色只用 DSH token）：

| 状态 | 字形 | 颜色 token |
|---|---|---|
| `backlog` | 齿轮圆盘 | `--dsw-alias-label-secondary` |
| `todo` | 空圆环 | `--dsw-alias-state-done-primary` |
| `in_progress` | 圆环 + 1/4 扇形 | `--dsw-alias-state-business-primary` |
| `in_review` | 圆环 + 0.4 扇形 | `--dsw-alias-state-warn-primary` |
| `done` | 实心圆 + 勾 | `--dsw-alias-state-success-primary` |
| `canceled` | 实心圆 + 叉 | `--dsw-alias-state-error-primary` |
| `duplicate` | 实心圆 + 两条斜杠 | `--dsw-alias-label-tertiary` |

- 状态点（8–10px，看板 / 卡片 / 日历 / 表格等复用）：`backlog / todo` 用中性三级色（`--dsw-alias-label-tertiary` 或 `--dsw-alias-label-caption`），`in_progress` business、`in_review` warn、`done` success、`canceled` error、`duplicate` caption；颜色之外必须有文字或字形差异（不单靠颜色）。
- 优先级字形（14px，`PriorityGlyph`；枚举顺序 `none → low → medium → high → urgent`，内置 capability `priority.level` 缺省 `none`）：沿用 v3 单色 `currentColor` 样式，不按档位上色；`none` 三条短横（`opacity 0.9`），`low / medium / high` 为三根圆角竖条（`viewBox 0 0 16 16`），以 `fill-opacity` 逐级点亮（`low: 1 / 0.4 / 0.4`、`medium: 1 / 1 / 0.4`、`high: 1 / 1 / 1`，从左到右），`urgent` 为圆角方框感叹号 path。

## 5. v3 与 Linear 调研结论

### 5.1 v3 列表视图实测（源码与 CSS 数值）

| 区域 | 实测值（v3） | 来源 |
|---|---|---|
| 页框 | 最大宽 960px；内缩 `clamp(24px, 4cqw, 48px)`；容器 ≤480px 内缩 20px；页头上内距 28px（macOS 加 `--dsh-frame-top-clearance`）；标题 20/28/500；副标题 13/20 次色；间距 16px | `workspace.module.css`、`central.module.css` |
| 分段页签 | 轨道 padding 4px、圆角 16px、底 `--dsw-alias-bg-module-platform`；页签高 34px、padding 0 12px、圆角 12px、14/20；激活底 `--dsw-alias-bg-layer-3` + 0.5px `--dsw-alias-border-l3`、字重 500 | `workspace.module.css` |
| 工具栏 | padding `10px var(--page-inset) 6px`；gap 8px；可折行；控件高 28px（coarse 36px）；图标按钮 28×28（coarse 36×36）；搜索框 168×28、边框 0.5px `-l3`、圆角 8px、底 `-l1`、字号 12px；popover 宽 344px（上限 `calc(100vw - 16px)`）；筛选 / 显示面板区块 padding 10px 12px、区块间 0.5px `-l1`、条件行网格 `82px 82px minmax(0,1fr) 28px` gap 4px、属性 chip 高 24px 圆角 999 | `toolbar.module.css`、`panels.module.css` |
| 行 | 行高 44px（紧凑 32px）；padding `6px 8px`（紧凑 `4px 8px`）；gap 8px；圆角 8px；行容器横向 padding `calc(var(--page-inset) - 8px)`；行间无分隔线；背景过渡 120ms；hover 仅在 `@media (hover: hover)` 下用 `--dsw-alias-interactive-bg-hover`；选中底 `--dsw-alias-interactive-bg-active`；焦点环 `--dsw-focus-ring-width`（2px）solid `--dsw-alias-state-business-primary`、offset -2px | `list-template.module.css` |
| 行前导 | 状态图标 14×14px（槽 14×14）；编号列宽 56px、12px 三级色、等宽数字、单行省略；前导 gap 8px；标题 14px/1.45 字重 500、单行省略 | `workspace.module.css`、`list-template.module.css` |
| 行尾 | gap 8px；元信息字号 12px/18px；标签胶囊高 20px、padding 0 7px、gap 5px、圆角 999、0.5px `-l2`、底 `-l1`、11.5px 次色；时间 / 日期 12px 三级色、等宽数字；负责人头像 20px 圆形 | `workspace.module.css`、`cells.module.css` |
| 分组头 | 高 34px（coarse 36px）；padding 4px 10px；gap 6px；圆角 8px；底 `--dsw-alias-bg-layer-1`；字 `--dsh-content-font-size-secondary`（13px）/1.4 次色；折叠箭头 12×12、收起旋转 -90°；分组图标槽 16×16；组名 500；计数胶囊 min-width 16px、高 16px、padding 0 2px、12px 三级色等宽数字；组间 margin-top 6px；分组「+」按钮 26×26（coarse 32×32）；子组头 28px、缩进 12px | `list-template.module.css` |
| 三态 | 骨架 5 行、44px 行轴、脉冲 1.4s（1 → .6），mark 14px 圆、编号 56×8、标题高 9px（宽度 42/56/34/48/38%）、meta 28×8；空 / 错居中 flex gap 8px、padding 24px 16px、13px 次色；空态图标槽 40×40 圆角 12px 底 `-l1`、标题 14/500、说明 13px 三级色；重试按钮高 28px 圆角 8px 底 `-l2` 12.5px（coarse 36px）；reduced-motion 停动画 | `workspace.module.css`、`list-template.module.css` |
| 窄容器 | 容器查询：≤440px 行内允许换行、标题保底 96px；≤380px 行尾整行折到第二行；coarse 分组头 36px | `list-template.module.css` |
| 新建对话框 | 模态宽 `min(860px, 100%)` 高 `min(560px, 100%)`；圆角 `--dsw-radius-panel`；底 `-l2`；阴影 `--dsw-elevation-prominent`；内容 padding 20px 24px 12px、gap 10px；标题输入无边框、20/28/500；属性胶囊高 30px；遮罩 `--dsw-alias-bg-mask-1` | `issue-create.module.css` |
| 现有交互 | 行点击打开详情；分组头折叠（组件本地 state，不持久化）；工具栏搜索展开 / 筛选 / 显示 popover；右键菜单（打开 / 复制链接 / 复制编号 / 删除）；状态改动只在详情页；列表无行内改标题 / 改状态；模板支持多选但工单页未接线 | `WorkspaceView.tsx`、`ListToolbar.tsx`、`list-template.tsx` |

### 5.2 Linear 调研（来源见 §13）

- 状态模型：团队级工作流由固定类别顺序构成，默认 `Backlog > Todo > In Progress > Done > Canceled`；「标记为重复」自动进入系统保留的 `Duplicate` 状态；另有 `Triage` 收件箱类别；团队可在类别内增删 / 重排状态，类别本身固定顺序；v3 七态即这套模型的早期投影。
- 列表 / Issue view 信息架构：Display options（分组、排序、显示空分组、显示属性、子项、紧凑 / 看板切换）；分组按 status / assignee / priority / project 等；排序含 Manual / Priority / Last created / Last updated / Due date / Link count；按 status 排序时列表按「最接近完成 → 最远离完成」排列；组头可折叠、组头显示计数（可切换 issue 数 / 估算和）；行内展示 ID、状态、标题与所选属性；行点击打开详情；支持多选与批量操作（按 P 改优先级、L 加标签）；`F` 打开筛选、`Shift V` 打开显示选项、`Cmd/Ctrl B` 切换列表 / 看板、`Space` Peek 预览、悬停分组按 `T` 折叠；筛选支持 AND / OR 与嵌套的高级过滤器，主筛选同步到 URL；Custom Views 可保存、分享、收藏；拖拽跨分组会自动套用目标分组属性；空组可开关。
- **值得借鉴（M7 采用）**：七态词表与类别顺序；状态字形 + 语义色；分组头「图标 + 名称 + 计数 + 折叠」；显示空分组开关；显示属性开关；AND / OR 筛选构建器；行前导（编号 / 状态 / 标题）+ 行尾属性；紧凑 / 常规密度；行内改状态与改标题（Linear 的核心是快速改属性）；创建后留在列表；菜单键盘导航与焦点回返。
- **不适用（不照搬）**：多团队工作流与自定义状态编辑（Matter 内核词表固定、单工作区）；Labels / Projects / Cycles / Estimates / SLA（v4 无这些内核字段；`priority` 已在 WP5 加入，`assignment` 只记录负责 Bot id）；手动排序与全局拖拽重排；子项嵌套视图与 Peek 预览；Triage / Inbox；命令面板与全局单字母快捷键（与 DSH 输入焦点冲突）；URL 同步筛选与共享视图；协作评论、@提醒；批量操作（M7 不做）；`Duplicate` 关系自动流转（v4 无关系模型）。
- **10% DSH / opencode v2 落点**：全部颜色 / 圆角 / 阴影走 `--dsw-*` token；工具栏按钮、popover、菜单、开关、胶囊、输入框优先用 `ui-primitives`（`Button`、`Switch`、`Pill`、`SelectMenu`、`MenuSurface` / `Popover`、`Tooltip`、`Input` 或同几何的自写输入）；状态菜单用 DSH 浮层材质与焦点环；状态字形用 v3 的 SVG 形态（90% 对齐），不改成 DSH `StateDot` 的圆点（`StateDot` 只有五种语义态，无法表达七态形状差异）。

### 5.3 现行列表视图差距清单（对照代码与 `check-01-list.png`）

| # | 现状（代码核对） | M7 处理 |
|---|---|---|
| 1 | 「新建条目」点击直接 `create({ title: '新建条目' })`，固定标题、无输入 | 新建对话框：输入标题 + 选状态，真实 `create` |
| 2 | 行只有状态点 + 编号 + 标题 + 状态文字 + 「更新于 01-01」 | 行前导状态字形 + 编号 56px + 标题；行尾负责人 / 排期 / 进度 / 更新时间 / 创建时间可选 |
| 3 | 列表行不可改状态、不可改标题，只能点行进详情 | 行内状态菜单（合法目标）+ 行内改标题（双击 / F2），都走 `update` |
| 4 | 分组可折叠（`ListView` 本地 `useState`），但刷新即丢、折叠键不带 `groupBy` 命名空间 | 折叠进 `MatterViewState.collapsedGroups` 持久化；键带 `groupBy` 前缀 |
| 5 | 四态分组 `open / in_progress / done / canceled` | 七态分组与顺序，空组开关 |
| 6 | 没有属性列 / 显示属性开关只有表格列集合 | `listProperties`：负责人 / 排期 / 进度 / 更新时间 / 创建时间 |
| 7 | 状态颜色只用 `StateDot`；`open` 与 `canceled` 同色、无形状区分 | v3 七态字形 + 七色映射 |
| 8 | 工具栏有紧凑图标按钮、无刷新按钮 | 去掉紧凑图标（密度进 Display 面板）；新增刷新按钮（保留现有行） |
| 9 | 新建入口重复（页头 + 工具栏） | 只保留工具栏主按钮（对齐 v3）；分组头「+」按组状态预选 |
| 10 | 其余六视图与嵌入视图仍为原型；嵌入视图行点击 `noop` | 明确不在本轮；仅适配七态枚举，避免编译 / 标签错误 |

## 6. 列表视图规格

### 6.1 页面结构与线框

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ Matter                                                           + 新建条目  │  ← 标题行 14/20/500；右上文本按钮
│ 管理工作区里的项目、工单与文档                                              │  ← intro 12/18 三级色
│ [ 全部条目 ]  My view  +                                  🔍  ⛃  ☷  ↻      │  ← 保存视图 26px pill tabs（激活实心）+ 新建视图 + 28px 图标按钮
├──────────────────────────────────────────────────────────────────────────────┤
│ ▾   ⚙ 待排期 1                                        [+]                    │  ← 分组条 30px 圆角 6 浅底整行
│    ▮ ⚙ ITM-12  接入远程契约的 SSE 重放      BOT-2  01-15–01-22       01-01   │  ← 行 36px（紧凑 30px）；优先级图标 → 状态 → 编号 → 标题
│ ▾   ○ 待办 4                                           [+]                    │
│    ▲ ○ ITM-11  补齐决策队列回答规则                                 01-01   │
│    ▮ ○ ITM-10  设计列表切换                                         01-01   │
│ ▾   ◐ 进行中 3                                         [+]                    │
│    ▮ ◐ ITM-9   门店保洁外包                                         01-01   │
│ ▾   ◔ 评审中 1                                         [+]                    │
│    ▮ ◔ ITM-8   招牌与菜单设计                                       01-01   │
│ ▾   ✓ 已完成 1                                         [+]                    │
│    — ✓ ITM-2   选址                                                 01-01   │
│ ▾   ✕ 已取消 0                                         [+]                    │  ← 仅显示空分组开启时出现
│ ▾   ▤ 重复 0                                           [+]                    │
└──────────────────────────────────────────────────────────────────────────────┘
```

```text
状态菜单（点行首状态字形，208px，DSH 浮层材质）         新建条目对话框（min(560px, 100%)）
┌──────────────────────────┐                          ┌────────────────────────────┐
│ ● 进行中            ✓    │ 当前状态（不触发）        │ 新建条目                 × │
│ ──────────────────────── │                          │                            │
│ ◔ 评审中                 │ 合法目标（按词表顺序）    │ 标题                       │
│ ✓ 已完成                 │                          │ ┌────────────────────────┐ │
│ ✕ 已取消                 │                          │ │ 输入标题…              │ │
│ ▤ 重复                   │                          │ └────────────────────────┘ │
│ ○ 待办                   │                          │ 状态 [ ○ 待办 ▾ ]          │
└──────────────────────────┘                          │                            │
                                                      │           [取消] [创建]    │
                                                      └────────────────────────────┘
状态互斥：加载（骨架 5 行 36px 轴）  空（暂无条目 + 新建条目）  筛选空（没有匹配的条目 + 清除筛选）  错误（加载失败 + 重试）
刷新失败（保留现有行，列表上方错误条 + 重试）
```

### 6.2 组件结构

```text
MatterMainPage                     ← 持有 ItemClient、保存视图状态（localStorage matter.views.v1）、items、capabilities、加载/刷新/错误、selectedId、创建弹窗
├─ header                         ← 标题行（Matter + intro 小字 + 右上「+ 新建条目」）+ 视图条（SavedViewTabs + ViewToolbar）
│  └─ SavedViewTabs               ← 保存视图 pill tabs + 新建 + 右键/更多菜单（重命名 / 设为默认 / 删除）+ 内联重命名
├─ ViewToolbar                    ← 搜索 / 筛选 / 显示 / 刷新图标按钮（28×28）
│  ├─ SearchField                 ← 折叠式搜索框 168×28
│  ├─ Popover + FilterPanel       ← 可搜索 ghost 字段选择器 → 值菜单 → ghost 条件行 + AND/OR 构建器
│  └─ Popover + DisplayPanel      ← 七形态图标按钮网格（列表/表格/看板/进度/日历/卡片/地图）+ 分组 / 排序 / 空分组 / 紧凑 / listProperties / 重置
├─ ListView                       ← 分组条 + 固定列行 + 三态 + 持久化折叠
│  ├─ PriorityGlyph               ← 五档 14px 单色优先级字形（形态见 §4.5）
│  ├─ StatusGlyph                 ← 七态 14px 字形（v3 SVG 形态 + token 颜色）
│  ├─ ListGroupHeader             ← 折叠箭头 + 优先级/状态图标槽 + 名称 + 计数 + 「+」
│  ├─ ListRow                     ← 优先级图标 + 状态按钮 + 行命中区 + 行尾固定列属性 + 行内标题编辑 + 行内错误
│  ├─ StatusMenu                  ← Popover / MenuSurface，当前 + 合法目标
│  └─ StateBox                    ← 骨架 / 空 / 错误 / 筛选空
└─ CreateItemDialog               ← 标题 + 状态；Enter 创建、Esc 关闭、pending 锁、错误提示
```

- 数据流：`MatterMainPage` 调 `client.list(toItemQuery(viewState))`（含 `include: ['progress']`）与 `client.capabilities()`；`filterViewItems`（搜索 / OR 筛选）与 `sortItems` 客户端投影；`toListViewModel` 输出分组与行模型。写操作统一封装为 `applyItem(item)` 用返回的 `Item` 替换列表项，并触发分组 / 计数重算。
- 层级依赖保持 `contract → domain → apply`（`client-domain-graph`）：状态词表 / 转换表从 `@matter/item` 经 `contract/index.ts` 重导出（值导出）；`domain` 放视图状态、列表投影与属性解析；`apply` 只放 React 组件、样式与 locale。

### 6.3 几何与 token 表（Linear 对齐）

| 元素 | 值（M7 采用） |
|---|---|
| 页框 / 标题行 | 最大宽 960px；内缩 `clamp(24px, 4cqw, 48px)`；容器 ≤480px 内缩 20px；标题行上内距 16px（macOS 加 `--dsh-frame-top-clearance`）、高 40px；标题 14/20/500 + intro 12/18 三级色；右上「+ 新建条目」28px 高、padding 0 8px、圆角 6、12px 次色文本按钮；视图条下内距 8px |
| 保存视图 tabs | 无轨道；pill gap 2px；页签高 26px、padding 0 10px、圆角 999、13/18；未激活透明次色；激活 `--dsw-alias-interactive-bg-active` + 0.5px `-l2`、字重 500；激活页签带 20px 更多按钮；默认视图带 5px 圆点；新建 `+` 26×26；内联重命名输入高 26px、宽 120px、圆角 999 |
| 工具栏 | 视图条右侧图标按钮组 gap 2px；搜索 / 筛选 / 显示 / 刷新 28×28（coarse 36×36）、圆角 6、ghost 次色；hover `--dsw-alias-interactive-bg-hover`；展开/激活 `--dsw-alias-interactive-bg-active`；筛选数量徽标 12px 圆角 999，显示设置更改时小圆点；搜索框 168×28（≤480px 120px）、0.5px `-l3`、圆角 8px、底 `-l1`、12px；不显示条目计数 |
| 筛选 / 显示 popover | 宽 344px（`max-width: calc(100vw - 16px)`）；区块 padding 10px 12px、间隔 0.5px `-l1`；显示面板顶部为 v3 `viewTypeGrid` 四列图标按钮网格（gap 2px、padding 2px、圆角 md、底 `--dsw-alias-bg-module-platform`；按钮高 28px、圆角 sm、14px 图标 + label、`aria-pressed` 激活底 `-l3` + 字重 500）；分组 / 排序行 min-height 26px，rowLabel 用 markdown-small 字号次色，行内 SelectMenu 为 28px outline 触发按钮宽 142px（max 62%），排序方向按钮 28×28 outline 紧邻 select；开关用 DSH Switch；「显示属性」chips 为 flex wrap gap 5px 的 DSH Pill（高 24px、padding 0 9px、0.5px `-l2`、圆角 999、未选次色、选中底 `-l3` 无边框字重 500）；footer padding 6px 12px，重置为 ghost Button `margin-left: -6px`；筛选面板顶部 ghost 搜索输入行高 30px 圆角 6、底 `-l1`、0.5px `-l2`、左侧 14px 搜索图标；字段/值下拉 `role=listbox`、属性行高 28px（图标槽固定 16px、右 chevron；状态用 StatusGlyph、优先级用 PriorityGlyph）；条件行网格 `minmax(0,1.1fr) 64px minmax(0,1fr) 24px` gap 2px、无边框；字段 / 操作符 / 值都是 ghost select（高 28px、透明底无边框、hover `--dsw-alias-interactive-bg-hover`、展开 `--dsw-alias-interactive-bg-active`，字段与状态值带 16px 图标槽及对应字形）；footer padding 6px 12px |
| 进度视图 | 移植 v3 TimelineView 结构：左侧固定头列宽 `min(calc(192px + 列宽 + gap), 62%)`（title + `#n` / 优先级 / 起止日期列，窄屏递减列数）、行高 40（coarse 44）、组头 30、刻度头 44（major/minor 两带按密度自选 day→year，标签放不下则省略）、任务条高 20 圆角 6（同日 pill 999）、里程碑菱形 8px、今天线 + 刻度区今天 pill 与离屏 today 边缘按钮；工具栏含范围标签、全部折叠 / 展开、未排期抽屉按钮（badge 计数）、v3 `TimelineZoomControl`（− / 密度 SelectMenu / +，预设 22 / 8 / 2.5 / 0.9 / 0.25 / 0.12 px/day）、适配与今天按钮；滚轮 / Shift+滚轮 / Ctrl+滚轮锚点缩放、拖拽与方向键平移、`+` / `-` / `t` 快捷键；子项缩进 6 + depth×14 并带折叠 disclosure；未排期以右上抽屉列出；v4 依赖箭头 SVG 覆盖层（环边红色虚线 + 行内告警徽标）、悬空引用 / 倒置日期告警条与空 / 载 / 错三态保留 |
| 列表容器 | 根与 header 同最大宽 `calc(960px + 2 * var(--page-inset))` 居中；根 font-size `--dsh-content-font-size`；行列表横向 padding `calc(var(--page-inset) - 8px)`、底 24px；组间 6px；body 声明 `container: matter-list / inline-size`（padding 按外层容器计算，行与 header 左右边缘对齐） |
| 行 | min-height 36px（紧凑 30px）；padding `0 8px`；圆角 6px；无分隔线；transition 背景 120ms；hover `--dsw-alias-interactive-bg-hover`（仅 hover:hover）；选中 `--dsw-alias-interactive-bg-active`；焦点环 2px business offset -2px |
| 行前导 | 行首空槽 16px（与分组头 chevron 槽同列）→ 优先级图标槽 20px（恒显 14×14 PriorityGlyph，不可关闭）→ 状态按钮 28×28 命中区（内含 14×14 字形，与分组头状态字形同列）→ 命中区 margin-left 8px；编号 56px 宽（与分组名同列）、12px 三级色、等宽数字、单行省略；标题紧随编号 gap 8px、14/1.45/500、单行省略 |
| 行尾属性 | 固定列右对齐、gap 8px、统一高 20px、12px 三级色、`font-variant-numeric: tabular-nums`；负责人列宽 56px（胶囊高 20px、padding 0 6px、0.5px `-l2`、底 `-l1`、圆角 999、11.5px 次色）、排期 96px、进度 32px、更新时间 36px、创建时间 36px；时间列只显示 `MM-DD`，语义放 `title` / `aria-label`；缺值仍保留空列宽 |
| 分组条 | 整行 `groupHeadRow` 含「+」：min-height 30px（coarse 36px）；padding 0 8px；圆角 6px；底 `--dsw-alias-interactive-bg-hover`；hover `--dsw-alias-interactive-bg-active`；左右各超出 header 内容 8px；13px/1.4 次色；与行共用列网格：chevron 槽 16×16（与行首 16px 空槽同列，旋转不改宽、收起 -90°）→ 优先级对齐空槽 20px → 分组图标槽 28×28（状态组用 StatusGlyph、按优先级分组用 PriorityGlyph，中心与行状态字形同列）→ 组名 margin-left 8px（起点与行编号同列）→ 计数 margin-left 6px、12px 三级色等宽、无括号；组名 500；分组「+」24×24（coarse 32×32）圆角 6，右缘与最右日期列右缘对齐 |
| 状态字形 / 颜色 | 14×14px SVG；七态颜色见 §4.5 |
| 状态菜单 | 宽 208px（上限 `calc(100vw - 16px)`）；padding 4px；项高 30px、padding 0 8px、gap 8px、圆角 6px；13px；当前项 500 + 勾；hover `--dsw-alias-interactive-bg-hover`；浮层阴影 `--dsw-elevation-panel` |
| 新建对话框 | 宽 `min(560px, 100%)`；内容 padding 20px 24px 12px、gap 10px；圆角 `--dsw-radius-lg`；底 `--dsw-alias-bg-layer-2`；阴影 `--dsw-elevation-prominent`；遮罩 `--dsw-alias-bg-mask-1`；标题输入无边框、20/28/500；属性行胶囊高 30px；footer padding 12px 24px 16px、右对齐 gap 8px |
| 行内标题输入 | 高 28px；padding 0 8px；0.5px `--dsw-alias-border-l3`；圆角 6px；底 `--dsw-alias-bg-layer-1`；14/1.45/500 |
| 骨架 | 5 行、36px（紧凑 30px）行轴、脉冲 1.4s（1 → .6）；mark 14px 圆、编号 56×8、标题高 9px（42/56/34/48/38%）、meta 28×8；reduced-motion 停动画 |
| 空 / 错 / 刷新错误 | 居中 flex gap 8px、padding 24px 16px（页级空态 48px 20px）；图标槽 40×40 圆角 12px 底 `-l1`；标题 14/500；说明 13px 三级色；按钮高 28px 圆角 8px 底 `-l2` 12.5px（coarse 36px）；刷新错误条 12px `--dsw-alias-state-error-primary` |

### 6.4 行属性数据来源

| 位置 | 属性 | 键 / 来源 | 默认 | 展示规则 |
|---|---|---|---|---|
| 前导 | 优先级图标 | `fields.priority.level`（`PriorityLevel`，缺省 `none`） | 恒显（不可在显示属性里关闭） | 14px PriorityGlyph；`title` / `aria-label` 为 `priority.slot_label`；分组头按优先级显示同款字形与本地化标签 |
| 前导 | 状态字形 | `item.status`（`ItemStatus`） | 恒显（不可在显示属性里关闭） | 14px 字形 + 颜色；按钮带当前状态 `aria-label` 与 tooltip |
| 前导 | 编号 | `item.id` | 恒显 | 56px、12px 三级色、等宽数字、单行省略；用户可见显示为 `#n`（如 `#12`），内部 id 仍 `ITM-<n>` |
| 主列 | 标题 | `item.title` | 恒显 | 14/1.45/500、单行省略；空标题兜底文案 |
| 行尾 | 负责人 | `fields.assignment.assignee`（Bot id 字符串） | 开 | 固定 56px 列；有值显示 20px 高胶囊原值（未指派保留空列宽，不渲染胶囊；M7 不额外拉取 Bot 名称） |
| 行尾 | 排期 | `fields.schedule.start` / `end`（ISO date） | 开 | 固定 96px 列右对齐；`MM-DD – MM-DD`（单边缺失只显一侧；都没有保留空列宽；UTC 月/日避免时区偏移） |
| 行尾 | 进度 | `derived.progress`（`{ done, total, ratio }`） | 开 | 固定 32px 列右对齐；显示 `done/total`（无 `children` / `progress`、或 `total === 0` 保留空列宽）；依赖 `list` 请求 `include: ['progress']` |
| 行尾 | 更新时间 | `item.updatedAt` | 开 | 固定 36px 列右对齐；只显 `MM-DD`，`title` / `aria-label` 用 `list.updated_at` 语义（`更新于 MM-DD`） |
| 行尾 | 创建时间 | `item.createdAt` | 关 | 固定 36px 列右对齐；只显 `MM-DD`，`title` / `aria-label` 用 `list.created_at` 语义（`创建于 MM-DD`） |

- `listProperties` 是列表专属的可见属性 id 数组，默认 `['assignee', 'schedule', 'progress', 'updatedAt']`；不改动既有 `properties`（表格 / 看板继续使用），避免影响其他视图；优先级图标不进 `listProperties`，始终显示在状态字形前。
- 属性按固定顺序渲染：`assignee → schedule → progress → updatedAt → createdAt`（不随勾选顺序变化）。

### 6.5 交互行为逐条（必须真实可用）

| # | 交互 | 行为与契约 |
|---|---|---|
| 1 | 新建条目 | 标题行右上「新建条目」或状态分组头「+」打开 `CreateItemDialog`（后者预选该分组状态）。标题文本框自动聚焦；标题去空白后 1–500 字符，空或超长就地报错不提交；状态下拉列七态（默认 `todo`，按词序带字形）。Enter 提交（IME 组合中不提交）、Esc 关闭（pending 时禁用）、遮罩点击关闭（非 pending）。每次打开生成一个 `requestId`，失败重试复用同一个；提交中按钮锁定显示「创建中…」。成功：`client.create({ title, status, actor, requestId })` 返回 `Item` → 关闭弹窗 → 重新 `list` 当前查询 → 选中并滚动到新行；若当前搜索 / 筛选把新条目隐藏，则清空搜索文本与筛选条件后再选中（或显示「已创建 #n，当前筛选下不可见」+「清除筛选」提示，二选一由实现固定为清空筛选路径并在测试锁定）。不自动打开详情（留在列表）。 |
| 2 | 行内改状态 | 行前导状态字形是 `<button>`（28×28 热区，`aria-haspopup="menu"`、`aria-expanded`）。点击打开 `StatusMenu`：顶部当前状态（勾选、不触发），下方按词表顺序列 `ALLOWED_TRANSITIONS[current]` 中的合法目标；无合法目标时菜单只显示当前状态。键盘：上下键移动、Home/End、Enter/Space 选择、Esc 关闭并把焦点还给状态按钮。选择目标 → 禁用菜单并调 `client.update(id, { status: target, expectedRev: item.rev, actor })`；成功用返回的 `Item` 替换行数据（行移动到目标分组、组计数与空组随之更新），焦点回到该行状态按钮。失败：`item/conflict` 时先 `client.get(id)` 同步最新 `rev` 再显示行内错误（`role="alert"`）并允许重新操作；`item/transition-invalid` 同样 `get` 同步并提示；`item/invalid` / `remote-access/denied` 等按 `error.code` 显示对应错误文案。不做乐观改状态。 |
| 3 | 行内改标题 | 双击标题或焦点在行上按 F2 进入编辑（详情进入方式不变）。编辑时标题位置替换为 28px 高输入框（自动聚焦并全选），行命中区切换为不可点击容器；Enter 或失焦保存、Esc 取消并恢复焦点到行；IME 组合中 Enter 不保存。保存前 trim；空串或 >500 字符就地报错、不调 RPC；内容未变直接退出。保存调 `client.update(id, { title, expectedRev: item.rev, actor })`；成功替换行数据并退出编辑；`item/conflict` 时 `get` 同步最新 `rev`、保留草稿并显示错误，用户再次 Enter 用新 `rev` 重试；`item/invalid` 保留草稿就地提示。 |
| 4 | 打开详情 | 点击行命中区（编号 / 标题 / 行尾空白）调用 `onOpenItem(id)`，默认写入 `?item=ITM-n` 并切到 `DocumentDetailPage`；从详情返回列表保留视图状态与数据（现有 `openedItemId` 机制）。选中行背景 `--dsw-alias-interactive-bg-active`；状态按钮、标题编辑输入、菜单点击不冒泡触发行打开。 |
| 5 | 分组 | 默认 `groupBy: 'status'`；Display 面板可选：不分组 / 状态 / 优先级 / 任一非 `string[]` / `object` 的 capability 字段。状态分组固定按词表顺序；枚举 capability 字段按 descriptor 枚举顺序（含 `priority.level` 的 `none → low → medium → high → urgent`）；`priority.level` 组头显示 PriorityGlyph 与本地化等级名，缺失优先级归入 `none`。`showEmptyGroups` 默认 `false`；为 `true` 时补齐全部枚举组（可折叠，计数 0）。每组头点击折叠 / 展开；`aria-expanded`；状态分组头右侧「+」打开新建弹窗并预选该状态；不分组时不渲染分组头。 |
| 6 | 折叠持久化 | 折叠状态存当前保存视图的 `collapsedGroups`（键 `${groupBy}:${key}`），随保存视图 store `matter.views.v1` 写 localStorage；刷新页面后保持；切换 `groupBy` 互不影响；重置显示设置清空折叠。折叠组不渲染行，计数保留。 |
| 7 | 搜索 | 工具栏搜索按钮展开 168px 行内输入框（自动聚焦）；输入实时按标题或编号（`#12` / `12` / `ITM-12` 均可识别）不区分大小写过滤（客户端）；有内容时显示清除按钮；Esc 收起并清空搜索，焦点回到搜索按钮；再次打开保留已有文本。搜索与筛选叠加（AND）。 |
| 8 | 筛选 | `FilterPanel`：顶部为可输入 ghost 选择器（带 14px 搜索图标，`aria-label` / 占位「添加筛选…」），聚焦即展开字段 `role=listbox` 下拉，输入按字段标签过滤，上下键 / Home / End / Enter 选择，Esc 关闭并回焦；点击文本字段直接生成空值文本框条件，点击枚举 / 状态 / 优先级字段再展开值菜单（状态带 StatusGlyph、优先级带 PriorityGlyph），选完值才生成条件行，绝不自动添加默认条件。条件行保留 ghost select（透明无边框无底、hover 轻底、展开激活底、chevron）可改 AND / OR、字段、操作符、值、删除 / 清除；status 选项按七态词序，优先级按五档枚举顺序；AND 条件（`priority.level` 除外）随 `ItemQuery.where` 下推，优先级、OR 与搜索客户端执行；工具按钮显示条件数徽标；无匹配时展示筛选空态与「清除筛选」。 |
| 9 | 排序 | Display 面板排序字段（创建时间 / 更新时间 / 标题 / 状态 / 优先级 / 能力字段）+ 方向按钮；以 `ItemQuery.orderBy` 下推并在客户端 `sortItems` 兜底；优先级按 `none < low < medium < high < urgent` 语义比较（客户端最终排序），其余字段按值比较；分组内按排序，状态组顺序不随排序改变。默认 `createdAt desc`。 |
| 10 | 显示属性 | Display 面板「显示属性」chips（`listProperties`）：负责人 / 排期 / 进度 / 更新时间 / 创建时间；`aria-pressed` 切换；行尾即时增减；刷新后保持（保存视图中）。优先级图标恒显，不提供开关。 |
| 11 | 密度 | Display 面板 List options 下的「紧凑模式」开关；行 36 ↔ 30px（padding 均 0/8）；分组条与字号不变；刷新后保持。工具栏不放紧凑图标按钮。 |
| 12 | 刷新 | 工具栏刷新图标按钮（28×28，`aria-label` / tooltip「刷新」）。点击重新拉取 `capabilities()` 与 `list(query)`：保留现有行与筛选 / 排序 / 折叠，列表根 `aria-busy="true"`，按钮禁用并转圈；成功替换数据；失败若有旧数据则在列表上方显示错误条 +「重试」（不清空列表），无旧数据走错误态。首次进入仍显示骨架。 |
| 13 | 三态与错误 | 初始加载：骨架 5 行（按当前密度）；无任何条目：空态「暂无条目」+ 说明 +「新建条目」动作；有数据但被搜索 / 筛选清空：筛选空态「没有匹配的条目」+「清除筛选」；首次加载失败：错误态「加载失败」+「重试」；行内操作错误显示在行下方 `role="alert"` 小字（按 `error.code` 取文案）。 |
| 14 | 不做项 | 多选 / 批量、拖拽排序、条目右键菜单、分页（列表最多渲染服务端默认 100 条）、URL 共享筛选、SSE 实时推送 —— 明确留待后续，不在 M7 做半成品控件。 |
| 15 | 保存视图 | 顶部标签是保存的视图（内置「全部条目」不可删除 + 用户视图）；`+` 克隆当前视图并激活、进入内联重命名；双击页签或右键 / 激活页签的更多菜单可重命名、设为默认、删除（内置禁用删除）；设为默认后刷新优先打开该视图；每个视图保存 `view / groupBy / sort / filter / query / properties / listProperties / compact / showEmptyGroups / collapsedGroups` 全量配置，切换页签即切换整份配置；localStorage 键 `matter.views.v1`（`{ views, activeId, defaultViewId? }`），坏值与旧 `matter.view.v2` 回退默认，写失败静默。 |
| 16 | 形态切换 | 七种形态（列表 / 表格 / 看板 / 进度 / 日历 / 卡片 / 地图）的选择器是 Display 面板顶部 v3 风格图标按钮网格（`aria-pressed`，一行四列自然换行）；点击写入当前保存视图的 `view` 并保留其余配置；顶部不再出现形态 tabs。 |
| 17 | 优先级 | 第 13 个内置 capability `priority`（`level: enum(none / low / medium / high / urgent)`，缺省 `none`，无 `required`、`version: 1`）；列表行前导按 `优先级图标 → 状态字形 → 编号 → 标题` 排列；筛选 / 排序 / 分组 / 显示面板均可选优先级；seed 与 mock 覆盖五档。 |

### 6.6 数据流与写入时序

```text
读：MatterMainPage mount / 视图状态变化
    ├─ client.capabilities() → CapabilityDescriptor[]
    └─ client.list({ where: AND 条件, orderBy: [sort], include: ['progress'] })
         → items: ItemView[] → filterViewItems(搜索 / OR) → sortItems → toListViewModel 分组
写：行内改状态 / 改标题 / 新建
    └─ client.update(id, { status|title, expectedRev: item.rev, actor }) / client.create(...)
         ├─ 成功：用返回 Item 更新本地 items 或重新 list；失败：按 RemoteClientError.code 路由
         └─ item/conflict → client.get(id) 同步最新 rev → 保留草稿 / 允许重试
```

- 查询键包含 `where` / `orderBy` / `include`（`toItemQuery` 的稳定序列化）；形态切换、保存视图切换或分组 / 折叠 / 属性 / 密度变化不重新取数；保存视图整体写入 `matter.views.v1`。
- 每次列表调用请求 `include: ['progress']`（progress 未挂载时服务端省略该键，开销可控）；mock 客户端同样实现 include 派生。

### 6.7 响应式（390px）

- 主容器 `matter-main` ≤480px 时页面内缩 20px；列表根与页头同宽居中，列表 body 声明 `container: matter-list / inline-size`。
- ≤440px：行命中区允许换行、标题最小保底 96px、行尾 `flex: 0 1 auto`；≤380px：行尾整体折到第二行（`flex: 1 0 100%`），不隐藏任何属性。
- 触控（`pointer: coarse`）：工具栏图标按钮 36×36、分组条 36px、分组「+」32×32、输入框 36px；状态按钮 28px 热区在 36px 行内仍可点。
- 弹窗 / 菜单：宽 `min(560px, calc(100vw - 32px))` 与 `min(208px, calc(100vw - 16px))`；最大高度受视口约束可滚动。
- reduced-motion：禁用背景过渡、箭头旋转过渡与骨架脉冲。

### 6.8 可访问性与 i18n

- 语义：行命中区原生 `<button>`（或带 `role="link"` 的可聚焦元素），可访问名称含编号与标题；状态按钮 `aria-label`「更改状态：{当前状态}」；分组头按钮 `aria-expanded`；菜单 `role="menu"`、项 `role="menuitemradio"` + `aria-checked`；新建对话框 `role="dialog"` `aria-modal="true"` + 焦点陷阱 + 关闭后焦点回到触发按钮；行内错误 `role="alert"`；加载 `role="status"` `aria-live="polite"`。
- 键盘：Tab 顺序为状态按钮 → 行命中区（或编辑输入）→ 下一行；原生 Enter / Space 激活；F2 重命名；Esc 关闭菜单 / 弹窗 / 取消编辑；菜单方向键 + Home / End；搜索 `Esc` 收起。不做全局单字母快捷键（避免与 DSH 输入冲突）。
- i18n：client TSX 不硬编码可见文本、`title`、`placeholder`、`aria-label`（`client-ui-i18n` 门禁）；en 为基准、zh 成对；新增 / 变更键：

| key | en | zh |
|---|---|---|
| `status.backlog` | Backlog | 待排期 |
| `status.todo` | To do | 待办 |
| `status.in_progress` | In progress | 进行中 |
| `status.in_review` | In review | 评审中 |
| `status.done` | Done | 已完成 |
| `status.canceled` | Canceled | 已取消 |
| `status.duplicate` | Duplicate | 重复 |
| `status.open` | （删除） | （删除） |
| `toolbar.refresh` | Refresh | 刷新 |
| `list.create_dialog_title` | New item | 新建条目 |
| `list.create_title_label` | Title | 标题 |
| `list.create_title_placeholder` | Enter a title… | 输入标题… |
| `list.create_status_label` | Status | 状态 |
| `list.create_submit` | Create | 创建 |
| `list.create_cancel` | Cancel | 取消 |
| `list.create_pending` | Creating… | 创建中… |
| `list.create_title_required` | Title cannot be empty | 标题不能为空 |
| `list.create_title_too_long` | Title must be at most 500 characters | 标题不能超过 500 个字符 |
| `list.rename_label` | Rename item | 重命名条目 |
| `list.status_menu_label` | Change status | 更改状态 |
| `list.status_button_label` | Change status: {status} | 更改状态：{status} |
| `list.group_add` | New item in {status} | 在「{status}」下新建条目 |
| `list.group_toggle` | Toggle group {label} | 折叠 / 展开分组 {label} |
| `list.refresh_error` | Could not refresh items | 刷新失败 |
| `list.created_hidden` | Created {id}; hidden by current filters | 已创建 {id}，当前筛选下不可见 |
| `list.conflict_error` | Item changed elsewhere; loaded the latest version, try again | 条目已在别处更新，已载入最新版本，请重试 |
| `list.save_error` | Could not save | 保存失败 |
| `list.error_denied` | You do not have permission to change items | 没有权限修改条目 |
| `list.error_not_found` | Item no longer exists | 条目已不存在 |
| `display.show_empty_groups` | Show empty groups | 显示空分组 |
| `display.list_options` | List options | 列表选项 |
| `display.compact` | Compact mode | 紧凑模式 |
| `display.properties` | Display properties | 显示属性 |
| `display.board_unavailable` | Board display options are not available yet | 看板显示选项暂未开放 |
| `filter.add` | Add filter… | 添加筛选… |
| `field.assignee` | Assignee | 负责人 |
| `field.schedule` | Schedule | 排期 |
| `field.progress` | Progress | 进度 |
| `panel.description` | Projects, work items, and documents in this workspace | 管理工作区里的项目、工单与文档 |
| `views.label` | Views | 视图 |
| `views.all` | All items | 全部条目 |
| `views.new` | New view | 新建视图 |
| `views.name_pattern` | View {n} | 视图 {n} |
| `views.rename_label` | View name | 视图名称 |
| `views.rename` | Rename | 重命名 |
| `views.set_default` | Set as default | 设为默认 |
| `views.default_badge` | Default view | 默认视图 |
| `views.delete` | Delete view | 删除视图 |
| `field.priority` | Priority | 优先级 |
| `priority.none` / `low` / `medium` / `high` / `urgent` | None / Low / Medium / High / Urgent | 无 / 低 / 中 / 高 / 紧急 |
| `list.updated_at` | Updated {date} | 更新于 {date} |
| `list.created_at` | Created {date} | 创建于 {date} |

## 7. 数据与契约

**不需要新 RPC 或错误码**；新增第 13 个内置 capability `priority`（`priority.level`，五档枚举、缺省 `none`），其余只用既有契约：

| 用途 | 方法 | 请求 | 响应 / 说明 |
|---|---|---|---|
| 列表读取 | `matterItems/list` | `ItemQuery`：`where`（AND 条件）、`orderBy`（`[sort]`）、`include: ['progress']`；默认 limit 100，不传 cursor | `{ items: ItemView[], next? }`；`ItemView.derived.progress` 仅挂在 `children` + `progress` 的 Item 上出现 |
| 描述符 | `matterItems/capabilities` | 无 | `CapabilityDescriptor[]`（13 个内置，含 `priority.level`），驱动筛选 / 分组 / 属性 |
| 新建 | `matterItems/create` | `{ title, status, actor, requestId }`（远程层剥离 `actor`） | `Item`；`status` 默认 `todo`；同 `requestId` 幂等 |
| 改状态 / 改标题 | `matterItems/update` | `{ title?, status?, expectedRev, actor }`（远程层剥离 `actor`） | 返回递增 `rev` 的 `Item`；非法转换 `item/transition-invalid`；版本不匹配 `item/conflict` |
| 冲突重取 | `matterItems/get` | `id` | 最新 `Item`；用于冲突后同步 `rev` |

- `ItemStatus` 类型变化（4 → 7 值）自动贯穿 DTO 与 UI：`CreateInput.status?`、`UpdatePatch.status?`、`ItemQuery.status?`、事件 payload `item.status`、`ItemView` 均复用同一联合类型；`ITEM_STATUSES` 与 `ALLOWED_TRANSITIONS` 从 `@matter/item` 导出，客户端 `contract/index.ts` 重导出（值 + 类型），不复制第二份。
- 错误路由表（按 `RemoteClientError.code`，不解析 `message`）：

| code | 触发 | UI 处理 |
|---|---|---|
| `item/invalid` | 标题空 / 超长、未知状态 | 表单 / 行内就地提示，保留输入 |
| `item/transition-invalid` | 菜单与服务器状态不一致 | `get` 同步最新 Item，行内提示重试 |
| `item/conflict` | `expectedRev` 过期 | `get` 同步最新 Item，保留草稿 / 关闭菜单，行内提示 |
| `item/not-found` | Item 被并发移除（当前无 delete，防线） | 行内提示并重新 `list` |
| `remote-access/denied` | 只读成员令牌写操作 | 行内 / 表单显示无权限提示 |

- 客户端视图状态：`MatterViewState` 保留 `view / groupBy / sort / filter / query / properties / listProperties / showEmptyGroups / collapsedGroups / compact`；保存视图 `MatterSavedView = MatterViewState & { id, name, builtin? }`，store `MatterViewsState = { views, activeId, defaultViewId? }` 存 `matter.views.v1`；读取旧 `matter.view.v2` 或坏值回退默认（不迁移），写失败静默。默认视图字段：`view: 'list'`、`groupBy: 'status'`、`sort: { path: 'createdAt', dir: 'desc' }`、`listProperties: ['assignee', 'schedule', 'progress', 'updatedAt']`、`showEmptyGroups: false`、`collapsedGroups: []`、`compact: false`。
- 持久化边界：Item / capability 等业务数据仍是内存 store，重启宿主清空（另一个线，不在 M7）；localStorage 只保存视图状态（分组、排序、筛选、搜索、属性、密度、空分组、折叠）。

## 8. 影响面清单（迁移面）

| 区域 | 文件 / 包 | 需要改动 | WP |
|---|---|---|---|
| 内核类型 | `packages/item/item/src/types.ts` | `ITEM_STATUSES` 七态、`ItemStatus`、`ALLOWED_TRANSITIONS` 七行、默认状态注释 | WP1 |
| 内核服务 | `packages/item/item/src/service.ts` | `create` 默认状态 `todo`（两处：`create` 与 `createSignature`）；列表状态校验沿用 `ITEM_STATUSES` | WP1 |
| 内核派生 | `packages/item/item/src/capabilities.ts` | 仅更新 `progress` / `decision` 的 JSDoc 口径（逻辑不变） | WP1 |
| 内核脚本 / 测试 | `packages/item/item/scripts/demo.ts`；`tests/{service,capabilities,serialization,errors,events,store,validate,decision}.spec.ts` | fixture `open → todo`；转换表用例覆盖七态全矩阵；默认状态断言；新增 7×7 转换测试 | WP1 |
| 契约与控制器 | `packages/api/item-controller`（src 注释 / DTO 类型随 `@matter/item` 自动更新；`tests/{contracts,dto,errors,host,remote,decision}.spec.ts`） | fixture 状态改为 `todo` 等七态；转换错误用例同步 | WP1 |
| Bot | `packages/bot/bot/src/runtime.ts`（启动条件 `todo||backlog`）；`tests/{runtime,escalation}.spec.ts`；`packages/api/bot-controller/tests/*` | 自动推进条件与 fixture；升级 decision 状态断言 `todo` | WP1 |
| 外部执行体 | `packages/external/external/src/task-service.ts`（派单条件 `todo||backlog`）、`receipt.ts`（完成条件不变）；`tests/{task-service,receipt,index,memory}.spec.ts`；`packages/api/external-controller/tests/*` | Item 状态推进条件与 fixture；注意不要改 `ExternalTaskStatus` 自己的 `in_progress` 等词 | WP1 |
| 插件 | `packages/plugins/{notifications,integration,comments,access,team}` | 预期零源码改动（notifications 只看 `decision.state`）；仅跑测试确认 fixture 无误 | WP1 |
| 客户端契约 / 领域 | `packages/client/ui-matter/src/client/contract/index.ts`（重导出状态常量、`MatterViewState` 新字段）；`domain/view-state.ts`（七态顺序、默认值、storage v2、`listProperties` / `showEmptyGroups` / `collapsedGroups`、`toItemQuery` include progress、`readListProperty`、`resetDisplay`）；`domain/views.ts`（`BOARD_STATUSES` 七态、行模型字段）；`domain/mock-client.ts`（七态 `STATUSES`、`ALLOWED_TRANSITIONS`、默认 `todo`、include progress、fixture） | 全部同步 | WP2 |
| 列表视图 | `apply/views/ListView.tsx`、`list-view.module.css`、`MatterMainPage.tsx`、`ViewToolbar.tsx`、`FilterPanel.tsx`、`DisplayPanel.tsx`、`StateBox.tsx`、`view-helpers.tsx`、`locale.ts`；新增 `StatusGlyph.tsx`、`CreateItemDialog.tsx`（及 CSS） | 按 §6 重做；新增 / 调整 locale key | WP2 |
| 其余六视图（仅适配） | `BoardView.tsx`、`TableView.tsx`、`ProgressView.tsx`、`CalendarView.tsx`、`CardView.tsx`、`MapView.tsx` 及各自 CSS / 测试 | 七态标签、颜色映射、看板列（4 → 7，可横向滚动）、筛选项；不改布局与交互 | WP2 |
| 客户端测试 | `packages/client/ui-matter/tests/{views.spec.ts,views.spec.tsx,view-state.spec.ts,panels.spec.tsx,controls.spec.tsx,matter-main-page.spec.tsx,card-view.spec.tsx,progress-view.spec.tsx,calendar-views.spec.ts,card-views.spec.ts,map-views.spec.ts,progress-views.spec.ts,mock-client.spec.ts,document-*,decision-*,execution-panel,bots-panel,fixtures.tsx}` | 状态 fixture 换 `todo`；看板断言 7 列；新增列表交互单测 | WP2 |
| Seed / 验证脚本 | `.playwright-mcp/web-host/seed-web-host.mjs`、`README.md`、`check-web-host.mjs`（gitignored）；新增 `default-workspace/verification/M7/` 证据与验收脚本 | seed 覆盖七态、优先级五档与负责人 / 排期 / 进度样例；真机验收与 GIF；旧期 M1–M6 证据冻结不改（重跑旧脚本需先同步状态 fixture） | WP3 |
| 内核优先级能力 | `packages/item/item/src/capabilities.ts`（追加 `priority`）、`tests/priority.spec.ts` 与 12→13 断言、`packages/api/item-controller/tests/{host,remote}.spec.ts` | `priority.level` 五档枚举、缺省 `none`；13 个内置 capability 同步 | WP5 |
| 客户端保存视图与形态 | `contract/index.ts`（`PriorityLevel` / `MatterSavedView` / `MatterViewsState`）、`domain/view-state.ts`（`matter.views.v1`、保存视图 CRUD、优先级排序 / 读兜底 / 分组顺序）、`domain/views.ts`（优先级颜色与行模型）、`domain/mock-client.ts`（第 13 descriptor 与五档种子） | 保存视图 store 与优先级投影 | WP5 |
| 客户端交互 | `MatterMainPage.tsx`、`SavedViewTabs.tsx`、`ListView.tsx`、`DisplayPanel.tsx`、`FilterPanel.tsx`、`PriorityGlyph.tsx`、样式与 `locale.ts`、测试 | 保存视图 tabs、显示面板七形态、ghost 筛选流程、优先级图标 | WP5 |
| 内核文档 | `docs/design/item-kernel-spec.md`（§3.4、§10、§12 Q2 / Q17）、`docs/design/product-plan.md`（§3 状态分层）、`docs/subsystems/item.md`（`ItemStatus`、状态机、已知限制）、`docs/design/m1-kernel-plan.md`（Q2 / Q17）、`docs/design/m2b-decision-spec.md`（§2 状态分层引用） | 七态词表、转换表、默认 `todo`、派生口径、重开规则重写；同步字数预算 | WP1 |
| Bot / 外部文档 | `docs/design/m4-bots-spec.md`（§状态推进、§测试）、`docs/design/m5-external-spec.md`（§Item 状态推进、Q10、§测试）、`docs/subsystems/bots.md`、`docs/subsystems/external.md`、`docs/cookbook/stage-verification.md`（M4 / M5 状态串） | `open → in_progress → done` 改为 `todo|backlog → in_progress → done`；升级 decision 默认 `todo` | WP1 |
| 呈现文档 | `docs/design/m3a-presentation-spec.md`（看板固定四状态列、状态行）、`docs/design/m3b-presentation-spec.md`（进度条 / 地图状态色）、`docs/design/m7-list-view-spec.md`（状态行）、`docs/architecture.md`（现状与文档地图）、`scripts/doc-budgets.manifest.json` | 七态颜色 / 列说明；规格状态改「已实现」；补预算条目 | WP1–WP3 |

- 所有影响文档改前先读 [docs/AGENTS.md](../AGENTS.md)，保持一段一行与字数预算；本 PR 只新增本规格并登记预算与地图链接，其他文档改写随实现 WP 落地。

## 9. 测试计划

### 9.1 内核与下游单测

| 类 | 用例 |
|---|---|
| 词表与默认 | `ITEM_STATUSES` 等于七态固定顺序；`create` 默认 `status === 'todo'`；`create` 允许显式七态任一值；未知状态 `item/invalid` |
| 转换矩阵 | 穷举 7×7：表内允许的每一对转换成功；表外每一对拒绝 `item/transition-invalid`（`details.from / to`）；同状态 no-op；`done → todo / in_progress`、`canceled → backlog / todo`、`duplicate → todo` 重开 |
| 派生 | `progress` 只统计 `done`；`canceled` / `duplicate` / `in_review` 不计完成但计入 `total`；`total = 0` 时 ratio 0 |
| Bot | 启动时 `todo` 与 `backlog` 都推进到 `in_progress`；`in_progress` 成功推进 `done`；`in_review` / `done` / `canceled` / `duplicate` 启动与成功都不改写；升级 decision Item 状态默认 `todo` |
| 外部 | 派单时 `todo` 与 `backlog` 推进 `in_progress`；`completed` 回执 `in_progress → done`；`rejected / failed / overdue` 不改 Item 状态；升级 decision 默认 `todo`；Item 状态为 `in_review` 时回执不改写 |
| 契约 | DTO / 事件序列化保持 JSON-safe；错误码表不变 |

### 9.2 客户端单测（domain + jsdom）

| 类 | 用例 |
|---|---|
| 视图状态 | `STATUS_GROUP_ORDER` 七态顺序；保存视图 store 解析 / 回退 / CRUD / 默认视图优先；`collapsedGroups` / `listProperties` / `showEmptyGroups` 往返；`toItemQuery` 含 `include: ['progress']` 且优先级条件客户端执行；`resetDisplay` 清折叠 / listProperties / 空分组；`filterViewItems` / `sortItems` 的 **或** 逻辑与优先级语义排序；`priority.level` 读取兜底 `none` |
| 列表投影 | `toListViewModel` 七态分组、空组开关、行字段（assignee / schedule / progress）格式化；按 `listProperties` 增减行尾属性；状态字形与颜色映射（快照或类名断言） |
| 交互（jsdom） | 新建弹窗：打开自动聚焦、空标题拦截、Enter / Esc / IME 守卫、pending 锁、请求带 `requestId` / `status`、成功后关闭并选中新行；行内改状态：菜单只列合法目标、选中调 `update({ status, expectedRev })`、成功后行移动分组、冲突调 `get` 并提示；行内改标题：双击 / F2 进入、Enter / 失焦保存、Esc 取消、空 / 超长拦截、冲突重试；行点击打开详情；折叠切换写入状态并刷新保持；刷新按钮保留行并设 `aria-busy`；搜索 / 筛选（七态选项）/ 排序 / 显示属性 / 紧凑模式 / 空态 / 筛选空态 / 错误态 / 刷新错误条；右键与多选确认不存在 |
| 可访问性 / i18n | 状态按钮 `aria-label`、菜单 `role="menu"` / `menuitemradio` / `aria-checked`、分组 `aria-expanded`、错误 `role="alert"`、弹窗焦点陷阱与回返；`client-ui-i18n` 与 `locale-dictionaries` 通过 |

### 9.3 门禁

`pnpm run typecheck`、`pnpm run check:docs`、`pnpm run doc-sync`、`pnpm run hygiene`、`pnpm run packages`（含 `client-domain-graph`、`client-ui-i18n`、`css-selectors`、`locale-dictionaries`）、`pnpm run gate:tests`（含 `package-coverage`，新增源码四维 100%）。

### 9.4 真机验收清单（用户亲自点的步骤）

前置：`pnpm run generate:typert`；构建三个 controller 与五个插件；`pnpm run build:client`；更新 seed 并运行 `node .playwright-mcp/web-host/start-web-host.mjs`（重启隔离宿主，清空内存数据并重新 seed 覆盖七态、负责人、排期、子项进度样例）；用 `host-url.txt` 的地址打开浏览器（无痕窗口）。

| # | 操作步骤 | 预期 |
|---|---|---|
| 1 | 打开 Matter 主面板，默认停在列表 | 按状态分成七组，组头顺序为 待排期 / 待办 / 进行中 / 评审中 / 已完成 / 已取消 / 重复，每组右侧显示计数；示例数据让七个状态都非空（或开启显示空分组后七组齐全） |
| 2 | 看任意一行 | 行首是状态字形 + 编号 + 标题；行尾能看到负责人、排期、进度（父项 `done/total`）、更新时间；行高 44px |
| 3 | 打开「显示」→ 关闭「负责人」与「进度」→ 刷新页面（F5） | 行尾对应属性消失，刷新后仍保持关闭；再打开恢复显示 |
| 4 | 点某行行首状态字形 → 菜单选择「评审中」 | 菜单只出现当前状态的合法目标；选择后该行移动到「评审中」分组，原组与新组计数变化；按 F5 刷新后状态仍是「评审中」（真实写库，不是本地 state） |
| 5 | 双击某行标题 → 改成「测试改标题」→ Enter；再按 F5 | 行标题立即更新；刷新后仍是新标题；双击后按 Esc 不改标题 |
| 6 | 点工具栏「新建条目」→ 输入标题「新条目 A」→ 状态下拉选「待办」→ 点「创建」 | 弹窗关闭；列表出现「新条目 A」且被选中高亮；按 F5 刷新后仍在；点该行进入文档详情页，再返回列表 |
| 7 | 点「进行中」分组头折叠 → 刷新页面 | 该组行隐藏、箭头指向右、`aria-expanded=false`；刷新后仍折叠；再点一次展开 |
| 8 | 在搜索框输入「装修」；清空；打开「筛选」加条件 `状态 等于 待办`；清除筛选；打开「显示」把排序改为「更新时间」并开关「紧凑模式」 | 搜索只剩匹配标题 / 编号的行；筛选只剩待办行且按钮显示徽标；清除后恢复；排序与紧凑模式生效且刷新保持（行高变 32px） |
| 9 | 点工具栏刷新图标；再把浏览器窗口缩到 390px 宽并切换明暗主题 | 刷新后筛选 / 排序 / 折叠不丢、行不闪烁清空；390px 下工具栏折行、行尾折到第二行、无横向溢出、按钮可点；明暗主题文字与状态字形清晰 |
| 10 | 开两个标签页：A 改某行标题保存后，B 用旧页面状态改同一行状态 | B 提示「条目已在别处更新，已载入最新版本，请重试」（冲突被捕获并同步新 rev），再次操作成功 |
| 11 | 用只读成员令牌页面（`member.txt` 对应成员）尝试改状态 | 出现无权限错误提示，数据不变（错误按 `remote-access/denied` 路由） |

证据：`default-workspace/verification/M7/`（`README.md`、验收脚本、`transcript.json`、截图 / 录屏 GIF、`gates.txt`）；按 `record-browser-gif` 录制七态列表与真实交互演示（创建、改状态、改标题、折叠持久化）附 PR。

## 10. 交付物（WP）

| WP | 范围与文件边界 | 验收点 |
|---|---|---|
| WP1 · 内核七态与下游适配 | `packages/item/item`（types / service / capabilities / 测试 / demo）、`packages/api/item-controller` 测试、`packages/bot/bot`（runtime + 测试）、`packages/api/bot-controller` 测试、`packages/external/external`（task-service + 测试）、`packages/api/external-controller` 测试、内核 / bot / external 文档与预算 | 七态转换全矩阵单测通过；默认 `todo`；bot 与外部推进与 §4.4 一致；插件测试仍绿；`typecheck`、文档门禁绿 |
| WP2 · 列表视图重做 | `packages/client/ui-matter`：contract / domain（状态词表、视图状态 v2、mock）、apply 列表组件与样式、工具栏 / 筛选 / 显示 / 状态字形 / 新建弹窗 / locale、其余六视图状态适配与全部客户端测试 | 列表交互 jsdom 单测全绿；客户端门禁（domain-graph / i18n / css / locale）绿；390px 与明暗主题人工核对；无假交互（所有写操作经 RPC） |
| WP3 · 真机验证与宿主重启 | 更新 `.playwright-mcp/web-host` seed / README / 检查脚本；重建客户端与 controller 产物；重启隔离 Web 宿主并跑 §9.4 验收；归档 `default-workspace/verification/M7/`；录屏 GIF；规格与架构现状收口 | §9.4 全部步骤有证据；无 pageerror / console error / 外部请求；GIF 附 PR；`pnpm run check-all` 绿 |
| WP4 · Linear 对齐 | `MatterMainPage` / `ViewToolbar` / `ListView` / `DisplayPanel` / `FilterPanel` / `StateBox` 与对应 CSS、`locale.ts` 与测试；更新 §6 规格 | 页头 / 视图条 / 分组条 / 固定列行 / 显示与筛选面板对齐 Linear；13 条交互无回归；明暗主题与 390px 验收 |
| WP5 · Linear 第二轮 | 内核 `priority` capability 与 13 个断言、`PriorityGlyph`、行前导与分组头、`SavedViewTabs` 与 `matter.views.v1`、显示面板七形态 tabs、`FilterPanel` ghost 选择器、页头 intro、测试 / spec / seed | 优先级图标常显且可筛选排序分组；保存视图新建 / 重命名 / 删除 / 默认 / 持久化；筛选选择器不自动加条件；真机截图与合并 |

## 11. 已定决策

| # | 决策 | 决定 |
|---|---|---|
| Q1 | 状态词表 | 回到 v3 七态：`backlog / todo / in_progress / in_review / done / canceled / duplicate`；标签沿用 v3；新建默认 `todo` |
| Q2 | 转换校验 | 保留 v4 显式 `ALLOWED_TRANSITIONS` 并扩为 §4.3 矩阵；拒绝表外转换 `item/transition-invalid`；同状态 no-op |
| Q3 | close gate | 不移植 v3 的 `done` 交付文档 / 理由门禁（v4 无交付物链接模型） |
| Q4 | 自动推进映射 | bot / 外部仅 `todo|backlog → in_progress → done`；`in_review` 不自动进入；不强行重开终态 |
| Q5 | `duplicate` 进入方式 | 仅手动 `update`；不做 `duplicateOf` 字段与自动流转 |
| Q6 | progress 派生 | `done` 只数 `done`；`total` 含全部子项；不移植 v3 四桶 |
| Q7 | 本轮视图范围 | 只把列表视图做到可交付；其余六视图仅适配七态，保留入口不重做 |
| Q8 | 推迟项 | 多选 / 批量、拖拽排序、条目右键菜单、URL 共享筛选、SSE 实时、分页、嵌入视图交互、插件 UI；保存视图与视图 tab 右键菜单已在 WP5 交付 |
| Q9 | 写操作 | 新建 / 改状态 / 改标题全部走既有 `matterItems/create|update`，失败按 `code` 路由，不做本地假状态 |
| Q10 | 视图状态持久化 | 保存视图 store 存 `matter.views.v1`（`views[]` / `activeId` / `defaultViewId?`），单视图含 `listProperties` / `showEmptyGroups` / `collapsedGroups` 等全部字段；旧 `matter.view.v2` 与坏值回退默认；默认视图在加载时优先 |
| Q11 | 属性列与共享状态 | 列表用专属 `listProperties`，不改动表格 / 看板的 `properties`；列表读取时 `include: ['progress']` |
| Q12 | 默认列表属性 | 负责人 / 排期 / 进度 / 更新时间默认显示；创建时间默认隐藏；编号 / 状态字形 / 标题恒显 |
| Q13 | 状态视觉 | 状态字形沿用 v3 七形态，颜色映到 DSH token（§4.5）；状态菜单 / 弹窗 / 控件用 DSH 浮层与 `ui-primitives`（10%） |
| Q14 | 新建成功去向 | 关闭弹窗、留在列表、选中新行；若被当前搜索 / 筛选隐藏则清空搜索与筛选后选中 |
| Q15 | 刷新体验 | 保留现有行 + `aria-busy`，不清空闪烁；失败显示错误条不清数据 |
| Q16 | 列表分页 | 不做；显示服务端默认 100 条以内，超限列为已知限制 |
| Q17 | 契约影响 | 无新 RPC / 错误码；新增第 13 个内置 capability `priority`；`ItemStatus` 与 `CapabilityDescriptor` 自动贯穿 DTO 与 UI |
| Q20 | 优先级能力 | 追加 `priority.level`（`none / low / medium / high / urgent`，缺省 `none`，无 `required`、`version: 1`）；列表行前导恒显优先级图标，不进 `listProperties`；筛选 / 排序 / 分组可选优先级 |
| Q21 | 保存视图 | 顶部 tabs = 保存的视图（内置「全部条目」不可删 + 用户视图新建 / 重命名 / 设为默认 / 删除）；切换 tab 切换整份视图配置；localStorage `matter.views.v1` |
| Q22 | 筛选 ghost 流程 | 顶部可搜索 ghost 字段选择器（聚焦展开、输入过滤、键盘可选）→ 枚举/状态/优先级值菜单 / 文本字段直接生成条件 → 选完值才生成条件行；不自动添加默认条件 |
| Q23 | 形态切换位置 | 七种形态 tabs 移入显示面板顶部，写入当前保存视图的 `view`；顶部不再显示形态 tabs |
| Q18 | 服务端持久化 | 不在 M7；重启宿主清空 Item（另一条线） |
| Q19 | 界面语言 | 中文标签逐字沿用 v3；新增 key 同时维护 en / zh 并过字典门禁 |

## 12. 待拍板

1. 列表新建对话框是否在后续补上「正文 / 描述」入口（v3 有描述与属性胶囊；M7 只做标题 + 状态，正文仍进详情后写 document capability）。
2. 其余六个视图在下一轮是继续逐个重做，还是先隐藏入口只保留列表，等各自做到可交付再放出。
3. 中文标签是否确认完全沿用 v3（待排期 / 待办 / 进行中 / 评审中 / 已完成 / 已取消 / 重复）；默认按 v3 执行。

## 13. Dev Note

本节非权威。2027-01-01 只读调研：v3 源码 `~/projects/matter-v3/packages/storage/vocab/src/index.ts`、`packages/pm/issue/src/index.ts`、`packages/pm/project/src/{milestones,updates}.ts`、`packages/client/ui-matter/src/client/`（`templates/list-template.{tsx,module.css}`、`views/{WorkspaceView,ListToolbar,DisplayPanel,FilterPanel,FilterBuilder,IssueCreateDialog,ContextMenu,icons}.tsx`、`workspace.module.css`、`toolbar.module.css`、`panels.module.css`、`cells.module.css`、`locale.ts`）；v4 现行代码 `packages/item/item`、`packages/bot/bot`、`packages/external/external`、`packages/client/ui-matter`、隔离宿主 `.playwright-mcp/web-host/`。

Linear 调研来源（官方文档，2027-01-01 抓取；调研时 websearch 不可用（HTTP 402），改为直接抓取官方文档页）：

- 状态与工作流：https://linear.app/docs/issue-property#issue-status （默认 `Backlog > Todo > In Progress > Done > Canceled`、保留 `Duplicate`、`Triage`、类别固定顺序）
- 显示选项：https://linear.app/docs/display-options （分组、排序、显示空分组、显示属性、子项、`Shift V` / `Cmd·Ctrl B`）
- 筛选：https://linear.app/docs/filters （`F`、AND/OR 高级筛选、URL 同步）
- 自定义视图：https://linear.app/docs/custom-views （保存 / 分享 / 收藏、`T` 折叠分组、`Space` Peek）
- 团队与状态设置：https://linear.app/docs/teams
