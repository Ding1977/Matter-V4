# M7 WP4 · 列表视图 Linear 对齐真机验收

验证日期：2027-01-02

一句话结论：列表视图版面与显示 / 筛选面板已按 Linear 重做并修掉状态行图标错位与列表列对齐偏差；无头 Chrome 在隔离 Web 宿主上跑完 60 项断言全部通过（退出码 0），无 console error / pageerror / 失败请求 / 外部请求。

## 环境

| 项 | 值 |
|---|---|
| 宿主 | 隔离 Web 宿主（完整地址见 gitignored `.playwright-mcp/web-host/host-url.txt`，PID 见 `host.pid`） |
| 浏览器 | 系统 Chrome（`playwright-core`，`channel: 'chrome'`，headless），1440×900；窄容器 390×844；深色用 `colorScheme: 'dark'` |
| 构建 | `pnpm run build:client`；`pnpm run check-all` 退出码 0（门禁输出见 `gates.txt`） |
| 验收脚本 | `node default-workspace/verification/M7/linear-aligned/verify.mjs`（需刚 seed 的宿主；报告见 `report.json`） |

## 版式与对齐实测

| 项 | 实测 |
|---|---|
| 标题行 | `Matter` 14px / 500 / 20px，无副标题；右上「+ 新建条目」28px 高，右边缘 1340 与工具栏右边缘对齐；标题行内容宽 960 居中 |
| 视图条 | 7 个 pill tab 高 26px、圆角 999px，激活底 `--dsw-alias-interactive-bg-active`（实测 `rgba(38,49,72,0.1)`）；右侧 4 个图标按钮均 28×28，同排 y=46，无条目计数 |
| 列表容器 | 根宽 1052.8px 与 header 同宽居中；列表 body 承载 `container: matter-list`，padding 按外层容器计算，行内容左 380、右 1340，与 header 内容完全对齐 |
| 分组条 | 整行含「+」高 30px、圆角 6px、padding 0 8px、底 `rgba(38,49,72,0.06)`（`--dsw-alias-interactive-bg-hover`）；左右各超出 header 内容 8px（371.98–1348）；chevron 槽 16×16 → 状态字形槽 28×28 → 组名 margin-left 8 → 计数 margin-left 6、无括号；「+」24×24 右缘 1340 |
| 列对齐（分组头与行共用列网格） | chevron 槽与行首 16px 空槽同为 x=379.98；分组状态字形槽与行状态按钮同为 x=395.98（宽 28，中心均 409.98）；组名与行编号同为 x=431.98；分组「+」右缘、行最右日期列右缘、header 内容右缘均 1340 |
| 行 | 高 36px（紧凑 30px）、圆角 6px、padding 0 8px；状态按钮 28×28 内含 14px `StatusGlyph`；编号 56px；标题 14/500 单行省略 |
| 右属性列 | 固定列宽并右对齐：负责人 56px、排期 96px、进度 32px、更新时间 36px、创建时间 36px；`tabular-nums`；时间列只显示 `MM-DD`，`title`/`aria-label` 为「更新于 / 创建于 MM-DD」；缺值保留空列宽 |
| 显示面板 | List / Board tabs（List 激活、Board 占位禁用）；分组 / 排序 / 显示空分组 / List options / 紧凑模式 / Display properties；属性 chips 两列网格、高 26px、圆角 6px |
| 筛选面板 | 属性行高 28px、图标槽 16×16 垂直居中、状态属性用 14×14 `StatusGlyph`；条件行字段 / 操作符 / 值均为 ghost select：实测透明底 `rgba(0,0,0,0)`、边框 0px、高 28px，hover 才出现轻底；状态值下拉七态全部带 `StatusGlyph` |
| 深色 / 390px | 深色 `body[data-ds-dark-theme]` 下 token 正常；390px 文档与列表无横向溢出，属性折到第二行 |

## 13 条交互真机核对

| # | 交互 | 结果 |
|---|---|---|
| 1 | 新建条目 | 通过：标题行右上「新建条目」打开弹窗，输入标题 Enter 创建，新行 ITM-15 出现在待办组并选中，刷新后仍在 |
| 2 | 行内改状态 | 通过：ITM-4 菜单当前态勾选禁选，合法目标含进行中；选择后行移入进行中、组计数 5/3 → 4/4，再切回待办 |
| 3 | 行内改标题 | 通过：双击 ITM-7 标题，输入「消防验收（复核）」Enter 保存 |
| 4 | 打开详情 | 通过：点击行命中区仍打开详情并保留视图状态（jsdom 回归 + WP3 证据） |
| 5 | 分组 / 空分组 | 通过：分组条折叠 / 展开；Display 不分组 / 空分组能力保留（单测 + 真机折叠） |
| 6 | 折叠持久化 | 通过：折叠进行中组后刷新仍折叠，展开恢复 3 行 |
| 7 | 搜索 | 通过：展开搜索输入「装修」剩 2 行；Esc 收起清空并恢复 15 行 |
| 8 | 筛选 | 通过：属性列表点「状态」生成 ghost 条件行，值选「待办」剩 6 行；清除恢复 15 行；Add filter 输入 + 文本条件「装修」剩 2 行 |
| 9 | 排序 | 通过：Display 排序改「标题」并切升序，写入 `matter.view.v2` 且刷新保持 |
| 10 | 显示属性 | 通过：打开创建时间列立即出现 `MM-DD` 列（title 为「创建于 01-01」），刷新保持；重置后移除 |
| 11 | 紧凑密度 | 通过：开启紧凑行高 36 → 30px，刷新保持；重置恢复正常 36px |
| 12 | 刷新 | 通过：点击刷新保留行数、`aria-busy` 回落 false、按钮恢复可用 |
| 13 | 三态与行内错误 | 通过：搜索无匹配出现「没有匹配的条目」+「清除筛选」，点击恢复 15 行；行内冲突 / 权限 / 通用错误由 `list-page.spec.tsx` 19 项回归覆盖 |

## 截图

`screenshots/` 共 13 张：

- 浅色：`default-light.png`、`hover-light.png`、`display-panel.png`、`filter-panel.png`、`filter-status-menu.png`（状态值下拉七态字形）、`filter-status-condition.png`（状态条件选中）、`new-dialog.png`、`compact.png`、`390px.png`
- 深色：`dark.png`、`display-panel-dark.png`、`filter-panel-dark.png`、`new-dialog-dark.png`

## 证据文件

| 文件 | 内容 |
|---|---|
| `README.md` | 本文件 |
| `verify.mjs` | 无头 Chrome 验收脚本（60 项断言、截图与实测记录） |
| `report.json` | 断言结果、几何 / 筛选 ghost 控件实测、深色与 390px 记录 |
| `gates.txt` | `pnpm run check-all` 完整输出（退出码 0） |
| `screenshots/` | 明暗主题、筛选面板、状态菜单、紧凑与 390px 截图 |

## WP5 · Linear 第二轮验收（2027-01-02）

- 顶部标签改为保存的视图（内置「全部条目」+ 新建 / 重命名 / 删除 / 设为默认）；七种形态切换移入显示面板顶部；列表行新增五档优先级图标；筛选面板改为可搜索 ghost 字段选择器 → 值菜单 → ghost 条件行。
- 无头 Chrome（1440×900、390×844、深色）22 项断言全部通过；console error / pageerror 均为 0；报告见 `wp5-report.json`，门禁输出见 `wp5-gates.txt`。
- 截图：`01-list-light.png`（保存视图 tabs + 优先级图标）、`02-display-panel.png`（七形态 tabs）、`03-filter-picker.png`（ghost 字段选择器）、`05-filter-status-values.png`（状态值菜单）、`06-filter-condition.png`（状态=待办 ghost 条件行）、`07-view-created.png`（新建视图）、`08-board-switched.png`（看板）、`11-390px.png`、`12-dark.png`。


## WP6 · Item 编号显示为 #n（2027-01-02）

- 用户可见编号统一显示为 GitHub 风格 `#n`（如 `#12`）；内部 id、URL `?item=ITM-12`、DTO、事件与文档查询文本保持 `ITM-<n>`；其它实体编号（BOT / EXT / TASK / TEAM / MEM / CMT / NTF / LNK 及 RUN 等）保持原样。
- 新增纯 domain helper `formatItemNumber` / `parseItemNumberQuery`；搜索与筛选「编号」字段均接受 `#12` / `12` / `ITM-12` 并归一为 `ITM-12` 比较，筛选值回显 `#12`。
- 无头 Chrome 在重启后的隔离宿主（1440×900）17 项断言全部通过：14 行编号均为 `#n`、ITM-12 显示 `#12` 且无 `ITM-` 泄漏；搜索三种写法均命中 ITM-12；筛选 `编号 等于 #12` 只剩 ITM-12 且回显 `#12`；详情面包屑 / meta / 编号 chip 均显示 `#12`，地址与 `data-matter-item` 仍为 `ITM-12`；console error / pageerror 均为 0。
- 报告见 `wp6-report.json`，断言脚本见 `verify-numbering.mjs`，门禁输出见 `wp6-gates.txt`。
- 截图：`14-numbering-list.png`（列表编号 `#12` 等）、`15-numbering-filter.png`（编号筛选归一 `#12` 只剩一条）、`16-numbering-detail.png`（详情面包屑 / meta / chip 显示 `#12`）。

## WP7 · 优先级图标改用 v3 单色样式（2027-01-02）

- `PriorityGlyph` 改为 v3 `PriorityIcon` 形态，单色 `currentColor`（不再按档位用颜色 token）：`none` 三条短横（opacity 0.9）、`low` 竖条 1 / 0.4 / 0.4、`medium` 1 / 1 / 0.4、`high` 1 / 1 / 1（从左到右 `fill-opacity`）、`urgent` 圆角方框感叹号 path；枚举值与标签（无 / 低 / 中 / 高 / 紧急）不变。
- 删除 `PRIORITY_GLYPH_COLOR` 领域颜色映射；`docs/design/m7-list-view-spec.md` §4.5 与组件树同步为单色三竖条 + 三短横。
- 无头 Chrome（1440×900）15 项断言全部通过：列表五档字形均为 `fill="currentColor"` 且无内联颜色、形状与 v3 一致；筛选优先级值菜单五档单色字形与标签正确；console error / pageerror 均为 0。
- 报告见 `wp7-report.json`，断言脚本见 `verify-wp7.mjs`，门禁输出见 `gates-wp7.txt`。
- 截图：`17-priority-list.png`（列表单色优先级图标）、`18-priority-filter-values.png`（筛选面板优先级值菜单）。
