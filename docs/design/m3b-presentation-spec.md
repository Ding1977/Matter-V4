# M3b · 呈现层（进度 / 日历 / 卡片 / 地图 + 前置能力）· 技术规格

- 状态：设计稿（M3b 规格；四视图、新 capability 与内核约束扩展未实现）
- 日期：2027-01-01
- 基线：matter-v4 `main`（2027-01-01，M3a 合并后）；视觉参照 `~/projects/matter-v3/packages/client/ui-matter/src/client/`（`views/TimelineView.tsx`、`timeline-model.ts`、`views/timeline-view.module.css`）；DSH client `0.4.0-rc.1`
- 依据：[产品规划](product-plan.md) §6、[前端规划](frontend-plan.md) §4、[M3a 技术规格](m3a-presentation-spec.md)、[Item 内核规格](item-kernel-spec.md) §3.2、§3.3、§6、§12、[阶段真机验证](../cookbook/stage-verification.md) M3b 小节；DSH `ui-primitives` 0.4.0-rc.1 组件目录（`/tmp/dsh-bots-rc1-cli/node_modules/@deepseek-ai/dsh-client-ui-primitives`）
- 标注约定：「已定」= 本规格拍板的决定；全部决策见 §13。

## 1. 状态、依据与基线

| 项 | 值 |
|---|---|
| 状态 | 设计稿（M3b 规格；进度 / 日历 / 卡片 / 地图四视图、`dependency` / `geo` / `schedule` 能力、FieldDef 范围约束归 M3b 实现） |
| 日期 | 2027-01-01 |
| 代码基线 | `main`（2027-01-01，M3a 合并后）；`@matter/ui-matter` 已有三视图（List / Table / Board）、文档详情、决策卡与 `MatterViewKind = 'list' \| 'table' \| 'board'`；`@matter/item` 有 8 个内置 capability（children / cycle / phase / milestone / acceptance / progress / decision / document）与 `FieldDef = { type, required?, enum?, ref?, default? }` |
| 视觉参照 | v3 进度 / 时间轴（`TimelineView`、`timeline-model` 的 civil-day 像素画布、头列 190px、行高 40px、条高 20px、里程碑菱形 8px、今天线、未排期抽屉与缩放）；日历 / 卡片 / 地图在 v3 无实现，按 M3a 几何与 DSH token 新建 |
| 依赖现状 | 四视图与地图不新增第三方依赖；DSH `ui-primitives` 0.4.0-rc.1 无日历、地图、甘特、时间轴组件（组件清单已核对） |
| 调研结论 | 地图瓦片服务器在本机 8 秒超时不可达，隔离宿主与离线场景无网络；地图库（leaflet / maplibre 等）可装但依赖在线瓦片与样式，不采用；地图自写正交投影 SVG + 离线内嵌轮廓 |
| 依据 | [产品规划](product-plan.md) §6（M3b 行）；[前端规划](frontend-plan.md) §4（视图分批与依赖能力）；[M3a 技术规格](m3a-presentation-spec.md) §4、§6–§9；[Item 内核规格](item-kernel-spec.md) §3.2、§3.3、§6；[阶段真机验证](../cookbook/stage-verification.md) M3b 小节 |

## 2. 结论摘要

M3b 在 `@matter/ui-matter` 的同一主区补齐剩余四种视图：进度（甘特 + 依赖）、日历（月历）、卡片（网格）与地图（经纬度投影），使同一批 Item 可切换全部七种视图（`list / table / board / progress / calendar / card / map`）。视图切换只换客户端投影，不重新取数、不新增路由与 RPC。

前置能力新增三个内置 capability：`dependency`（`blockedBy: string[]`，单方向依赖）、`geo`（`lat` / `lng` number 与 `label` string）、`schedule`（`start` / `end` date，Item 自身计划时间段）；内置 capability 由 8 个增至 11 个，沿用全部无必填、无 derive、version 1。内核 `FieldDef` 增加可选 `min` / `max`（仅 `number` 生效），`geo` 声明纬度 -90..90、经度 -180..180，越界拒绝 `item/field-invalid`。依赖成环、悬空引用、`end < start` 不进内核错误码，由 domain 纯 TS 投影检测并在视图告警。

地图不引入第三方地图库、不请求在线瓦片：领域层 `map-views.ts` 做等距圆柱投影，`MapView` 用 SVG 画经纬网格、内嵌简化世界轮廓与坐标点（含聚合、缩放、平移），离线可用；无坐标 Item 归入「未定位」区。日历与甘特自写（参考 v3 `timeline-model.ts` 的 UTC civil-day 数学，不移植 v3 代码）。

## 3. 范围与边界

| 维度 | 本规格覆盖 | 不在本规格 | 权威出处 |
|---|---|---|---|
| 视图 | 进度（甘特 + 依赖箭头）、日历（月历）、卡片（网格）、地图（经纬度点）；四视图共用搜索 / 筛选 / 排序后的同一批 Item，空态 / 加载 / 错误态 | 列表 / 表格 / 看板（M3a 已交付）；保存视图与分享、导出、快照 | [产品规划](product-plan.md) §6；[前端规划](frontend-plan.md) §4 |
| 能力 | 新增内置 `dependency`、`geo`、`schedule`；`FieldDef` 可选 `min` / `max` | 通用跨字段校验、依赖环内核校验、新错误码、新 RPC、controller 业务方法 | [Item 内核规格](item-kernel-spec.md) §3.2、§6 |
| 地图 | 纯 SVG 等距圆柱投影、内嵌离线世界轮廓、点聚合、缩放 / 平移 / 重置、未定位列表 | 在线瓦片、MapLibre / Leaflet / Mapbox、地理编码、路线、热力图、地图底图切换 | [前端规划](frontend-plan.md) §4 |
| 时间 | `schedule.start/end` 优先，回退 `cycle` / `phase` 起止与 `milestone.targetDate`；UTC civil-day；今天线；未排期区 | 拖拽改期、时间轴列自定义、周视图 / 日程时区切换、重复日程、日历订阅 | [M3a 技术规格](m3a-presentation-spec.md) §3、§8 |
| 卡片 | 网格卡片：标题、编号、状态、受 `properties` 控制的属性、进度 / 排期 / 阻塞摘要 | 封面图、自定义卡片模板、拖拽排序、批量操作 | [前端规划](frontend-plan.md) §4 |
| 文档嵌入 | `matterItemView` 的 `view` 跟随 `MatterViewKind` 扩为七种只读投影，旧块保持兼容 | 嵌块编辑交互（只读）、嵌块内拖拽 | [M3a 技术规格](m3a-presentation-spec.md) §8 |
| 呈现底座 | 复用 DSH `main` 槽、M3a 的组件与样式约定、`ui-primitives` | 自建 Web 壳、fork DSH、第二套设计系统、第三方组件库 | [前端规划](frontend-plan.md) §0、§2 |

**边界规则**：四视图是同一查询结果（`list(query)`）的客户端投影；切视图不重新取数，排序 / 筛选优先下推为 `ItemQuery`，客户端只做展示态投影（`toProgressViewModel` / `toCalendarViewModel` / `toCardViewModel` / `toMapViewModel`）；客户端不计算内核派生值（进度视图按 Item 真实 `status` 着色并展示 `parentId` 子项，不请求 `include` 派生）。无日期 / 无坐标 Item 留在各自「未排期 / 未定位」区，不静默丢弃。视图专用空态只在 Item 非空但缺少该视图所需字段时出现，复用 `StateBox` 的几何。

## 4. 前置能力

### 4.1 新增内置 capability

| id | label | 字段 | FieldDef | dependsOn | derive | version | 语义 |
|---|---|---|---|---|---|---|---|
| `dependency` | 依赖关系 | `blockedBy` | `{ type: 'string[]' }` | — | — | 1 | 该 Item 被哪些 Item 阻塞；元素为 Item id，单方向 |
| `geo` | 位置 | `lat`、`lng`、`label` | `lat: { type: 'number', min: -90, max: 90 }`；`lng: { type: 'number', min: -180, max: 180 }`；`label: { type: 'string' }` | — | — | 1 | 经纬度坐标与可选展示名 |
| `schedule` | 排期 | `start`、`end` | `start: { type: 'date' }`、`end: { type: 'date' }` | — | — | 1 | Item 自身的计划起止（任意 Item 可挂，与 `cycle` 的项目时间盒区分） |

- `BUILTIN_CAPABILITIES` 追加为第 9 / 10 / 11 个（顺序：children、cycle、phase、milestone、acceptance、progress、decision、document、dependency、geo、schedule）；三者全部无 `required`、无 `derive`、无 `dependsOn`、`version: 1`（沿用 Q8 全部无必填、允许先挂后填）。
- `blockedBy` 只存被阻塞方向；「我阻塞谁」由投影遍历全部 Item 反转，避免双向字段不一致。元素为 Item id 字符串，内核不校验目标存在性（与 `ref` 字段现状一致）；悬空引用由投影计数并在视图提示（§4.3）。
- `lat` / `lng` 用分开的 `number` 而非 `object`，使 `where` / `orderBy` 可直接用 `geo.lat` / `geo.lng` 过滤与排序，并让 descriptor 的 `min` / `max` 驱动客户端输入范围校验。
- `schedule` 与既有时间字段并存：`cycle` 表达项目形状的时间盒、`phase` 表达阶段、`milestone.targetDate` 表达里程碑时间点；`schedule` 是任意 Item 的自身计划起止，日历与进度投影按 §8.3 回退优先级取值。
- 远程与 mock 同步：`CapabilityDescriptor` 过远程由 controller `descriptorOf` / `fieldOf` 投影，`fieldOf` 需补透传 `min` / `max`（`dto.ts` 的 `FieldDef` 是 `Omit<KernelFieldDef, 'default'>`，类型自动带上）；`mock-client` 的 `DEFAULT_CAPABILITIES` 同步 11 个并补依赖 / 坐标 / 排期种子项。不新增 Remote 方法、RPC 或错误码。

### 4.2 FieldDef 范围约束

- `FieldDef` 新增可选 `min?: number`、`max?: number`，仅对 `type: 'number'` 生效（闭区间，`min <= value <= max`）；其他字段类型携带 `min` / `max`、非有限数或 `min > max` 在能力注册时拒绝 `capability/invalid`，值校验只对 `number` 应用闭区间。
- `validate.ts` 的 `number` 分支套用 `z.number().min(def.min)` / `.max(def.max)`；越界拒绝 `item/field-invalid`（`details` 为 `{ capabilityId, field, reason }`，`reason` 取 zod 文案）。越界不裁剪、不写库。
- 同步范围（实现 PR 内）：`packages/item/item/src/types.ts`、`validate.ts`、`tests/`；`packages/api/item-controller/src/remote.ts` 的 `fieldOf` 与契约重新生成；`docs/design/item-kernel-spec.md` §3.2 / §6 与 `docs/subsystems/item.md` 类型定义与语义（并在同一 PR 调整相应字数上限）；`packages/item/item/README.md` 的内置 capability 列表。
- 不新增 FieldDef 类型、不改 `version` 语义：`geo` 首个声明 `min` / `max`，其他既有 capability 字段不受影响。

### 4.3 依赖环与引用校验边界

- **依赖环**：由 domain 投影（`buildDependencyGraph`，DFS 三色）检测并在进度视图告警——环节点带警示徽标，环边用 `--dsw-alias-state-error-primary` 虚线，工具栏显示本地化「依赖成环」提示；不阻止写入、不新增内核错误码。内核只对 `parentId` 结构树做 `item/cycle` 校验；依赖是 capability 字段，内核没有跨 Item 字段校验先例。
- **悬空引用**：`blockedBy` 指向不存在的 Item 时投影忽略该边并计入 `missingRefs`，进度视图提示缺失条数；不写错误、不阻塞其他边。
- **`end < start`**：内核不做跨字段校验；进度与日历投影把区间归一为 `[start, start]` 单日并标记 `invalidRange`，视图显示告警点（不丢 Item）。
- **`geo` 缺分量**：只有 `lat` 或只有 `lng` 视为未定位（不进地图点集）；两个都缺同属未定位。范围越界由内核 `min` / `max` 在写入时拒绝，投影仍对历史非法值做 `-90..90 / -180..180` 夹取（防御性，不报错）。

## 5. 视觉基线

### 5.1 Token 沿用与视图专用映射

沿用 [M3a 技术规格](m3a-presentation-spec.md) §4.1 的 token 表（不复制第二份）；流动性表面优先 `--dsw-alias-*` 与 `--dsh-*`，不写字面色值。M3b 视图专用映射：

| 类别 | 用途 | 值 / 变量 | 说明 |
|---|---|---|---|
| 进度 | 条底色按状态 | `open`：`--dsw-alias-bg-layer-2` + 0.5px `--dsw-alias-border-l2` + 次色字；`in_progress`：`--dsw-alias-state-business-primary` + `--dsw-alias-label-primary-foreground`；`done`：`--dsw-alias-state-success-primary` + 前景；`canceled`：透明底 + `--dsw-alias-border-l2` + 三级字、opacity 0.75 | 与 v3 `bar[data-tone]` 对应；状态不能只靠颜色（条内文字含标题，行头有状态点） |
| 进度 | 今天线 / 网格线 / 里程碑 | 今天线 1px `--dsw-alias-state-business-primary`；网格线 1px `--dsw-alias-border-l1`、opacity 0.45；里程碑菱形填充按状态（`done` `--dsw-alias-state-success-primary`、逾期 `--dsw-alias-state-error-primary`、其余 `--dsw-alias-label-secondary`），外描边 `--dsw-alias-bg-base` | 照搬 v3 语义 |
| 进度 | 依赖边 | 正常边 `--dsw-alias-border-l3`；环 / 悬空边 `--dsw-alias-state-error-primary` 虚线 | SVG `stroke` 用 CSS 变量 |
| 日历 | 格线与今日 | 格线 0.5px `--dsw-alias-border-l1`；今日格描边与日期圆点 `--dsw-alias-state-business-primary`；非本月文字 `--dsw-alias-label-caption`；周末列头次色 | 今日格另带本地化 `aria-current="date"`，不只靠颜色 |
| 日历 | Item chip | 凸起底 `--dsw-alias-bg-layer-2` + 0.5px `--dsw-alias-border-l2`；状态点用 `StateDot` 语义色；hover `--dsw-alias-interactive-bg-hover` | 黑色文字次色/主色，标题截断 |
| 地图 | 底图与网格 | 画布底 `--dsw-alias-bg-layer-1`；陆地填充 `--dsw-alias-bg-layer-2`、描边 `--dsw-alias-border-l2`；经纬网格 0.5px `--dsw-alias-border-l1` | 离线内嵌轮廓，无图片请求 |
| 地图 | 点 / 簇 | 点填充按状态（`open` `--dsw-alias-label-tertiary`、`in_progress` `--dsw-alias-state-business-primary`、`done` `--dsw-alias-state-success-primary`、`canceled` 三级字），描边 2px `--dsw-alias-bg-base`；选中点 14px；簇底 `--dsw-alias-bg-layer-3` + 0.5px `--dsw-alias-border-l2` | 点附本地化 `aria-label` 与标题 tooltip |
| 卡片 | 卡片本体 | 同看板卡：底 `--dsw-alias-bg-layer-1`、0.5px `--dsw-alias-border-l2`、hover `--dsw-alias-border-l3`、圆角 `--dsw-radius-md` | 复用看板卡几何 |
| 空态 | 视图专用空态 | 文案 13px 次色；告警徽标用 `--dsw-alias-state-warn-primary` / `--dsw-alias-state-warn-tertiary` | 复用 M3a `StateBox` |

### 5.2 几何与间距（组件私有 CSS Module 常量）

| 区域 | 值 | 对照 |
|---|---|---|
| 视图页签 | 7 段 `SegmentedTabs` 高 34px、padding 0 12px、轨道 padding 4px；容器 ≤640px 时页签条横向滚动、每段 `white-space: nowrap` 不压缩、滚动条隐藏 | M3a §4.2；7 段在 390px 不溢出成多行 |
| 进度 | 头列宽 190px（容器 ≤720px 140px、≤480px 120px）；行高 40px（`pointer: coarse` 44px）；比例尺行高 44px；条高 20px（coarse 22px）、圆角 6px（同日 999px）、最小宽 20px；里程碑菱形 8px 旋转 45°；未排期区行高 30px；缩放 / 今天按钮 24×24（coarse 36）；工具栏控件高 28px；画布外框 0.5px `--dsw-alias-border-l1`、圆角 12px、横向裁切 | v3 `timeline-view.module.css` 与 `timeline-model.ts` |
| 日历 | 7 列月历：列头高 28px（12px/16px 次色）、日格 min-height 112px、格 padding 6px、格线 0.5px、日期数字 12px/16px、chip 高 22px、圆角 8px、padding 0 6px、12px/18px、每格最多 3 条 chip + `+N`（12px 三级色）；工具栏上/下月/今天按钮 28×28、月份标题 15px/24px 500；容器 ≤640px 切按日列表：日期头高 34px 底 `--dsw-alias-bg-layer-1`、行高 40px、chip 高 24px | 新建；与 M3a 列表 / 工具栏几何一致 |
| 卡片 | 网格 `repeat(auto-fill, minmax(220px, 1fr))`、gap 12px、padding 4px inset 8px；卡片 padding 10px 12px、gap 8px、圆角 12px、0.5px `-l2`、底 `-l1`；标题 13.5px/1.45、属性行 12px/16px 次色、编号 12px 三级色；容器 ≤480px 单列 | 照搬 M3a `BoardView` 卡片 |
| 地图 | 画布高度 `clamp(320px, 56vh, 560px)`、圆角 12px、0.5px `-l1`、横向裁切；点 10px（选中 14px）、标签 11px/14px；簇 24px 圆、12px 字；缩放 / 重置按钮 28×28、叠放右上角 gap 4px；未定位列表在画布下方：行高 32px、gap 4px、底 `-l1` 圆角 8px；容器 ≤480px 画布高 320px、按钮 36px（coarse） | 新建；token 与 M3a 一致 |
| 三态与提示 | 加载骨架：进度为行骨架（40px 轴）、日历为 6×7 格骨架、卡片为 3 列卡片骨架、地图为画布底块 + 脉冲 1.4s（reduced-motion 静止）；空 / 错沿用 `StateBox`；告警条 padding 6px 12px、12px/18px、0.5px `--dsw-alias-border-l1`、圆角 8px | M3a §4.2 三态 |
| 图标尺寸 | 视图专用图标 14–16px；日历导航 14px；地图点 10px / 簇 24px；状态点 8px | M3a §4.2 |

### 5.3 与 v3 的对照

| 项 | v3 做法 | M3b 采用 | 调整说明 |
|---|---|---|---|
| 进度 / 时间轴 | `TimelineView`：固定头列 + 无限平移可缩放 civil-day 画布、条 / 里程碑 / 今天线 / 未排期抽屉 / 拖拽改期 / 列设置 | 照搬头列、行高、条、里程碑、今天线、缩放、未排期区与 `timeline-model` 的 civil-day / 像素几何；新增依赖箭头层与环告警 | 去掉拖拽改期、时间轴列自定义与参考带（M3b 只读呈现）；不移植 v3 代码，按同一几何重写纯 TS 模型 |
| 日历 | 无独立日历视图（仅有 `DatePicker` 与 locale 的日历键） | 新建月历 + 窄容器按日列表 | 无 v3 参照，按 M3a 列表 / 工具栏几何新建 |
| 卡片 | 无（看板卡与列表行） | 新建网格卡片，卡片本体复用看板卡几何 | 属性受 `viewState.properties` 控制，最多显示前 6 个非标题 / 状态属性 |
| 地图 | 无 | 新建 SVG 地图，离线轮廓 + 等距圆柱投影 + 聚合 | 不引入地图库与在线瓦片 |

## 6. 线框

### 6.1 进度视图（甘特 + 依赖）

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│  [列表] [表格] [看板] [进度] [日历] [卡片] [地图]                             │  ← 7 段页签
├──────────────────────────────────────────────────────────────────────────────┤
│  12 项   [筛选 ·1] [显示·] [新建]                                             │
├──────────────────────────────────────────────────────────────────────────────┤
│  2027-01-01 ─ 02-28      [−] [1月 ▾] [+]   [今天]    ⚠ 1 处依赖成环          │  ← 工具栏 + 缩放
│ ┌──────────────────────┬──────────────────────────────────────────────────┐  │
│ │ 任务                 │ 1月           2月                                │  │  ← 比例尺行 44px
│ │                      │ 1  8  15  22  29  5  12  19  26                 │  │
│ ├──────────────────────┼──────────────────────────────────────────────────┤  │
│ │ ● ITM-12 接入 SSE    │        ████████████████░░░░                      │  │  ← 条 20px + 进度
│ │ ● ITM-11 决策队列    │             ╲____________▕                      │  │  ← 依赖边（折线）
│ │ ● ITM-10 设计三视图  │  ████████  ╲____                                │  │
│ │ ◆ ITM-08 里程碑      │                        ◆                        │  │  ← 里程碑菱形 8px
│ │ ─ 未排期 (2) ─       │  ITM-14 补齐文档  · ITM-15 地图选点             │  │  ← 未排期区
│ └──────────────────────┴──────────────────────────────────────────────────┘  │
│  今天线（1px 业务主色）竖穿画布；条可按父 Item 缩进子项（子项按真实状态着色）    │
└──────────────────────────────────────────────────────────────────────────────┘
```

### 6.2 日历视图（月历；窄容器按日列表）

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│  ‹  2027 年 1 月  ›   [今天]          [筛选 ·0] [显示·] [新建]               │  ← 月份 15/24/500
├──────────────────────────────────────────────────────────────────────────────┤
│  周一      周二      周三      周四      周五      周六      周日            │  ← 列头 28px
├─────────┬─────────┬─────────┬─────────┬─────────┬─────────┬─────────────────┤
│ 28      │ 29      │ 30      │ 31      │ 1 ●     │ 2       │ 3               │  ← 日格 112px
│         │         │ ITM-10  │         │ ITM-12  │         │                 │
│         │         │         │         │ ITM-08◆ │         │                 │
├─────────┼─────────┼─────────┼─────────┼─────────┼─────────┼─────────────────┤
│ 4       │ 5       │ 6       │ 7       │ 8       │ 9       │ 10              │
│         │ ITM-11  │ (+2)    │         │         │         │                 │
└─────────┴─────────┴─────────┴─────────┴─────────┴─────────┴─────────────────┘
  每格最多 3 条 chip（22px），余数显示 "+N"，点击展开当日 popover 列表
  未排期（无任何日期字段）：[ITM-14 补齐文档] [ITM-15 地图选点]

  ≤640px 容器：改为按日列表
  ┌──────────────────────────────────────────────┐
  │ 1月1日 周五  (2)                              │  ← 日期头 34px
  │ ● ITM-12 接入 SSE            ● 进行中         │  ← 行 40px
  │ ◆ ITM-08 M1 里程碑                            │
  └──────────────────────────────────────────────┘
```

### 6.3 卡片视图

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│  ▸ 进行中 (2)                                                                │  ← 可选分组头 34px
│  ┌─────────────────────┐ ┌─────────────────────┐ ┌─────────────────────┐    │
│  │ 接入远程契约的 SSE   │ │ 补齐决策队列回答规则 │ │ 设计三视图           │    │  ← 卡 10×12
│  │ 排期 01-05 → 01-20   │ │ 排期 01-08 → 01-18   │ │ 里程碑 01-15         │    │  ← 属性 12/16
│  │ ITM-12     ● 进行中  │ │ ITM-11     ● 进行中  │ │ ITM-10     ○ 待办    │    │
│  └─────────────────────┘ └─────────────────────┘ └─────────────────────┘    │
│  网格 auto-fill minmax(220px, 1fr)，gap 12px；≤480px 单列                     │
└──────────────────────────────────────────────────────────────────────────────┘
```

### 6.4 地图视图

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│  ┌────────────────────────────────────────────────────────────────────────┐  │
│  │                                              [＋] [－] [适配]           │  │  ← 28×28 叠放
│  │      ·  ┌──────────┐        ·                                          │  │
│  │  ·      │ 简化陆地  │   ◉(3)   ·                 ·                    │  │  ← 簇 24px
│  │         └──────────┘                          ● ITM-12                │  │
│  │            ● ITM-10              ·    ● ITM-11 (选中 14px)             │  │
│  │  经纬网格 0.5px；点 10px 状态色 + 2px 底色描边；拖拽平移 / 滚轮缩放      │  │
│  └────────────────────────────────────────────────────────────────────────┘  │
│  未定位 (2)：[ITM-14 补齐文档] [ITM-15 地图选点]                              │  ← 未定位列表
└──────────────────────────────────────────────────────────────────────────────┘
```

### 6.5 空态 / 加载 / 错误

```text
加载（各视图骨架：进度行骨架 40px / 日历 6×7 格 / 卡片 3 列 / 地图画布块，脉冲 1.4s）
错误（居中 + Retry 28px；沿用 StateBox）
视图专用空态（Item 非空但无该视图所需数据，居中 13px 次色 + 引导）
┌──────────────────────────────────────────────────────────────┐
│  [进度图标]                                                   │
│  还没有可排期的条目                                           │
│  给条目挂上 schedule（或 cycle / phase / milestone）后在此显示 │
└──────────────────────────────────────────────────────────────┘
  日历：「还没有带日期的条目」 + 未排期数量
  卡片：不出现专用空态（空 Item 走通用空态）
  地图：「还没有带坐标的条目」 + 未定位列表（挂 geo 并填 lat / lng）
```

## 7. 组件结构

组件树（新增组件位于 `packages/client/ui-matter/src/client/apply/views/`，CSS Modules 同目录）：

```text
MatterMainPage                         ← 现有；viewTabs 扩展为 7 段；renderBody 按 view 分发
├─ ViewToolbar                         ← 现有（计数 / 搜索 / 筛选 / 显示 / 密度 / 新建）
├─ ProgressView                        ← 新增；头列 + 时间画布 + 依赖层 + 缩放/今天
│  ├─ TimelineScale                    ← 比例尺（月 / 周 / 日刻度，按可见窗口生成）
│  ├─ TimelineRow                      ← 行头（状态点 + 标题 + 子项缩进）与轨道
│  │  ├─ TimelineBar                   ← 绝对定位条（状态色 / 同日胶囊 / 最小宽）
│  │  └─ MilestoneMarker               ← 8px 菱形
│  ├─ DependencyOverlay                ← SVG 折线箭头；环 / 悬空虚线
│  └─ UnscheduledRail                  ← 未排期区行
├─ CalendarView                        ← 新增；月份导航 + 月历 / 窄容器按日列表
│  ├─ CalendarToolbar                  ← 上/下月、今天（Button icon sm + Tooltip）
│  ├─ CalendarGrid → DayCell           ← 7×N 格；日期数字 + chip + "+N"
│  │  └─ CalendarChip                  ← 单条 Item chip（状态点 + 标题）
│  └─ DayAgenda                        ← ≤640px 按日列表
├─ CardView                            ← 新增；可选分组头 + 网格
│  └─ CardGrid → ItemCard              ← 原生 button 卡片
├─ MapView                             ← 新增；SVG 画布 + 未定位列表
│  ├─ MapCanvas (svg)                  ← 世界轮廓 + 经纬网格 + 点/簇
│  │  ├─ MapPoint                      ← 可聚焦 button（或 foreignObject 内 button）与标签
│  │  └─ MapCluster                    ← 24px 簇
│  └─ UnlocatedList                    ← 未定位行
└─ StateBox                            ← 现有；加载 / 空 / 错误（含视图专用空态文案）
```

- `ui-primitives` 映射：`Button`（primary / ghost / outline，sm 28）、`Tooltip`、`Tag`、`StateDot`、`SegmentedTabs`（页签）、`SegmentedControl`（日历月历 / 按日列表切换如需要）、`Popover`（现有自写容器包 `MenuSurface`）、`FailureNotice`（错误）。四视图本体与时间轴 / 日历 / 地图画布为自写组件；DSH 0.4.0-rc.1 无日历、地图、甘特、时间轴组件，不引入第三方组件库。
- 自写边界：`ProgressView` / `CalendarView` / `CardView` / `MapView` 及其子组件仅消费 props（`items`、`descriptors`、`viewState`、`t`、回调）；不把 `ctx` 或 React Context 传进视图；纯几何与投影全部落在 domain（§8.3），组件只做渲染与交互状态。
- 分发与嵌入：`MatterMainPage` 的 `renderBody` 按 `viewState.view` 分发七种视图；`EmbeddedItemView` 与 `document-editor-blocks.ts` 的 `EMBEDDED_VIEW_KINDS` 同步改为 `ITEM_VIEW_KINDS`（七种只读投影，复用同一组组件；窄嵌块容器下日历走按日列表、卡片单列、地图固定 320px 高）。

## 8. 数据

### 8.1 查询与视图状态

- 读取：复用 M3a 的 `MatterMainPage` 加载流程（`capabilities()` + `list(toItemQuery(viewState))`，SSE 增量同 M3a）；四视图消费 `filterViewItems` 与 `sortItems` 后的同一批 Item，不额外请求、不请求 `include` 派生。
- 视图枚举：`MatterViewKind` 扩为 `'list' \| 'table' \| 'board' \| 'progress' \| 'calendar' \| 'card' \| 'map'`；`ITEM_VIEW_KINDS` 按此顺序（`['list','table','board','progress','calendar','card','map']`）；`parseViewState` 已用 `oneOf(ITEM_VIEW_KINDS, parsed.view)` 兼容旧值，旧持久化状态仍落在 list / table / board。
- 局部状态：日历当前月、进度缩放与平移起点、地图视野 / 缩放 / 选中点由 `MatterMainPage` 的会话内 `useState` 持有（切视图保留，刷新回到默认：今天所在月、fit 数据范围、世界视野）；不写入 `MatterViewState` 与 `matter.view.v1`，避免持久化格式迁移。
- 写入：挂载与填字段复用 `client.attach` / `client.setFields`（如 `setFields(id, 'geo', { values: { lat, lng, label } })`、`setFields(id, 'dependency', { values: { blockedBy: ['ITM-10'] } })`、`setFields(id, 'schedule', { values: { start, end } })`），带 `actor` 与既有冲突处理；越界坐标由 `item/field-invalid` 路由到字段提示。
- 筛选 / 排序：新 capability 字段经 descriptor 自动进入 `buildFilterFields` 与 `toAvailableTableColumns`（`dependency.blockedBy` 走 `contains`；`geo.lat` / `geo.lng` / `schedule.start` / `schedule.end` 走数值 / 日期比较）。

### 8.2 视图投影输入与输出

新增 domain 纯 TS 模块（零 React / DOM 依赖，导出到 `domain/index.ts`）：

| 模块 | 主要函数 | 输入 | 输出（要点） |
|---|---|---|---|
| `timeline-model.ts` | `civilDay`、`isoDay`、`todayCivilDay`、`timelineBar`、`timelineMarker`、`buildTimelineTicks`、`fitTimelineRange`、`panTimeline`、`zoomTimeline` | ISO 日期 / 时间戳、像素 / 日、视口宽 | UTC civil-day 日号（无时区漂移）、条矩形 `{ left, width, sameDay }`、里程碑中心像素、按缩放生成的刻度带、平移 / 缩放后的视野；复用 v3 的 UTC 日号与连续像素 / 日模型（`TIMELINE_ZOOM_MIN/MAX`、最小条宽 20px） |
| `progress-views.ts` | `buildDependencyGraph`、`findDependencyCycles`、`toProgressViewModel` | Items、descriptors、`groupBy`、`compact` | `groups`（按 `groupBy` 或 `parentId` 子项缩进）、`rows`（`id/title/status/startDay/endDay/undated/invalidRange/milestones/deps`）、`edges`（`from/to`）、`cycles`（环上节点 / 边）、`missingRefs`、`range`（最早 / 最晚日号 + 缓冲）、`unscheduled` |
| `calendar-views.ts` | `toCalendarViewModel` | Items、`month: 'YYYY-MM'`、`weekStartsOn: 1` | `weeks`（每格 `{ day, inMonth, isToday, entries }`，每格最多 3 条 + `overflow`）、`undated`、`range`（查询月份边界的 `where` 下推建议，不强制） |
| `card-views.ts` | `toCardViewModel` | Items、descriptors、`properties`、可选 `groupBy` | `cards`（`id/title/status/fields[{ label, value }]`，属性最多前 6 个非标题 / 状态项；含排期、阻塞、里程碑摘要）、`groups`（可选） |
| `map-views.ts` | `projectGeo`、`clusterPoints`、`toMapViewModel` | Items、视口 `{ width, height, center, zoom }`、`selectedId` | `points`（`id/title/lat/lng/label/status/x/y`）、`clusters`（同像素阈值合并的计数与边界）、`unlocated`、`missingGeoFields`、`bounds`（自动适配） |

- 日期取值优先级（`item-dates.ts` 的 `readItemDates(item)`，日历与进度共用）：`schedule.start` / `schedule.end` 优先；缺 `schedule` 时回退 `cycle.start` / `cycle.end`，再回退 `phase.start` / `phase.end`；`milestone.targetDate` 作为里程碑点 / 单日点（无区间时按 `[targetDate, targetDate]` 放置）；无任何可用日期归入 `undated`。
- 依赖方向：`blockedBy` 读作「行 Item 被所列 Item 阻塞」；进度视图画 `blockedBy 目标 → 行 Item` 的边；`buildDependencyGraph` 同时产出反向邻接供卡片视图显示「阻塞 N 项 / 被 N 项阻塞」。
- 进度视图不产出派生完成比；条的填充只用 `status` 着色，子项按 `parentId` 缩进展示真实状态。

### 8.3 地图数据源

- 世界轮廓：`apply/views/map-world.ts` 内嵌简化陆地轮廓 path（公有领域低精度数据经抽稀，源码常量，体积预算 ≤ 64KB，随客户端包构建，不发网络请求）；轮廓缺失或解析失败时兜底只画经纬网格与点，不阻塞渲染。
- 投影：等距圆柱（equirectangular）——经度线性映射 x，纬度线性映射 y（`lat: 90 → 顶部`、`-90 → 底部`），视野 `{ center: { lat, lng }, zoom }`；`projectGeo` / `unprojectGeo` 对称，缩放范围 1–16×，默认自动 `fit` 到点集包围盒（含 15% 留白，最大不超过世界视野）。
- 交互与离线：点与簇可聚焦（`button` 语义）、Enter / Space 选中并打开详情；鼠标拖拽平移、滚轮缩放（`pointer: coarse` 用按钮）、`＋／－／适配` 按钮；无网络兜底已由离线轮廓与网格覆盖。不请求任何外部 tile、字体或 CDN 资源；CSP 与隔离宿主无需放行外网。

## 9. 约束

- i18n：新增 TSX 全部文案经 `t()`，不硬编码可见文本、`title`、`placeholder`、`aria-label`、`alt`（门禁 `client-ui-i18n`）；`locale.ts` 新增 `view.progress` / `view.calendar` / `view.card` / `view.map`、`progress.*`、`calendar.*`（含 7 个星期短名与月份格式）、`card.*`、`map.*`、`dependency.*`、`field.*` 补充，`locale/en.json` 与 `locale/zh.json` 键与占位符一致（`locale-metadata`、`locale-dictionaries`）；Item 标题、字段原值、坐标数字不翻译。
- CSS：全部 CSS Modules；顶层选择器必须限定到 class / id / attribute（门禁 `css-selectors`）；SVG 的 `fill` / `stroke` 只引用 `var(--dsw-*)` 或 `currentColor`；`:hover` 只在 `@media (hover: hover)` 下；`pointer: coarse` 下控件 ≥36px、文本输入字号 ≥16px；发丝线 0.5px；胶囊配 `corner-shape: round`；`prefers-reduced-motion` 下关闭脉冲、过渡与拖拽惯性。
- 主题：禁止硬编码 `data-theme`（门禁 `theme-attributes`）与 `body[data-ds-dark-theme]`；只消费 `--dsw-alias-*` / `--dsw-radius-*` / `--dsw-font-*` / `--dsh-*` 变量，不写字面色值；地图陆地、网格、点、日历 chip 在明暗主题下对比达标（按 `dsh-client-ui-ux` 最小检查）。
- 响应式与触控：最小视口 390 CSS px 无重叠、无整页横向滚动；断点用容器查询（`matter-main`）：`≤640px` 页签横向滚动 + 日历按日列表；`≤480px` 卡片单列、进度头列 120px、地图按钮 36px；`≤720px` 进度头列 140px；纯图标按钮带 `Tooltip` 与本地化 `aria-label`；宽表 / 甘特画布只在自身容器内横向滚动。
- 键盘与焦点：进度条、里程碑、日历 chip、卡片、地图点用原生 `button` 或明确 `tabIndex` + `onKeyDown`；甘特画布可聚焦，焦点在画布时 `←/→` 平移、`+`/`-` 缩放、`t` 跳到今天；日历日期格内 chip 按 Tab 顺序，方向键不作为强制项；地图点按 Tab 顺序并有本地化 `aria-label`（标题 + 坐标或簇计数）；焦点环用 `--dsw-focus-ring-width`；Escape 关闭当日 popover 并把焦点还给触发 chip；选中态用 `aria-pressed` / `aria-current`，不只靠颜色。
- 性能：进度时间轴只为可见窗口生成刻度与条（视野 ±160px 缓冲，参考 v3）；日历固定渲染 6 周 42 格；地图点按像素距离聚合（阈值约 16px），最多渲染可见点；四视图均用 `useMemo` 缓存投影，`items` 或视口未变不重算。
- 安全与数据：地图与日历只读渲染文本（React 转义），不用 `dangerouslySetInnerHTML` 渲染 Item 内容；SVG 轮廓为静态常量，不加载远端 SVG / 图片；不把凭据写进 DOM；坐标与日期展示使用固定格式（`${lat.toFixed(2)}, ${lng.toFixed(2)}` 之类），不依赖浏览器 locale 之外的未净化输入。

## 10. 测试计划

| 类 | 用例 |
|---|---|
| 客户端门禁 | 既有 `client-packages`、`client-domain-graph`（新增 domain 仅依赖 contract）、`client-route-resolution`（路由保持两条）、`client-ui-i18n`、`locale-metadata`、`locale-dictionaries`、`css-selectors`、`theme-attributes` |
| 内核与契约 | `dependency` / `geo` / `schedule` capability 定义（第 9–11 个内置、无 required / derive / dependsOn、字段类型）；`FieldDef.min` / `max` 校验：`geo.lat` -90..90 与 `geo.lng` -180..180 边界值通过、越界 `item/field-invalid`、非 number 忽略、注册拒绝非有限 min / max；`fieldOf` 透传 min / max 与 descriptor JSON round-trip；`item-kernel-spec` / `subsystems/item` 同步（实现 PR） |
| 投影单测 | `timeline-model`（civil day 跨时区不漂移、条矩形与同日胶囊、里程碑中心、刻度生成、平移 / 缩放钳制、fit 范围）；`progress-views`（日期回退优先级、子项缩进按真实状态、依赖边方向、环检测与自身环、悬空引用计数、`end < start` 归一、未排期）；`calendar-views`（月边界与闰年、周一首列、跨月格、每格 3 条 + 溢出、未排期、无日期空态）；`card-views`（属性上限 6、字段格式化、阻塞 / 排期摘要、分组）；`map-views`（投影与反投影往返、经纬夹取、缺分量未定位、聚合阈值 / 计数、fit 包围盒、世界视野边界） |
| 组件单测（jsdom） | `MatterMainPage` 七视图切换后同一批 Item 仍在且不重取（`list` 调用次数不变）；四视图加载 / 空 / 错三态与 Retry；视图专用空态（无排期 / 无日期 / 无坐标）；进度行与条、环告警、今天线、缩放 / 平移、未排期区；日历上 / 下月、今天、chip 点击打开详情、溢出 popover 与 Escape / 焦点返回、窄容器按日列表（匹配 `matchMedia` / 容器测量 mock）；卡片属性受 `properties` 控制、点击打开详情；地图点 / 簇渲染、点选、未定位列表、缩放 / 适配按钮、轮廓缺失兜底；七种嵌入视图块渲染（旧三视图块兼容）；键盘守卫与 `aria-pressed` / `aria-current` |
| 真机浏览器 | 隔离宿主（复用 `packages/api/item-controller/scripts/m2a-host/assemble.mjs` 的临时 HOME / DSH_HOME / profile，挂 `@matter/item-controller/host` + `@matter/ui-matter`）；准备带 `schedule` / `geo` / `dependency` 与子项的种子 Item，逐项验证：同一批 Item 切换七种视图；进度显示真实子项状态与依赖箭头（含一条环告警）；日历按月显示真实日期字段；卡片与地图显示真实坐标；地图在无外网下渲染离线轮廓与点；截取若干状态按 `record-browser-gif` 录成 GIF 附 PR，证据归档 `default-workspace/verification/M3b/`（`README.md`、`record.json`、`host-log.txt`、`gates.txt`、GIF） |
| 视觉检查 | 浅色与深色主题各看一遍；390px 窄宽度与 480 / 640 / 720px 断点两侧；hover / focus / 加载 / 空 / 错 / 选中 / 告警状态；对照 v3 进度截图的头列、行高、条、今天线与未排期区（按 `dsh-client-ui-ux` 最小检查） |

## 11. 依赖与版本

调研结论（2027-01-01 只读核查，安装留待实现 PR）：

| 项 | 结论 |
|---|---|
| DSH `ui-primitives` `0.4.0-rc.1` | 无地图、日历、甘特、时间轴组件（组件清单与类型导出已核对）；四视图自写，不等待 DSH 新增组件 |
| 地图第三方库（leaflet / maplibre-gl / mapbox-gl） | npmjs 与 npmmirror 可达（`leaflet` 查询 HTTP 200），但地图瓦片 `tile.openstreetmap.org` 本机 8 秒超时不可达；隔离宿主与离线场景无外网，引入库还要瓦片 / 样式 / 字体资源，不采用 |
| 日历 / 甘特第三方库 | 不引入；日历与时间轴按 v3 `timeline-model` 的纯 TS 几何自写（无 React / DOM 依赖，单测覆盖） |
| 世界轮廓数据 | 内嵌 `map-world.ts` 常量（公有领域低精度简化轮廓，离线，≤ 64KB，随构建打包），不新增依赖、不增网络请求 |
| 既有客户端依赖 | 保持 M3a 的 `react` / `react-dom` 19.3.1、`@deepseek-ai/dsh-client-*` 0.4.0-rc.1、`clsx`、`lucide-react`、BlockNote / Mantine；M3b 不新增包声明 |
| 内核与 controller | 不新增运行依赖；`FieldDef` 扩字段后重新生成 Typert 契约并构建 `@matter/item-controller` |

- 依赖声明规则沿用 M3a §11：浏览器第三方包与类型边只进 `devDependencies`；`react` 为 peer + dev；`@deepseek-ai/*` 构建外部化。地图离线内嵌意味着首次加载体积增加轮廓常量（预算 ≤ 64KB，记入客户端构建产物检查）。

## 12. 交付物

| 项 | 路径 / 内容 |
|---|---|
| 内核能力 | `packages/item/item/src/capabilities.ts` 追加 `dependency` / `geo` / `schedule`（第 9–11 个内置）；`types.ts` `FieldDef` 加 `min?` / `max?`；`validate.ts` number 范围校验；`tests/` 覆盖定义、边界、越界与透传 |
| 远程与契约 | `packages/api/item-controller/src/remote.ts` `fieldOf` 透传 `min` / `max`；重新生成 Typert 契约与构建；不新增 Remote 方法 |
| contract / domain | `packages/client/ui-matter/src/client/contract/index.ts` 扩展 `MatterViewKind` 七值；`domain/timeline-model.ts`、`progress-views.ts`、`calendar-views.ts`、`card-views.ts`、`map-views.ts` 与 `domain/index.ts` 导出；`view-state.ts` `ITEM_VIEW_KINDS` 扩七值；`mock-client.ts` 11 个 descriptor 与种子项 |
| apply | `MatterMainPage.tsx` 七视图页签与分发；新增 `ProgressView.tsx`、`CalendarView.tsx`、`CardView.tsx`、`MapView.tsx`、`map-world.ts` 及对应 CSS Modules；`EmbeddedItemView.tsx` 与 `document-editor-blocks.ts` 扩七种只读投影；`locale.ts` 新增文案与 `locale/en.json` / `locale/zh.json` 同步 |
| 测试 | `packages/client/ui-matter/tests/` 新增时间轴 / 日历 / 卡片 / 地图投影与组件 `.spec.ts(x)`；`packages/item/item/tests/` 补新 capability 与范围校验；`packages/api/item-controller/tests/` 补 descriptor 透传 |
| 验证脚本与证据 | `default-workspace/verification/M3b/run-m3b.mjs`（隔离宿主 + 浏览器驱动 + 录制）与 `README.md`、`record.json`、`host-log.txt`、`gates.txt`、GIF |
| 文档（实现 PR 同步） | 本规格；`docs/architecture.md` 文档地图已链接；`docs/design/item-kernel-spec.md` §3.2 / §6 与 `docs/subsystems/item.md` 更新新 capability 与 `FieldDef` 约束；`packages/item/item/README.md`；`docs/cookbook/stage-verification.md` M3b 小节（如需细化另开 PR）；`scripts/doc-budgets.manifest.json` 调整对应上限 |

## 13. 已定决策

| # | 决策 | 决定 |
|---|---|---|
| Q1 | 依赖关系模型 | 新增内置 `dependency` capability，单一字段 `blockedBy: string[]`（被谁阻塞，元素为 Item id）；反向关系由投影反转；与 `parentId` / `children` 正交；不校验引用目标存在性；依赖环与悬空引用由 domain 投影检测并视图告警，不新增内核校验与错误码 |
| Q2 | geo 模型与范围校验 | 新增内置 `geo` capability：`lat` / `lng` 为分开的 `number`（可直接 `where` / `orderBy`），`label` 为 `string`；`FieldDef` 增加可选 `min` / `max`（仅 `number` 闭区间，越界 `item/field-invalid`），controller `fieldOf` 透传 |
| Q3 | 时间字段 | 新增内置 `schedule` capability（`start` / `end` date）；日历与进度按 `schedule → cycle → phase → milestone.targetDate` 回退；UTC civil-day 计算；无日期进未排期区；不新增跨字段 `end >= start` 校验 |
| Q4 | 地图方案 | 不引入地图库与在线瓦片；自写等距圆柱投影 SVG + 离线内嵌简化世界轮廓（≤ 64KB）+ 点聚合 + 缩放 / 平移 / 适配；轮廓缺失兜底只画网格与点 |
| Q5 | 视图枚举与切换 | `MatterViewKind` 扩为七值，顺序 `list / table / board / progress / calendar / card / map`；不新增路由；切视图只换投影、不重新取数；旧 `matter.view.v1` 状态兼容 |
| Q6 | 卡片视图 | 网格卡片复用看板卡几何；属性由 `viewState.properties` 控制（最多前 6 个非标题 / 状态属性）；可选分组；≤480px 单列 |
| Q7 | 日历交互 | 月视图（周一首列）+ 上 / 下月与今天导航；每格最多 3 条 chip + `+N` 展开 popover；≤640px 容器切按日列表；不做周视图与拖拽改期 |
| Q8 | 进度视图 | 只读甘特：条按真实 `status` 着色、子项按 `parentId` 缩进、里程碑菱形、依赖边与环告警、今天线、fit + 平移 / 缩放、未排期区；不请求 `include` 派生、不做拖拽改期 |
| Q9 | 文档嵌入 | `matterItemView` 的 `view` 跟随 `MatterViewKind` 扩为七种只读投影，与主区共用视图组件；旧三视图块保持兼容 |
| Q10 | 局部视图状态 | 月份、缩放 / 平移、地图视野 / 选中点为会话内 state，不写入 `MatterViewState` 与持久化键 |
| Q11 | 依赖与离线 | M3b 不新增第三方包；地图轮廓与所有样式 / 字体均本地内嵌，隔离宿主无外网可完整验证 |

## Dev Note

本节非权威。M3b 规格第一版写于 2027-01-01，基于当日的产品规划、前端规划、M3a 规格、内核规格与对 v3、DSH `ui-primitives`、地图瓦片可达性的只读核查；新 capability 与 `FieldDef` 约束在内核规格与子系统页的同步属实现 PR。
