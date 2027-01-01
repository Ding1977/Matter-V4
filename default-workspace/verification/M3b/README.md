# M3b · 隔离宿主浏览器验证与录屏证据（WP4）

验证日期：2027-01-01

一句话结论：M3b 真机验证通过——隔离 DSH 0.4.0-rc.1 宿主同时挂载 `@matter/item-controller/host` 与 `@matter/ui-matter` 浏览器插件，经真实 RPC 写入 19 条携带 `dependency` / `geo` / `schedule` 能力与子项关系的 Item 后，在无头 Chrome 中验证七段视图切换、进度 / 日历 / 卡片 / 地图四视图及依赖与地理数据、390px 窄容器布局；57 项断言全部通过，无 pageerror / console error / 外部网络请求，真机暴露并修复 4 处前端缺陷。

## 环境与驱动结论

| 项 | 值 |
|---|---|
| 宿主 CLI | `/tmp/dsh-bots-rc1-cli/node_modules/.bin/dsh`，`0.4.0-rc.1` |
| Node | `v24.13.1` |
| 隔离根 | `<tmpdir>/m3b-host`（`HOME=<root>/home`、`DSH_HOME=<root>/dsh-home`、profile `m3b`；结束停止宿主并清理，不触碰真实 `~/.dsh`） |
| profile 挂载 | `assembleHost({ withUiMatter: true })`：controller 与 ui-matter 同时挂载，`typert-loader` 含 controller；前端产物 `packages/client/ui-matter/lib/client.js` 经 `pnpm run build:client` 生成 |
| 浏览器驱动 | 全局 `playwright-core@1.59.1` 以 `channel: 'chrome'` 驱动系统 Chrome 无头实例（1440×900，另测 390×844 窄视口） |
| 录制手段 | Playwright `recordVideo` 缺 `ffmpeg-mac`；改用 CDP `Page.startScreencast` 抓取 617 帧 JPEG，系统 `ffmpeg` 拼成 `demo.mp4`，再经 `.agents/skills/record-browser-gif/scripts/encode_gif.py` 编码 GIF（`--speed 1.5 --final-hold 2 --fps 10 --max-width 1200 --colors 128`） |
| 证据运行 | `node default-workspace/verification/M3b/run-m3b.mjs`（退出码 `0`，57/57 通过） |

## 种子数据（19 条，全部经真实 `matterItems` RPC 写入）

| 分组 | Item | 关键数据 |
|---|---|---|
| 子项树与排期 | ITM-1 开一家店（in_progress） | `schedule 2026-12-28..2027-01-20`，含 `children` / `progress` |
|  | ITM-2 选址（done）、ITM-3 装修（in_progress）、ITM-4 试营业（open） | 挂在 ITM-1 下，各自 `schedule` 与状态 |
| 依赖链 | ITM-5 → ITM-6 → ITM-7 | ITM-6 `blockedBy [ITM-5]`，ITM-7 `blockedBy [ITM-6]`，状态 done / in_progress / open |
| 依赖异常 | ITM-8 ↔ ITM-9 环；ITM-10 悬空引用；ITM-11 日期倒置 | 环双向 `blockedBy`；ITM-10 `blockedBy [ITM-9999]` 且 canceled；ITM-11 `start 2027-01-20 > end 2027-01-10` |
| 里程碑 / 未排期 | ITM-12 M3 里程碑（done）；ITM-13 未排期条目（open） | ITM-12 仅 `milestone.targetDate 2027-01-15`；ITM-13 无日期 |
| 地理坐标 | ITM-14 北京、ITM-15 北京二期、ITM-16 上海、ITM-17 东京、ITM-18 纽约 | 真实经纬度与 `geo.label`；北京两条邻近用于聚合验证 |
| 缺分量 | ITM-19 缺经度示例（open） | 仅 `geo.lat 31.2`，无 `lng` |

## 逐项验证结果

1. **配置合成与宿主启动**：`--dump-config` 退出码 0，controller 与 ui-matter 均挂载，stderr 为空；启动 `1326ms`；`/connect` 返回 `302` 并下发 1 个 Cookie；无插件导入错误。
2. **能力契约**：`capabilities()` 返回 11 个内置 capability（含 `dependency` / `geo` / `schedule`）；`geo` descriptor 透传 `lat: -90..90`、`lng: -180..180`。
3. **七段视图切换**：页签按顺序显示「列表 / 表格 / 看板 / 进度 / 日历 / 卡片 / 地图」；列表 / 表格 / 看板 / 卡片均显示同一批 19 条 Item；切换视图与交互不重新请求主列表（主区 `list` 保持 1 次；打开详情页为决策队列额外 1 次，返回后保持 2 次）。
4. **进度视图**：12 条带日期行、7 条未排期（`未排期 (7)`）；子项缩进 `depth 1` 且行头 padding `10px → 22px`；条形按 done / in_progress / open / canceled 四状态着色（计算背景 `rgb(34,197,94)` / `rgb(65,118,230)` / `rgb(255,255,255)` / `rgba(0,0,0,0)`）；依赖边 `ITM-5→ITM-6`、`ITM-6→ITM-7`、`ITM-8→ITM-9`、`ITM-9→ITM-8` 与 4 个箭头齐全，环边 `data-cycle=true` 虚线；环 / 悬空 / 倒置告警与行徽标均可见（「1 处依赖成环」「1 处依赖引用缺失」「1 处日期区间倒置」）；里程碑菱形按 done 状态显示；今天线位置 `209.609` 落于画布内；缩放 `24 → 19.2 → 24`、适配还原起点与缩放、今天按钮居中今天并还原均通过。
5. **日历视图**：默认当前月 `2027-01`；周首列为「周一」至「周日」；6 周 42 格；今日格 `data-today=true` 且 `aria-current=date`；2027-01-15 显示 3 条 chip 与 `+3`，浮层展开 6 条（含里程碑条目），Escape 关闭并把焦点还给 `+3` 触发按钮；月份导航序列 `2027-02 → 2027-01 → 2026-12 → 2027-01`（上 / 下月与今天）；未排期区 7 条。
6. **卡片视图**：19 张卡片；显示面板可切换 `排期开始` / `被阻塞` / `里程碑日期` 属性；卡片渲染排期摘要「2026-12-28 → 2027-01-20」、阻塞摘要「被 0 项 · 阻塞 1 项 / 被 1 项 · 阻塞 1 项」、里程碑摘要「M3 里程碑 · 2027-01-15」；更新时间已格式化为 `01-01`（非 13 位时间戳）。
7. **地图视图**：离线 SVG 与 14 条内嵌世界轮廓 path 渲染（画布 1067×504）；3 个独立点（上海 / 东京 / 纽约，带状态色）+ 1 个北京双点聚合（`count=2`）；未定位区 14 条且 ITM-19 标注「缺经度」，顶部告警「1 个条目只有单个坐标分量」；缩放按钮 `1.38 → 2.06 → 1.38`、适配还原、拖拽平移中心 `35.97,32.82 → 47.71,9.35`、滚轮缩放 `1.38 → 1.72`、点击聚合缩放到 `2.06 / 39.91,116.41` 全部通过；点击上海点打开详情页，返回地图保留选中态。
8. **390px 窄容器**：日历切为按日列表（24 个日期分组，无月历网格）；卡片单列（首两张同 x=20、宽 350）；地图画布固定 `350×320`。
9. **浏览器健康与离线**：无 pageerror、无 console error、无外部网络请求；仅宿主页面既有 BlockNote viewport meta warning（不属本包）；宿主结束前存活并由脚本 `SIGTERM` 停止。
10. **GIF**：编码成功——1200×750、233 帧、时长 23.3s（源视频 32.0s，1.5× 加速、结尾停留 2s、10fps）、3,683,930 字节（<5 MiB）。

## 真机暴露并修复的前端缺陷

1. **地图滚轮缩放触发被动监听器报错**：`MapView` 在 React `onWheel` 中调用 `preventDefault()`，浏览器报 `Unable to preventDefault inside passive event listener invocation.`；改为在画布元素上用 `addEventListener('wheel', handler, { passive: false })` 注册原生监听并按视口锚点缩放 / 离屏卸载，补 `map-view.spec.tsx` 断言事件可取消且缩放生效。
2. **卡片更新时间显示原始时间戳**：卡片字段直接渲染 13 位毫秒时间戳；`card-views.ts` 将 `updatedAt` / `createdAt` 格式化为 UTC `MM-DD`，补 `card-views.spec.ts` 正常与异常值（非数字 / 非有限数 / 越界时间）用例。
3. **卡片阻塞摘要硬编码英文**：中文界面显示 `blocked by 1 · blocks 0`；`toCardViewModel` 增加可注入的 `formatBlockedSummary`，`CardView` 经 `t()` 输出本地化文案（新增 `card.blocked_summary` en / zh 键），补 `card-view.spec.tsx` 中文断言。
4. **进度表头“今天”胶囊压住刻度文字**：比例尺行 44px 内胶囊与月份 / 日期刻度重叠；移除表头内与刻度文字重叠的“今天”胶囊（今天线、工具栏“今天”按钮与键盘 `t` 保留），与 M3b 规格线框一致。

## 证据文件

| 文件 | 内容 |
|---|---|
| `run-m3b.mjs` | 隔离宿主装配、seed、浏览器验证、截图、CDP 录屏与 GIF 编码脚本（token / Cookie 脱敏，失败也落盘） |
| `record.json` | 57 项断言、seed id 与 RPC 计数、四视图实测值、浏览器错误 / 警告 / 外部请求、GIF 摘要 |
| `host-log.txt` | 宿主启动日志（launch token 已脱敏） |
| `gates.txt` | 本地门禁结果 |
| `screenshots/` | 9 张截图：1440×900 的 `00-list.png`、`01-progress.png`、`02-calendar.png`、`03-calendar-overflow.png`、`04-card.png`、`05-map.png`；390×844 的 `06-calendar-narrow.png`、`07-card-narrow.png`、`08-map-narrow.png` |
| 录制产物 | GIF 与原始帧 / 中间视频位于 gitignored 路径 `.playwright-mcp/m3b-wp4/`（`m3b-demo.gif`、`demo.mp4`、`frames/`）；不提交进分支，PR 通过 `gh --attach` 附带（若 `gh` 版本不支持或超限则记录本地路径） |

## 复现

```sh
pnpm --filter @matter/item-controller build
pnpm run build:client
node default-workspace/verification/M3b/run-m3b.mjs
```

可用 `--dsh <bin>`（或 `M2A_DSH_BIN`）、`--root <dir>`、`--evidence <dir>`、`--work <dir>` 覆盖；`--keep` 保留隔离目录排查。若 `playwright-core` 不在全局 npm 树，可设 `M3A_PLAYWRIGHT_CORE` 指向其安装目录。

## 偏差与范围说明

- 与 M3a 相同：本机无 Playwright 浏览器缓存，使用全局 `playwright-core` 驱动系统 Chrome 无头实例；Playwright 内置 `recordVideo` 因缺 `ffmpeg-mac` 不可用，改用 CDP `Page.startScreencast` + 系统 `ffmpeg` + skill 编码器，未安装任何软件。
- 数据全部经真实 `matterItems` RPC 写入隔离宿主，浏览器只走真实 UI 与 HTTP 契约，无 mock 传输或测试专用 hook。
- 390px 页签条按规格横向滚动（不压缩、不换行），处于滚动边缘的页签会部分露出；未做额外视觉改动。
- 地图轮廓与经纬网格使用规格 token（`bg-layer-2` / `border-l2` / `border-l1`），浅色主题下对比度较低但符合规格；390px 下点标签与聚合气泡间距较密，属既有样式表现，未在 WP4 调整。
- 进度视图长标题在 190px 行头内按既有省略号规则截断，告警图标保留；未改行头几何。
- 并行会话未跟踪文档 `docs/plans/frontend-generation-lab.md` 未提交、未修改；跑 `check-all` 时临时移开，结束后原样放回，sha256 一致（`1d60642a5985408585fbc099a2ca645e376859fbff35426da5a98d3eba5c9965`）。
