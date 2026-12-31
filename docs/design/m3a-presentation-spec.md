# M3a · 呈现层（列表 / 表格 / 看板 + 文档详情）· 技术规格

- 状态：设计稿（M3a 规格；React 组件与槽位注册未实现）
- 日期：2027-01-01
- 基线：matter-v4 `main`（2026-12-31）；视觉参照 `~/projects/matter-v3/packages/client/ui-matter/src/client/`（含 `views/`、`templates/`、CSS Modules）；DSH client 包 `0.4.0-rc.1`（对照 `~/projects/dsh-src` 0.4.0-alpha.1 与 `/tmp/dsh-bots-rc1-cli/node_modules/@deepseek-ai/`）
- 依据：[产品规划](product-plan.md) §6、[前端规划](frontend-plan.md)、[M2a 技术规格](remote-contract.md)、[M2b 技术规格](m2b-decision-spec.md)、[Item 内核规格](item-kernel-spec.md)、[阶段真机验证](../cookbook/stage-verification.md) M3a 小节；DSH `ui-primitives` 组件目录与 `~/projects/dsh-src/docs/web-styling.md`；`.agents/skills/dsh-client-ui-ux/SKILL.md`、`.agents/skills/dsh-responsive-ui/SKILL.md`、`.agents/skills/record-browser-gif/SKILL.md`
- 标注约定：「已定」= 本规格拍板的决定；全部决策见 §13。

## 1. 状态、依据与基线

| 项 | 值 |
|---|---|
| 状态 | 设计稿（M3a 规格；呈现层组件、槽位注册与录屏归 M3a 实现） |
| 日期 | 2027-01-01 |
| 代码基线 | `main`（2026-12-31）；`@matter/ui-matter` 已有 contract / domain / apply 三层与 `toListViewModel`、`toTableViewModel`、`toBoardViewModel`、`toDecisionQueueViewModel`、`toTimelineViewModel`、`toEvidenceViewModel` 纯 TS 投影 |
| 视觉参照 | v3 列表与详情 UI（`ListTemplate`、`ListToolbar`、`FilterBuilder`、`DisplayPanel`、`BoardView`、`DetailTopBar`、`IssueDetailTemplate`、`DocumentDetailView`、`DocumentDisplayPanel` 及其 CSS）；页面容差 90% 参照 v3、10% 融合 DSH 语义 token |
| 依赖现状 | 本仓无 react / react-dom / DSH client 包；DSH 宿主为 `0.4.0-rc.1`；可装性见 §11 |
| 设计稿形态 | 只写本规格的线框（§5）与 token 表（§4），不产出独立设计稿文件 |
| 依据 | [产品规划](product-plan.md) §6；[前端规划](frontend-plan.md) §0–§8；[M2a 技术规格](remote-contract.md) §3–§7；[M2b 技术规格](m2b-decision-spec.md) §2–§5；[阶段真机验证](../cookbook/stage-verification.md) M3a 小节 |

## 2. 结论摘要

M3a 交付 `@matter/ui-matter` 的呈现层：同一批 Item 的列表 / 表格 / 看板三种视图、文档详情（BlockNote 正文 + 嵌入 Item 视图 + 右栏页签 验收 / 证据 / 决策）与决策队列卡最小实现。数据只走 M2a 的 `ItemClient`（`createRemoteItemClient` 为主，mock 供离线与单测）与 M2b 的 `answer` / `events`；列与表单项由 `CapabilityDescriptor` 驱动，派生值只读服务端 `ItemView.derived`。

视觉对照 v3 列表与详情，几何锚点（960px 居中页、页头 20/28、工具栏 28px 控件、列表行 44/32、看板列 220px 起、详情两栏 280px 侧栏与 900px 容器断点、详情页签 38px）照搬；颜色、圆角、字号、阴影与焦点环只消费 DSH `--dsw-*` 与 `--dsh-*` 变量。DSH 0.4.0 没有表格、看板、带下划线的详情页签与选择器，三者基于 `ui-primitives` 自写，不引入组件库、不 fork DSH。M3a 不新增后端方法或错误码；为承载文档正文，仅新增一个内置 `document` capability（`blocks: string`，序列化 BlockNote 块树，§8）。

## 3. 范围与边界

| 维度 | 本规格覆盖 | 不在本规格 | 权威出处 |
|---|---|---|---|
| 视图 | 列表 / 表格 / 看板三视图；同一批 Item 切换；搜索、筛选、排序、分组、可见字段、空态 / 加载 / 错误态 | 进度 / 日历 / 卡片 / 地图（M3b，依赖关系、时间字段与 geo） | [产品规划](product-plan.md) §6；[前端规划](frontend-plan.md) §4 |
| 文档 | 文档详情：标题区、BlockNote 正文、嵌入 Item 视图块、右栏页签（验收 / 证据 / 决策） | 自研块编辑器、文档权限、评论、逐块协作 | [前端规划](frontend-plan.md) §5 |
| 决策 | 决策队列卡最小实现：一张卡、选项、推荐、一句回答、Enter / Escape、pending 锁、可选「记住我的选择」 | 独立队列页、历史筛选、通知、SLA、超时与升级链 | [M2b 技术规格](m2b-decision-spec.md) §2–§3；[前端规划](frontend-plan.md) §6 |
| 数据 | 复用 `ItemClient`、`createRemoteItemClient`、`CapabilityDescriptor`；新增内置 `document` capability 承载正文 | 新 RPC、新错误码、服务端视图存储、离线写队列 | [M2a 技术规格](remote-contract.md) §4；[Item 内核规格](item-kernel-spec.md) §3 |
| 协作与权限 | owner-only（M2a 唯一 principal） | 多用户、权限、分享链接权限、评论 | [产品规划](product-plan.md) §8 |
| 呈现底座 | DSH client 插件：`main` 键控槽、`sidebar.panellist` 入口、`sidebar.right.pane.tab` 辅助页签 | 自建 Web 壳、设计系统、fork DSH、引入第三方组件库 | [前端规划](frontend-plan.md) §0、§2 |

**边界规则**：视图是同一查询结果（`list(query)`）的客户端投影，排序 / 分组 / 筛选优先下推为 `ItemQuery`（`where`、`orderBy`），客户端只做展示态投影（`toListViewModel` / `toTableViewModel` / `toBoardViewModel`）；客户端不计算派生值。写操作带 `expectedRev`（`update`）与 `requestId`（`create`），失败按 `RemoteClientError.code` 路由并就地提示。M3a 只做单机 owner 的完整呈现与拍板闭环。

## 4. 视觉基线

### 4.1 Token 表（优先 DSH 主题变量）

| 类别 | 用途 | 值 / 变量 | 说明 |
|---|---|---|---|
| 底色 | 页面底 | `--dsw-alias-bg-base` | 列表、详情、看板共用 |
| 底色 | 卡片、侧栏区块、分组头 | `--dsw-alias-bg-layer-1` | 看板卡、详情侧栏卡、列表分组头 |
| 底色 | 次级表面、按钮底 | `--dsw-alias-bg-layer-2` | 次级填充 |
| 底色 | 浮层、选中面 | `--dsw-alias-bg-layer-3` | 页签激活底、选项激活底 |
| 底色 | 页签轨道、分段控件底 | `--dsw-alias-bg-module-platform` | 页面级分段页签容器 |
| 文字 | 主文字 | `--dsw-alias-label-primary` | 标题、正文、选中项 |
| 文字 | 次文字 | `--dsw-alias-label-secondary` | 行元信息、区块标题、表头 |
| 文字 | 三级文字 | `--dsw-alias-label-tertiary` | 编号、计数、占位、路径、分组计数 |
| 文字 | 空值占位 | `--dsw-alias-label-caption` | 字段空值 `—` |
| 文字 | 主按钮前景 | `--dsw-alias-label-primary-foreground` | 主按钮 |
| 边框 | 区域与区块分隔 | `--dsw-alias-border-l1` | 0.5px 发丝线；页头底线、区块顶线 |
| 边框 | 卡片、控件、表格线 | `--dsw-alias-border-l2` | 0.5px；看板卡、详情卡、输入框默认、表格单元格底边 |
| 边框 | 选中与聚焦前描边 | `--dsw-alias-border-l3` | 页签激活描边、输入 focus-within 外框可复用 |
| 交互 | hover 底色 | `--dsw-alias-interactive-bg-hover` | 行、图标按钮、卡片 hover（`@media (hover: hover)`） |
| 交互 | 选中 / 按下底色 | `--dsw-alias-interactive-bg-active` | 行选中、当前视图激活 |
| 状态 | 业务主色 | `--dsw-alias-state-business-primary` | 进行中、焦点环、链接、主强调 |
| 状态 | 完成 / 成功 / 警告 / 错误 / 空闲 | `--dsw-alias-state-done-primary`、`--dsw-alias-state-success-primary`、`--dsw-alias-state-warn-primary`、`--dsw-alias-state-error-primary`、`--dsw-alias-state-idle-primary` | 状态点与状态图标；决策卡警示条用 `--dsw-alias-state-warn-tertiary` 底 + `--dsw-alias-state-warn-primary` 文字 |
| 按钮 | 主按钮填充 / hover | `--dsw-alias-button-primary-fill`、`--dsw-alias-button-primary-hover` | 其余变体由 `Button` 原语自带 |
| 焦点 | 焦点环宽度、颜色 | `--dsw-focus-ring-width`（2px）+ `--dsw-alias-state-business-primary` | 所有键盘焦点；偏移 -2px / -1px 按原语 |
| 浮层 | 菜单、popover 阴影 | `--dsw-elevation-panel` | 菜单与筛选 / 显示面板；不得与中性 `--dsw-alias-border-*` 叠用 |
| 浮层 | 卡片阴影（决策卡） | `--dsw-shadow-lv2` | 仅决策卡等强调表面 |
| 圆角 | 小 / 中 / 大 / 超大 | `--dsw-radius-xs` 4px、`--dsw-radius-sm` 8px、`--dsw-radius-md` 12px、`--dsw-radius-lg` 16px、`--dsw-radius-xl` 20px | 行 / 按钮 8；卡片、页签、输入 12；分段轨道 16；决策卡 20 |
| 字体 | 正文字体、代码字体 | `--dsw-font-family`、`--ds-font-family-code` | 所有中文、拉丁文字与路径 |
| 字号 | 页面标题 | `--dsw-font-l-20`（500 20px/28px） | 主区页面标题；`--dsw-font-m-18` 等仅作备选 |
| 字号 | 页面头 / 详情页标题 | `--dsw-font-markdown-h3-font-size`（18px + 内容字号差） | 列表页头 18/500；详情标题 18/600 |
| 字号 | 正文、次正文 | `--dsh-content-font-size`（默认 14px）、`--dsh-content-font-size-secondary`（默认 13px） | 行标题 14/500、行元信息 13/18、侧栏正文 13/1.75 |
| 字号 | 小字、计数、编号 | `--dsw-font-markdown-small-font-size`（12px） | 表头、计数、编号、看板计数 |
| 字号 | 卡片 / 决策标题 | 15px/24px，weight 500 | 仅决策卡与重点卡标题，沿用 `ui-approval` 几何 |
| 字号 | 代码与正文块 | `--dsw-font-markdown-code`、`--dsh-code-font-size`（默认 11px） | 代码块、路径；详情正文 14px/1.75 |

### 4.2 几何与间距（组件私有 CSS Module 常量，不新造全局 token）

| 区域 | 值 | 对照 |
|---|---|---|
| 主区容器 | 最大宽 960px（`--page-max`）；内缩 `clamp(24px, 4cqw, 48px)`；容器 ≤480px 时内缩 20px；`container: matter-main / inline-size` | v3 `central.module.css`、`workspace.module.css` |
| 页头 | 上内距 28px（macOS 加 `--dsh-frame-top-clearance`）；标题 20/28/500；副标题 13/20 次色；操作区 gap 16px；标题与操作 gap 16px | 照搬 v3 页头 |
| 页面分段页签 | 轨道 padding 4px、圆角 16px、底 `--dsw-alias-bg-module-platform`；页签高 34px、padding 0 12px、圆角 12px、13–14px；激活底 `--dsw-alias-bg-layer-3` + 0.5px `-l3` | 照搬 v3 语义页签 |
| 工具栏 | flex 换行 gap 8px；padding 10px inset 6px；控件高 28px（`pointer: coarse` 36px）；图标按钮 28×28（coarse 36×36）；视图页签高 28px；搜索框宽 168px、高 28px；popover 宽 340px、上限 `calc(100vw - 16px)` | v3 `toolbar.module.css`、`panels.module.css` |
| 筛选 / 显示面板 | 区块 padding 10px 12px、区块间 0.5px `-l1`；条件行网格 `82px 82px minmax(0,1fr) 28px`、gap 4px；选择触发器宽 142px；属性 chip 高 24px、圆角 999px；footer padding 6px 12px | 照搬 v3 `panels.module.css` |
| 列表 | 行高 44px（紧凑 32px）；行内 padding 6px 8px（紧凑 4px 8px）；gap 8px；圆角 8px；行容器横向 padding `calc(inset - 8px)`；列头 min-height 26px、11.5px/16px；分组头 34px（子组 28px）、圆角 8px、底 `-l1`；行间不用分隔线 | 照搬 v3 列表模板 |
| 表格 | 表头高 32px、11.5–12px/16px 三级色；单元格 padding 6px 10px、13px/20px 次色；单元格底边 0.5px `-l2`；行高 36px（紧凑 32px）；标题列 min-width 220px 弹性，状态列 96px，编号列 96px，附加字段列 120px 起；外框横向滚动 | v3 列模式 + 表格化调整 |
| 看板 | 容器 flex gap 12px、padding 4px inset 8px、横向滚动；列 `flex: 1 0 220px; min-width: 220px`、列内 gap 8px；列头 12.5px 次色、计数 12px；卡片 padding 10px 12px、gap 8px、圆角 12px、0.5px `-l2`、底 `-l1`、标题 13.5px/1.45；hover 边框 `-l3`；≤480px 容器单列堆叠 | 照搬 v3 `BoardView` |
| 三态 | 列表加载为骨架行（44px 轴、脉冲 1.4s、reduced-motion 静止）；空态 / 错误态居中 flex gap 8px、padding 24px（页级 48px 24px）、文字 13px 次色；错误给 Retry 按钮（高 28px，圆角 8px） | v3 列表模板三态 + ui-ux 反馈规则 |
| 详情页 | 顶栏上内距 28px（+ macOS 留白）、面包屑高 28px、13px/20px；详情列宽档 narrow 480 / standard 720 / wide 960（默认 wide，随可用宽收缩）；滚动区 padding 16px inset 24px；标题 18/26/600、表头区下边距 12px；字段行 `120px minmax(0,1fr)`、gap 12px、min-height 28px；紧凑属性胶囊高 28px、padding 0 10px 0 8px、圆角 999px | 照搬 v3 `detail-template.module.css`、`detail-topbar.module.css` |
| 详情两栏 | `grid-template-columns: minmax(0, 1fr) 280px`；gap 24px；容器 ≤900px 时单栏、侧栏不再吸顶；侧栏 sticky top 0、区块 gap 16px；区块卡 padding 12px、gap 8px、0.5px `-l1`、圆角 12px、底 `-l1`；区块标题 13px/600 次色 | 照搬 v3 详情模板 |
| 详情页签 | 页签栏高 38px、间距 18px、13px；激活文字权重 500 + 2px 底线（`--dsw-alias-label-primary`）；区块分割 0.5px `-l1` | 照搬 v3 detail display 页签 |
| 正文与嵌入视图 | BlockNote 正文最小高度 120px；正文 14px/1.75；嵌入视图块圆角 12px、0.5px `-l1`、padding 12px、标题栏高 32px、复用三视图只读投影 | v3 正文块 + 嵌入视图新块 |
| 决策队列卡 | 卡最大宽 `min(640px, 100%)`；圆角 20px；警示条 padding 10px 16px、13/18；正文 padding 12px 16px 0、gap 6px；标题 15/24/500；操作行 padding 12px 16px 16px、gap 8px；选项胶囊高 28px（coarse 36px）；回答输入高 28px（coarse 36px，16px 字号） | 参照 DSH `ui-approval` `ApprovalPanel.module.css` |
| 图标尺寸 | 行 / 工具栏 / 顶栏图标 14–16px；分组折叠箭头 12px；空态图标槽 40×40；状态点 8–10px | v3 行图标 14px、按钮原语 16px |

### 4.3 与 v3 列表 / 详情的对照

| 项 | v3 做法 | M3a 采用 | 调整说明 |
|---|---|---|---|
| 页框与内缩 | 960px 居中 + `clamp(24px, 4cqw, 48px)` + 容器查询 | 照搬 | 容器名改为 `matter-main`，块元素用 `data-matter-*` 锚点 |
| 页面头 | 20/28 标题 + 说明 + 域页签（工单 / 项目 / 文档 / 成员 / 团队） | 保留标题 / 说明几何；域页签改为三视图切换与文档入口 | M3a 只有 Item + 文档两个面，不照搬五域导航 |
| 工具栏 | 左侧保存视图页签；右侧搜索 / 筛选 / 显示 / 新建；筛选与显示为 portal popover | 左侧三视图切换（列表 / 表格 / 看板）+ 计数；右侧搜索、筛选、显示、新建 Item；popover 同几何 | 保存视图持久化留待后续；筛选与显示条件由 descriptor 生成 |
| 列表 | 行 44/32、无分隔线、分组头、骨架 / 空 / 错三态、多选 | 照搬行几何、分组头与三态；M3a 不做多选 | 多选与批量操作留待后续 |
| 表格 | v3 无独立表格（列模式寄居列表模板） | 独立表格视图，复用列头 / 行高骨架，表头 32px、单元格底边 0.5px | 列由 `CapabilityDescriptor` 驱动，支持排序与横向滚动 |
| 看板 | 固定状态列、220px 列宽、10×12 卡片 | 照搬列与卡片几何；卡片内容固定为标题、编号、状态点与启用属性 | 不照搬 v3 的多分组看板切换（M3a 固定按 `status` 分组） |
| 详情 | 顶栏面包屑 + 详情模板（标题 / 字段 / 两栏 / 侧栏卡）+ 38px 页签 + BlockNote 正文 | 保留顶栏、标题区、字段胶囊、两栏、侧栏卡、页签与 BlockNote；侧栏页签固定为验收 / 证据 / 决策；新增嵌入 Item 视图块 | 去掉项目 / 团队关联、收藏、分享、删除等 v3 管理面；标题区只读标题 + 状态 + 编号，不接编辑标题 |
| 决策卡 | v3 无 | 参照 DSH `ui-approval` 的警示条 + 卡片 + 操作行结构 | 增加多选项、推荐标记、自由回答（question）与记住选择 |

## 5. 线框

### 5.1 主区页面（列表视图，含工具栏与状态）

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│  catalyst                                                [新建 Item]         │  ← 页头 20/28/500 + 主按钮
│  同一批 Item 的三种呈现                                                    │
│  [ 列表 ] [ 表格 ] [ 看板 ]                     (总览 24)                   │  ← 视图分段页签
├──────────────────────────────────────────────────────────────────────────────┤
│  [列表] [表格] [看板] 24 项    [🔍 搜索标题或编号  ] [筛选 ·2] [显示·] [新建]│  ← 工具栏 28px 控件
├──────────────────────────────────────────────────────────────────────────────┤
│  ▸ 进行中  (3)                                                               │  ← 分组头 34px 底 layer-1
│     ● ITM-12  接入远程契约的 SSE 重放                      ● 更新于 12-31    │  ← 行 44px，hover 底色
│     ● ITM-11  补齐决策队列回答规则                         ● 更新于 12-30    │
│   ▸ 待办  (2)                                                                │
│     ○ ITM-10  设计列表 / 表格 / 看板切换                   ○ 更新于 12-30    │
│   ▸ 已完成 (1)                                                               │
│     ✓ ITM-08  M1 内核演示脚本                                                │
└──────────────────────────────────────────────────────────────────────────────┘
```

```text
状态互斥：
加载（骨架行，44px 行轴，脉冲 1.4s）   空（居中 48px 24px：标题 14/500 + 说明 13 三级 + 清除筛选）   错误（居中 + Retry 28px）
筛选 popover（340px，MenuSurface）                    显示 popover（340px）
┌───────────────────────────┐                        ┌───────────────────────────┐
│ 逻辑 [且 ▾]    条件 2     │                        │ 分组 [状态 ▾]             │
│ [字段▾][操作▾][值     ][×]│                        │ 排序 [创建时间▾][↑/↓]     │
│ [字段▾][操作▾][值     ][×]│                        │ 显示属性 [编号][状态][…]  │
│ [+ 添加条件]      [清除]  │                        │ [紧凑模式 ○]  [空分组 ○]  │
└───────────────────────────┘                        │                [重置]   │
                                                     └───────────────────────────┘
```

### 5.2 表格视图与看板视图

```text
表格（横向可滚动；表头 32px，单元格底边 0.5px -l2）
┌────────────┬──────────┬──────────────┬──────────────────┬────────────────────┐
│ 标题 ⇅     │ 状态 ⇅   │ 编号         │ 验收 · criteria  │ 里程碑 · targetDate│
├────────────┼──────────┼──────────────┼──────────────────┼────────────────────┤
│ 接入 SSE…  │ ● 进行中 │ ITM-12       │ 三条准则         │ 2027-01-15         │
│ 补齐决策…  │ ● 进行中 │ ITM-11       │                  │ 2027-01-10         │
└────────────┴──────────┴──────────────┴──────────────────┴────────────────────┘

看板（列 220px 起，gap 12px，卡片 10×12；≤480px 单列堆叠）
┌──────────────┐ ┌──────────────┐ ┌──────────────┐ ┌──────────────┐
│ ○ 待办   2   │ │ ● 进行中  2  │ │ ✓ 已完成  1  │ │ × 已取消  0  │
│ ┌──────────┐ │ │ ┌──────────┐ │ │ ┌──────────┐ │ │   （空列提示）│
│ │ 设计三视图│ │ │ │ 接入 SSE │ │ │ │ M1 演示  │ │ │              │
│ │ ITM-10 ○ │ │ │ │ ITM-12 ● │ │ │ │ ITM-08 ✓ │ │ │              │
│ └──────────┘ │ │ └──────────┘ │ │ └──────────┘ │ │              │
└──────────────┘ └──────────────┘ └──────────────┘ └──────────────┘
```

### 5.3 文档详情

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ [← 文档] › ITM-20 远程契约迁移说明              [刷新] [更多 ⋯]             │  ← DetailTopBar 面包屑
├──────────────────────────────────────────────────────────────────────────────┤
│ 远程契约迁移说明                                            [进行中 ▾]       │  ← 标题 18/26/600 + 状态
│ ITM-20 · 更新于 12-31 14:20                                                   │  ← meta 13px 三级
│ ┌────────────┐ ┌────────────┐ ┌───────────────┐                              │  ← 紧凑属性胶囊 28px
│ │ 编号 ITM-20│ │ 验收 3/3   │ │ 决策 待回答 1 │                              │
│ └────────────┘ └────────────┘ └───────────────┘                              │
│ ┌───────────────────────────────────────────┐ ┌────────────────────────────┐ │  ← 两栏 1fr / 280px，gap 24
│ │ 正文（BlockNote）                         │ │ [验收] [证据] [决策]       │ │  ← 侧栏 38px 页签
│ │ ┌───────────────────────────────────────┐ │ │ ┌────────────────────────┐ │ │
│ │ │ # 迁移步骤                            │ │ │ │ 验收标准               │ │ │
│ │ │ - 保留 Wire DTO                       │ │ │ │ ✓ 字段全部无必填       │ │ │
│ │ │ - 事件带 actor 与 at                  │ │ │ │ ✓ expectedRev 冲突拒绝 │ │ │
│ │ │ ┌───────────────────────────────────┐ │ │ │ ✓ 错误按 code 路由     │ │ │
│ │ │ │ 嵌入视图：待办列表（只读）        │ │ │ └────────────────────────┘ │ │
│ │ │ │ ● ITM-12 接入 SSE                 │ │ │                           │ │
│ │ │ │ ○ ITM-10 设计三视图               │ │ │ （证据页签：交付物文件 +  │ │
│ │ │ │ 来源：list({ parentId: ITM-20 })  │ │ │  workspace/changes +N/-N） │ │
│ │ │ └───────────────────────────────────┘ │ │ （决策页签：决策卡：问题、 │ │
│ │ │ 保存状态：已保存 / 保存中 / 冲突提示  │ │ │  选项、推荐、一句回答）   │ │
│ │ └───────────────────────────────────────┘ │ └────────────────────────────┘ │
│ └───────────────────────────────────────────┘                                │
│  容器 ≤900px：两栏收成单栏，侧栏落到正文下方（页签保留）                      │
└──────────────────────────────────────────────────────────────────────────────┘
```

### 5.4 决策队列卡

```text
┌──────────────────────────────────────────────────────────────┐
│ ⚠ 等待你的回答                                                │  ← 警示条 10×16，warn 底色
├──────────────────────────────────────────────────────────────┤
│ 是否采用方案 B 的冲突策略？                                   │  ← 标题 15/24/500
│ 方案 B 以服务端为准，客户端提示重载。                         │  ← prompt 13px 次色
│ ┌────────────┐ ┌────────────┐ ┌────────────────┐             │  ← 选项胶囊 / 按钮（28px）
│ │ 采用方案 A │ │ 采用方案 B ★│ │ 暂不决定       │             │  ★ 推荐标：Tag tone=info
│ └────────────┘ └────────────┘ └────────────────┘             │
│ 回答：[ 选择或输入一句话…                              ]       │  ← question 输入框；decision/approval 可隐藏
│ ☐ 记住我的选择（仅 approval）                                 │  ← 可选 Checkbox
│                                        [拒绝 Esc] [批准 Enter]│  ← 操作行右对齐；pending 锁禁用
└──────────────────────────────────────────────────────────────┘
```

- 交互规则：`approval` 的 Enter 提交 `approve`、Escape 提交 `reject`；`decision` 的推荐项默认高亮，Enter 提交高亮项，Escape 清除高亮；`question` 的 Enter 提交非空自由文本，Escape 清空输入。提交中 `aria-busy="true"` 且按钮禁用，失败保留输入并就地显示一行错误，成功后卡片替换为已回答摘要（`state = answered`，显示 `answer` 与回答时间）。
- 仅当卡片位于可见且聚焦的决策区域内时接管 Enter / Escape；输入框、contenteditable、按钮与带修饰键或输入法组合态不拦截。记住选择只写客户端本地（`localStorage` 键 `matter.decision.remember`），不写服务端字段，且仅对 `approval` 生效。

## 6. 组件结构

React 组件树（全部位于 `packages/client/ui-matter/src/client/apply/views/` 及其子目录，CSS Modules 与组件同目录）：

```text
MatterMainPage                         ← 注册到 `main` 键 matter-items；持有 ItemClient、视图状态与查询
├─ MainPageHeader                      ← 标题 / 说明 / 新建 Item 按钮
├─ ViewToolbar                         ← 视图切换（SegmentedControl）+ 计数 + SearchField + 筛选 / 显示 + 新建（Button）
│  ├─ FilterPanel                      ← 条件构建器：SelectMenu（Button + Menu）+ Input + Button(icon)
│  └─ DisplayPanel                     ← 分组 / 排序 / 属性（SelectMenu、Pill、Switch、Button、Tooltip）
├─ ListView                            ← 分组头 + 行（原生 button 行语义、44/32 密度、hover / focus）
├─ TableView                           ← 原生 table；表头排序按钮；单元格由 toTableViewModel 填充
├─ BoardView                           ← 固定四状态列 + 卡片（原生 button）
└─ StateBox                            ← loading 骨架 / empty / error（FailureNotice 或等价格式 + Retry）
DocumentDetailPage                     ← 路由 `/items/:id` 或 `/docs/:id`；`main` 内替换主区
├─ DetailTopBar                        ← 面包屑返回 + 编号 / 标题 + 刷新 + Menu（更多）
├─ DetailHeader                        ← 标题 + 状态 Tag + meta + 紧凑属性胶囊
├─ DocumentBody                        ← BlockNoteView（Mantine）+ autosave 状态条 + 嵌入视图块
│  └─ EmbeddedItemView                 ← 只读复用 ListView / TableView / BoardView 投影（嵌引用）
└─ DetailAside                         ← 280px 侧栏；SegmentedTabs 切 验收 / 证据 / 决策
   ├─ AcceptancePanel                  ← acceptance.criteria 列表 + 完成态
   ├─ EvidencePanel                    ← 交付物文件（presented）与变更文件（changes，+N/-N）
   └─ DecisionPanel                    ← DecisionCard 列表（toDecisionQueueViewModel）
DecisionCard                           ← 警示条 StateDot(warning/ongoing) + 标题 + 选项 Pill/Button + Checkbox + 回答 Input + 操作 Button
```

- `ui-primitives` 映射：`Button`（primary / ghost / outline / toolbar；md 36 / sm 28）、`Input`、`SearchField`、`Switch`、`Checkbox`、`SegmentedControl`、`SegmentedTabs`、`Pill`、`Tag`、`StateDot`、`Tooltip`、`Menu`、`MenuSurface`、`Modal`、`Toast`、`FailureNotice`、`TextShimmer`（仅加载文案）、`ShortcutKeys`、`CodeBlock` / `MarkdownText`（证据中的 Markdown 片段）；自写组件只有 `SelectMenu`（v3 已用 `Button + Menu` 组合的等价物）、`Popover`（portal 定位，内部必须用 `MenuSurface` 材质）、`ListView` / `TableView` / `BoardView`、`DetailAside` 与 `DecisionCard` 容器。`ui-primitives` 0.4.0-rc.1 未导出 `SearchField`；`SearchField` 由 apply 层自写。
- 组件约束：不把 `ctx` 或 React Context 传进视图组件；数据通过 props 与 `inject` 面传入；组件使用派生 props 类型（`PropsRuntime` / `InjectFace` / `PropsStore`）或本地纯函数签名；所有可见文案、`title`、`placeholder`、`aria-label`、`alt` 经 `t()`；样式只用 CSS Modules + `clsx`。

## 7. 客户端结构

- 三层保持既有依赖方向（`contract → domain → apply`，门禁 `client-domain-graph`）：`contract/index.ts` 只放类型与 `ItemClient` / `RemoteEventFrame`（可补 `DocumentBlocks` / 视图状态类型）；`domain/` 放视图状态纯函数（`view-state.ts`：排序 / 分组 / 筛选 / 视图切换、`search` 匹配、`toDocumentBlocks`）、`document-views.ts`、`decision-views.ts`、`views.ts` 与 `remote-client.ts` / `mock-client.ts`；`apply/` 放 React 组件、路由表、locale 与槽位注册。
- Internally，新增 domain 投影必须是纯 TS、零 React / DOM 依赖，供 Node 单测与浏览器共用；`apply/` 不得把远程契约逻辑写进组件。
- 路由：`apply/routes.json` 扩展为两条路由，id 与 path 唯一、path 以 `/` 开头、component 指向 `src/client/apply/` 下真实文件（门禁 `client-route-resolution`）：`{ "id": "items", "path": "/items", "component": "./views/MatterMainPage.tsx" }` 与 `{ "id": "items-detail", "path": "/items/:id", "component": "./views/DocumentDetailPage.tsx" }`；路由参数与 v3 同类的查询串同步（`?item=` / `?doc=`，用 `history.replaceState` 做 best-effort，失败静默）。
- 槽位注册（`apply/index.ts`）：`export const inject = ['slots', 'layout', 'locale']`；`ctx.effect` 包裹每次注册，且 `slots.register` 第二参数直接传组件而非 thunk：
  - `main`（keyed）：注册 key `matter-items`（`MatterMainPage`）；详情在同一主区替换，不新增键。
  - `sidebar.panellist`（list）：`id: 'matter-items'`、`order: 15`、`label: () => t('panel.title')`，图标组件为 Matter 入口；点击后 `ctx.layout.selectPanel('matter-items')`。
  - `sidebar.right.pane.tab`（keyed）：key `matter-item-evidence`（`EvidencePanel`）与 `matter-decision-detail`（`DecisionPanel`）作为可选辅助页签；无右侧栏场景时主区仍提供同一内容的侧栏页签。
- locale：`apply/index.ts` 在 `ctx.effect` 中调用 `ctx.locale.register('matter', { zh, en })`（注册返回 disposer，防止重复挂载抛错），`const t = ctx.locale.bind('matter')`；无 ctx.locale 的测试环境回退到 `createTranslator()` 读取同一字典源。`locale/en.json` 与 `locale/zh.json` 为 DSH 包元数据（保留 `ui-matter.title`），可见文案字典放在 `src/client/apply/locale.ts`（v3 同构）并以 `en` 为基准；key 命名规则：`panel.*`（入口与标题）、`view.*`（list/table/board 切换）、`toolbar.*`、`filter.*`、`display.*`、`field.*`（descriptor 字段标签与枚举值）、`state.*`（empty/loading/error/retry）、`detail.*`（标题区与页签）、`evidence.*`、`decision.*`、`document.*`；占位符用 `{name}`，中英文 key 与占位符完全一致（门禁 `locale-metadata`、`locale-dictionaries`）。
- 包清单：`package.json` 增加 `exports` 的 `./locale/*.json`、`dsh.client.entry` 指向构建产物入口（或保留 `src/client/apply/index.ts` 由宿主打包时，同步声明 `platform: 'web'` 与 `inject` 列表）；构建脚本新增 `packages/client/ui-matter/scripts/build-client.mjs`（esbuild，移植 v3 的 CSS Modules scope 与 `window.__ModuleLoader__.load` 包装，外部化 `react`、`react-dom`、`react-dom/client`、`@deepseek-ai/*`），输出 `lib/client.js`，并加入根 `package.json` 的 `build:client` 脚本与 `.gitignore` 的 `lib/`。

## 8. 数据

- 读取：`MatterMainPage` 调 `const client = createRemoteItemClient({ baseUrl: location.origin, fetch })`（M2a 已有；测试注入 `MockItemClient`），`await client.capabilities()` 取 descriptor，`await client.list(query)` 取 `QueryResult`；`query` 由视图状态转出：`status` 过滤、`where`（如 `acceptance.criteria contains`）、`orderBy`（`createdAt` / `updatedAt` / `title` / `<cap>.<field>`）、`limit` 与 `cursor`。SSE：`client.subscribeEvents({ since, onEvent, onError })` 将 `item/created`、`item/updated`、`capability/attached`、`capability/detached` 增量应用到本地缓存，断线用最后 `seq` 重连；首次全量 `list` + `since=0` 重放保证不重不漏。
- 视图状态：纯 TS 类型 `{ view: 'list' | 'table' | 'board'; groupBy: 'none' | 'status' | CapabilityFieldPath; sort: OrderKey; filter: { logic: 'and' | 'or'; conditions: FieldPredicate[] }; query: string; properties: string[]; compact: boolean }`，存 `useState` + `localStorage` 键 `matter.view.v1`（读写失败静默回落默认值）；视图切换只改 `view`，不重新取数（同一批 Item 复用）。列定义：内置列 `title` / `status` / `id` / `updatedAt` 加当前出现的已挂 capability 字段（`toTableViewModel` 已实现派生列与字符串化）；枚举值经 descriptor `FieldDef.enum` 与 `field.*` locale 映射，未知字段回落原始文本。
- 写与冲突：创建 Item 用 `client.create({ title, requestId: crypto.randomUUID(), ... })`；状态变更用 `client.update(id, { status, expectedRev: item.rev })`，冲突（`item/conflict`）保留本地输入并提示重载（调用 `get` 刷新）；字段错误按 `RemoteClientError.code` 路由到对应字段。决策回答调用 `client.answer(id, { answer })`（M2b 扩展 `RemoteItemClient` 方法；若远程客户端尚未暴露则走已有 `setFields` 规则不可绕过状态机），成功后更新卡片与列表缓存。
- 文档正文：新增内置 `document` capability（`@matter/item` 的 `BUILTIN_CAPABILITIES` 追加第 8 个；`version: 1`、字段 `blocks: { type: 'string' }`，无必填）；文档 Item 创建时挂 `document`（`create({ title, capabilities: ['document'], fields: { document: { blocks: '[]' } } })`）。正文以序列化 BlockNote 块树 JSON 存取（符合 M2a「结构化内容以序列化文本过边界」约束），保存走 `client.setFields(id, 'document', { values: { blocks } })`，防抖 800ms；比较保存前后 `rev` 与本地基线，检测到外部变更且本地脏时暂停自动保存并显示重载提示（不做逐块合并）。
- 嵌入 Item 视图块：BlockNote 自定义块 `matterItemView`，块属性 `{ view: 'list' | 'table' | 'board'; capability?: string; parentId?: string; groupBy: ViewGroupBy; sort: OrderKey; limit: number }`，序列化进 `blocks` JSON；渲染时用当前 `ItemClient` 重新 `list`（只读、不拷贝 Item、不写回源 Item），块标题栏可切换三种视图投影（只读）。块源码由 `DocumentDetailPage` 传给编辑器；未注册块类型或块树损坏时回落只读 `MarkdownText` 并提示。
- 验收 / 证据 / 决策：验收读文档 Item 的 `fields.acceptance.criteria`（`string[]`）与勾选状态（本地完成态或派生，不新增字段）；证据调 `client.events({ itemId, limit })` 与关联 `sessionId` 的 `session.events` 经 `toEvidenceViewModel` 投影（presented 文件与 changes 的 `+added/-deleted`）；决策用 `list({ capability: 'decision', where: [{ path: 'decision.state', op: 'eq', value: 'open' }] , ... })` 经 `toDecisionQueueViewModel` 投影，并可用 `sessionId` / `parentId` 关联到当前文档（无关联时显示全部 open 决策或空态）。

## 9. 约束

- i18n：`client` 下 TSX 不得硬编码可见文本、`title`、`placeholder`、`aria-label`、`alt`（门禁 `client-ui-i18n`）；所有文案走 `t()`，`locale/en.json` 与 `locale/zh.json` 键与占位符一致（`locale-metadata`、`locale-dictionaries`）；用户数据（Item 标题、prompt、字段原值）展示不翻译。
- CSS：全部使用 CSS Modules；顶层选择器必须限定到 class / id / attribute（门禁 `css-selectors`）；`:hover` 只在 `@media (hover: hover)` 下；`pointer: coarse` 下控件高 ≥36px、文本输入字号 ≥16px（触控防缩放）；发丝线 0.5px；抬升表面用 `--dsw-elevation-panel` 且不叠加中性边框；胶囊 / 圆形配 `corner-shape: round`。
- 主题：禁止硬编码 `data-theme`（门禁 `theme-attributes`）与 `body[data-ds-dark-theme]`；只消费 `--dsw-alias-*` / `--dsw-radius-*` / `--dsw-font-*` / `--dsh-*` 变量，不写字面色值；明暗差异用 `light-dark()` 或主题变量。
- 响应式与触控：最小视口 390 CSS px 无重叠、无整页横向滚动、主要操作可达（参考 `.agents/skills/dsh-responsive-ui/SKILL.md`）；标题优先换行、次要列在窄容器隐藏（表头与单元格同步）；toolbar 搜索框在窄宽度收起为图标按钮并展开；纯图标按钮有 `Tooltip` 与本地化 `aria-label`；布局用容器查询（`matter-main`、`matter-detail`），媒体查询只测输入能力；`prefers-reduced-motion` 下关闭过渡与脉冲动画。
- 键盘与焦点：行、卡片、表格排序表头用原生 `button` 或明确 `tabIndex` + `onKeyDown`；焦点环用 `--dsw-focus-ring-width`；popover 关闭后焦点回到触发器；菜单与 popover 支持 Escape 与点击外部关闭；跳过链接或主区 landmark 不作强制项。
- 图标：优先 `ui-primitives` 的 `Icon*` 与 `lucide-react` 已批准图标（v3 同款）；图标按钮必须有可访问名称；状态不能只用颜色表达（同时有文字或形状）。
- 安全与数据：不渲染未净化的 HTML（`MarkdownText` 已拒绝原始 HTML）；文档块渲染使用 BlockNote schema 白名单；不把 token / URL 凭据写进 DOM。

## 10. 测试计划

| 类 | 用例 |
|---|---|
| 客户端门禁 | `client-packages`（`dsh.client.entry`、`type: module`、入口在 `src/client/`）、`client-domain-graph`（contract → domain → apply 方向）、`client-route-resolution`（两条路由 id/path 唯一、path 以 `/` 开头、component 解析做文件）、`client-ui-i18n`（无硬编码 JSX 文本与 title/placeholder/aria-label/alt）、`locale-metadata`、`locale-dictionaries`（en 为基准、键与占位符一致）、`css-selectors`、`theme-attributes` |
| 投影单测 | `toListViewModel` / `toTableViewModel` / `toBoardViewModel` 既有测试保持；新增 `view-state`（切换视图不重取数、分组 / 排序 / 筛选 / 搜索匹配、descriptor 驱动列、空分组策略）、`document-views`（块树解析、嵌入视图块序列化往返、损坏块回落）、`toDecisionQueueViewModel`（open / answered、选项与推荐默认选中）、`toEvidenceViewModel`（presented / changes 投影） |
| 组件单测（jsdom） | `MatterMainPage` 三视图切换后同一批 Item 仍在；列表空 / 载 / 错三态与 Retry；表格列来自 descriptor 且排序触发查询；看板四状态列与卡片打开；筛选 / 显示 popover 打开关闭、Escape 与焦点返回；`DocumentDetailPage` 标题区 / 正文 / 嵌入视图块 / 侧栏三页签；`DecisionCard` 选项点击、推荐默认高亮、Enter / Escape 守卫（输入框 / 修饰键 / 组合态不拦截）、pending 锁、失败保留输入、记住选择只写本地 |
| 数据与契约 | `createRemoteItemClient` 的 `list` 查询下推、SSE 增量应用与 `since` 重放（复用 M2a 测试）；`document` capability 定义测试（第 8 个内置、字段无必填、`blocks` 字符串往返）；冲突与错误码路由（`item/conflict`、`item/field-invalid`）；决策 `answer` 成功后卡片离开队列 |
| 真机浏览器 | 起隔离宿主（复用 `packages/api/item-controller/scripts/m2a-host/assemble.mjs` 的临时 `HOME` / `DSH_HOME` / profile，挂 `@matter/item-controller/host` + `@matter/ui-matter` 客户端插件；`dsh --profile <name> --no-open --port 0`）；浏览器打开 Web 页面（`/tmp/dsh-bots-rc1-cli` 宿主），逐项验证：同一批 Item 切换列表 / 表格 / 看板；打开文档详情、编辑正文、插入嵌入 Item 视图并看到实时投影；右栏页签切换验收 / 证据 / 决策并回答一张决策卡；截取三到六个状态并按 `record-browser-gif` 录成 GIF（附 PR），证据归档 `default-workspace/verification/M3a/`（`README.md`、`record.json`、`host-log.txt`、`gates.txt`、GIF） |
| 视觉检查 | 浅色与深色主题各看一遍；390px 窄宽度与 ≥900px 两栏断点两侧；hover / focus / 加载 / 空 / 错 / pending 状态；对照 v3 列表与详情截图的轴、间距与字号（按 `.agents/skills/dsh-client-ui-ux/SKILL.md` 的最小检查） |

## 11. 依赖与版本

调研结论（2026-12-31 只读核查，安装留待实现 PR）：

| 包 | 版本 | 用途 | 可装性 |
|---|---|---|---|
| `react` | `19.3.1`（peer `^19.3.1`） | UI 运行时；由 DSH `ui-react` 模块表提供，构建时外部化 | npmjs 与 npmmirror 均有；本机 pnpm store v10 已缓存 |
| `react-dom` | `19.3.1` | portal；外部化 | npmjs / npmmirror 均有；store 已缓存 |
| `@types/react` | `^19.3.3`（当前 19.3.4） | TSX 类型 | 可装；按 DSH 客户端规则建议放根 `devDependencies` |
| `@types/react-dom` | `^19.3.0` | 类型 | 可装 |
| `clsx` | `2.1.1` | 类名组合 | 可装 |
| `lucide-react` | `^1.94.0` | 图标（与 v3 一致） | 可装 |
| `@deepseek-ai/dsh-client-ui-primitives` | `0.4.0-rc.1` | 按钮 / 输入 / 菜单 / 页签 / 标签 / 卡片内控件等；从 `/client` 导入，构建外部化 | npmjs 有；npmmirror 当前缺该版本；pnpm store v10 已缓存 0.4.0-rc.1；`/tmp/dsh-bots-rc1-cli` 已含 |
| `@deepseek-ai/dsh-client-ui-slots` | `0.4.0-rc.1` | `PropsRuntime` / `InjectFace` / `SlotMap` 类型与 `ctx.slots` 接口 | npmjs 与 npmmirror 均有；store 已缓存 |
| `@deepseek-ai/dsh-client-locale` | `0.4.0-rc.1` | `ctx.locale` 类型与服务 | npmjs 有；npmmirror 缺；store 未缓存（可经 npmjs 装） |
| `@deepseek-ai/dsh-client-ui-layout` | `0.4.0-rc.1` | `main` 槽与 `ctx.layout.selectPanel` 类型 | npmjs 有；npmmirror 缺；store 未缓存 |
| `@deepseek-ai/dsh-client-ui-sidebar` | `0.4.0-rc.1` | `sidebar.panellist` 槽类型 | npmjs 有；npmmirror 缺；store 未缓存 |
| `@deepseek-ai/dsh-client-ui-sidebar-right` | `0.4.0-rc.1` | `sidebar.right.pane.tab` 槽与右侧栏服务类型 | npmjs 与 npmmirror 均有 |
| `@deepseek-ai/dsh-client-ui-react` | `0.4.0-rc.1` | 宿主 React 模块提供者（runtime 依赖，不直接 import） | npmjs 有；npmmirror 有 |
| `@deepseek-ai/dsh-client-ui-theme` | `0.4.0-rc.1` | 主题 token 与 `useTheme`（仅消费变量） | npmjs 有；npmmirror 缺；store 已缓存 |
| `@deepseek-ai/dsh-client-ui-responsive` | `0.4.0-rc.1` | 响应式标准 props（`useMobile`） | npmjs / npmmirror 均有 |
| `@blocknote/core` / `@blocknote/mantine` / `@blocknote/react` | `0.57.0` | 文档正文编辑器（v3 已验证选型） | npmjs 与 npmmirror 均有；store 已缓存 |
| `@mantine/core` / `@mantine/hooks` | `8.3.11` | BlockNote Mantine 视图 | 同上；store 已缓存 |
| `@deepseek-ai/cordis` | `~4.3.0`（peer） | 宿主同一份，不打包第二份 | DSH 宿主自带（package-lock 记录 4.3.0 的 npmjs tarball） |
| `@deepseek-ai/dsh-typert-protocol` / 宿主 CLI | `0.4.0-rc.1` | 宿主运行时 | 已在 `/tmp/dsh-bots-rc1-cli/node_modules`（宿主 CLI 依赖 `@deepseek-ai/dsh` `^0.4.0-rc.1`） |

- 可装性判断：所有 DSH client `0.4.0-rc.1` 包在 `https://registry.npmjs.org` 均可解析；本机默认 registry 为 `https://registry.npmmirror.com` 且部分包缺失该版本，安装时需在命令级指定 `--registry=https://registry.npmjs.org` 或写入项目 `.npmrc`（只读调研，不实际安装）。本机 pnpm store v10 已缓存 `ui-primitives` / `ui-slots` / `ui-theme` / React 19.3.1，可离线解析一部分。
- 依赖声明规则（对齐 DSH client 包）：浏览器第三方包与类型边只进 `devDependencies`；`react` 为 `peerDependencies`（`^19.3.1`）+ `devDependencies`（19.3.1）；`dsh.client.inject` 列出 `@deepseek-ai/dsh-client-ui-slots`、`@deepseek-ai/dsh-client-ui-layout`、`@deepseek-ai/dsh-client-locale`、`@deepseek-ai/dsh-client-ui-sidebar`、`@deepseek-ai/dsh-client-ui-sidebar-right`、`@deepseek-ai/dsh-client-ui-primitives`、`@deepseek-ai/dsh-client-ui-react`（信息性激活顺序）；`@deepseek-ai/*` 在构建时统一外部化，不打包第二份。
- 构建与打包缺口：本仓尚无客户端打包脚本与 `tsdown`/`build-client` 配置；M3a 需补 `packages/client/ui-matter/scripts/build-client.mjs`（esbuild 0.28.2 已在根 devDependencies）与 `lib/client.js` 输出（v3 `scripts/build-client-bundle.mjs` 的等价物），否则 DSH Web 宿主只服务构建产物而读不到源码。

## 12. 交付物

| 项 | 路径 / 内容 |
|---|---|
| 包 | `packages/client/ui-matter`（`@matter/ui-matter`）：新增 React 视图、路由、槽位、locale、构建脚本；`package.json` 更新依赖与 `dsh.client` 字段 |
| contract / domain | `src/client/contract/index.ts`（补文档块与视图类型）；`src/client/domain/view-state.ts`、`document-views.ts`、`decision-views.ts`（扩展）、`views.ts`（扩展） |
| apply | `src/client/apply/index.ts`（槽位注册 + locale 注册）、`src/client/apply/routes.json`（两条路由）、`src/client/apply/views/`（`MatterMainPage`、`ViewToolbar`、`FilterPanel`、`DisplayPanel`、`ListView`、`TableView`、`BoardView`、`DocumentDetailPage`、`DetailAside`、`EvidencePanel`、`DecisionPanel`、`DecisionCard`、`SelectMenu`、`Popover` 等）与对应 `.module.css`、`locale.ts` |
| 内核与宿主 | `packages/item/item/src/capabilities.ts` 追加 `document` capability（第 8 个内置）及测试；`packages/api/item-controller` 无需新增 Remote 方法/错误码（复用 `create` / `get` / `list` / `update` / `setFields` / `answer` / `events`） |
| 测试 | `packages/client/ui-matter/tests/` 新增 `view-state.spec.ts`、`document-views.spec.ts`、组件 `.spec.tsx`（jsdom 环境 pragma）；`packages/item/item/tests/` 补 `document` capability 测试 |
| 验证脚本与证据 | `default-workspace/verification/M3a/run-m3a.mjs`（隔离宿主 + 浏览器驱动 + 录制）与 `README.md`、`record.json`、`host-log.txt`、`gates.txt`、GIF（按 `.agents/skills/record-browser-gif/SKILL.md` 编码） |
| 文档 | 本规格；`docs/architecture.md` 文档地图已链接；若追加 `document` capability 语义，同步 `docs/subsystems/item.md`；`docs/cookbook/stage-verification.md` M3a 小节已有验收步骤（如需细化另开 PR） |

## 13. 已定决策

| # | 决策 | 决定 |
|---|---|---|
| Q1 | 视觉参照 | 列表与详情布局、几何与 token 用法以 v3 UI 为参照；颜色 / 圆角 / 字号优先消费 DSH `--dsw-*` 变量，不引入新设计系统 |
| Q2 | 设计稿形态 | 只写本规格的线框与 token 表，不做独立设计稿文件 |
| Q3 | 三视图范围 | M3a 做列表 / 表格 / 看板三视图；进度 / 日历 / 卡片 / 地图归 M3b，且需依赖关系、时间字段与 geo 能力就位 |
| Q4 | 文档详情范围 | 标题区 + BlockNote 正文（沿用 `@blocknote/*` 0.57.0 + `@mantine/*` 8.3.11）+ 嵌入 Item 视图块 + 右栏页签（验收 / 证据 / 决策）；不做自研编辑器、评论、权限 |
| Q5 | 决策队列卡 | 最小实现：一张卡、选项、推荐、一句回答、Enter / Escape、pending 锁、可选「记住我的选择」（仅 approval、只写本地） |
| Q6 | 组件归属 | 全部呈现层组件放在 `packages/client/ui-matter` 的 apply 层；DSH 没有的表格 / 看板 / 详情页签 / 选择器基于 `ui-primitives` 自写；不 fork DSH |
| Q7 | 数据通道 | 复用 M2a `ItemClient` / `createRemoteItemClient` / `CapabilityDescriptor` 与 M2b `answer` / `events`；不新增 RPC 与错误码 |
| Q8 | 文档正文存储 | 新增内置 `document` capability（`blocks: string`，序列化 BlockNote 块树，含 `matterItemView` 嵌入块），经 `setFields` 保存；不新增文档 controller |
| Q9 | 依赖版本 | `react` / `react-dom` `19.3.1`，DSH client 包统一 `0.4.0-rc.1`，`@blocknote/*` `0.57.0`，`@mantine/*` `8.3.11`；从 npmjs 或本地 pnpm store 安装，不将浏览器依赖放进 `dependencies` |
| Q10 | 路由与槽位 | 路由表 `items` / `items-detail` 两条；主区注册到 `main` 键 `matter-items`；入口注册 `sidebar.panellist`；辅助页签注册 `sidebar.right.pane.tab`；不 fork `ui-sidebar` |
| Q11 | 验证与证据 | 客户端门禁 + 投影 / 组件单测 + 隔离宿主浏览器验证 + `record-browser-gif` 录屏 GIF，证据归档 `default-workspace/verification/M3a/` |

## Dev Note

本节非权威。本规格基于 2026-12-31 的只读调研写成：v3 列表 / 详情组件与 CSS（`~/projects/matter-v3/packages/client/ui-matter/src/client/`）、DSH 0.4.0 源码与 `0.4.0-rc.1` 安装树（`ui-primitives`、`ui-slots`、`ui-layout`、`ui-sidebar`、`ui-sidebar-right`、`ui-theme`、`ui-approval`、`locale`）、以及本仓 M2a / M2b 规格与实现。取舍：以 v3 的已验证几何为 90% 视觉锚点，把 10% 留给 DSH 语义 token 与 `ui-primitives`（例如选择器用 `Button + Menu`，popover 用 `MenuSurface` 材质，状态点用 `StateDot`）；依赖全部作为 devDependencies / peer 由宿主模块表提供，避免打包第二份 React 与主题。文档正文需要持久化能力，故在 `@matter/item` 追加最小的 `document` capability，而不是在客户端另建存储或新增 Remote 方法。构建脚本、`tsconfig` 与浏览器录制步骤在实现 PR 中落地，本规格只固定接口、几何与门禁。
