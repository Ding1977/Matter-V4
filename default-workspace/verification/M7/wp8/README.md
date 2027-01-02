# M7 · WP8 显示面板控件与进度视图 v3 对齐证据

验证日期：2027-01-02；分支 `v4/m7-wp8`。

## 变更摘要

- `DisplayPanel.tsx` + `panels.module.css` + `select-menu.module.css`：视图形态改为 v3 `viewTypeGrid` 四列图标按钮网格（7 种形态、`aria-pressed`）；分组 / 排序行按 v3 `.row` / `.rowLabel`（min-height 26px、markdown-small 字号），行内 SelectMenu 恢复 v3 28px outline 触发按钮（宽 142px / max 62%），排序方向按钮 28×28 outline；空分组与紧凑模式使用 DSH Switch；显示属性 chips 改为 DSH `Pill`（flex-wrap、gap 5px、24px 高、999 圆角、`aria-pressed` 高亮）；footer 使用 v3 `panelFooter` 与 ghost 重置按钮。
- `ProgressView.tsx` + `progress-view.module.css` + `domain/timeline-model.ts`：移植 v3 `TimelineView` 结构（固定头列 + 可无限平移 / 窗口虚拟化画布 + 可折叠未排期抽屉）；连续 px/day 缩放、密度预设下拉 `TimelineZoomControl`（− / 密度 / +）、滚轮与 Ctrl+滚轮锚点缩放、拖拽 / Shift+滚轮 / 方向键平移、适配与今天按钮、今天 pill / 离屏 today 边缘按钮、组折叠与全部折叠 / 展开、子项缩进与折叠、里程碑菱形、头列（标题 / #n / 优先级 / 开始 / 截止，窄屏递减列数）；v4 依赖箭头覆盖层（环边红色虚线 + 告警徽标）、悬空引用 / 倒置日期告警条与空 / 载 / 错三态保留。

## 截图（无头 Chrome，1440×900 与 390×844）

| 文件 | 场景 |
|---|---|
| `display-panel-light.png` | 显示面板浅色（图标网格 / 行 / Pill / footer） |
| `display-panel-dark.png` | 显示面板深色 |
| `display-panel-390.png` | 390px 显示面板（列表视图，chips 换行，无横向溢出） |
| `progress-light.png` | 进度视图浅色默认（按状态分组、今天线、依赖箭头与环告警） |
| `progress-dark.png` | 进度视图深色 |
| `progress-390.png` | 390px 进度视图（适配视图，头列仅标题 + 编号，无横向溢出） |
| `progress-unscheduled.png` | 未排期抽屉展开（3 条） |
| `progress-zoomed.png` | 缩放控件单步缩小后 |

真机检查：console error 0、pageerror 0；390px `scrollWidth - clientWidth = 0`。完整截图目录见 gitignored `.playwright-mcp/m7-v3align/`。

## 门禁与测试

- `pnpm run check-all`：全绿（含 `src/**/*.ts` 四维覆盖 100%、文档预算 / wrap / 链接）；输出见 `gates.txt`。
- `pnpm run build:client`：`@matter/ui-matter → lib/client.js`（8,195,373 bytes、29 stylesheets）。
- 客户端测试 368 项全通过（新增 / 更新 `panels.spec.tsx`、`progress-view.spec.tsx`、`timeline-model.spec.ts`、`progress-views.spec.ts`、`matter-main-page.spec.tsx`）。
