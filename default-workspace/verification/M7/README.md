# M7 · 七态与列表视图真机验证证据（WP3）

> WP4 · 列表视图 Linear 对齐的验收证据（58 项断言全过、明暗主题 / 筛选面板 / 对齐截图）见 [linear-aligned/README.md](linear-aligned/README.md)。
>
> WP6 · Item 编号用户可见显示为 `#n`（搜索 / 筛认识别 `#12` / `12` / `ITM-12`）的 17 项真机断言与截图见 [linear-aligned/README.md](linear-aligned/README.md) 的 WP6 小节。

验证日期：2027-01-01

一句话结论：M7 WP3 通过——隔离 Web 宿主已用新产物重启并重新 seed 七态数据，无头 Chrome 经真实 UI 与真实 RPC 跑完 §6.5 / §9.4 清单，52 项断言全部通过、退出码 `0`；无 pageerror、无 console error、无外部网络请求（仅 1 条宿主的 BlockNote viewport warning）。真机暴露并修复 3 处前端缺陷：CSS Modules 复合选择器未被作用域化（工具栏图标 28×28 失效）、新建弹窗遮罩层级高于 DSH 菜单导致状态下拉不可点、紧凑行高 36px 而非 32px。

## 环境

| 项 | 值 |
|---|---|
| 宿主 | 常驻隔离 Web 宿主（`http://127.0.0.1:<port>/?token=<redacted>`，完整地址见 gitignored `.playwright-mcp/web-host/host-url.txt`；PID 见 `host.pid`） |
| 隔离根 | `/private/var/folders/6w/l4tvly9x0539jskvr31w_1mm0000gn/T/matter-web-host` |
| 装配 | `assembleHost({ root, repo, profileName: 'web', withUiMatter: true, withBots: true, withExternal: true, plugins: ['@matter/plugin-team','@matter/plugin-access','@matter/plugin-comments','@matter/plugin-notifications','@matter/plugin-integration'] })` |
| DSH / Node | `0.4.0-rc.1`（`/tmp/dsh-bots-rc1-cli/node_modules/.bin/dsh`）/ `v24.13.1` |
| 浏览器 | 系统 Chrome，`playwright-core@1.59.1`（`channel: 'chrome'`，headless），1440×900；窄容器 390×844 |
| 构建 | `generate:typert` + 三个 controller + 五个插件包 + `build:client`（`lib/client.js` 含 `matter.view.v2` / `data-status-button` / 七态代码） |
| 宿主检查 | `--dump-config` 九行（三个 controller、ui-matter、五个插件）齐全，无报错；`check-web-host.mjs` 12 项检查全通过（七态分组 / 行属性 / 七视图 / 详情 / 决策 / 外部 / Bot / Bots 面板） |
| 验收命令 | `node default-workspace/verification/M7/run-m7-browser.mjs`（需刚 seed 的宿主；退出码 `0`，52/52 PASS） |

## Seed 数据摘要（14 条，覆盖七态）

| 状态 | 数量 | 条目 |
|---|---|---|
| `backlog` 待排期 | 1 | ITM-12 预算与供应商比价（BOT-2 负责，排期 01-15 – 01-22） |
| `todo` 待办 | 5 | ITM-4 招聘（BOT-1 负责，排期 01-06 – 01-25）、ITM-6 证照办理、ITM-7 消防验收、ITM-10 是否延长装修工期？（decision）、ITM-11 是否批准消防验收提前进场？（approval） |
| `in_progress` 进行中 | 3 | ITM-1 开一家店（父项派生进度 2/12，排期 12-28 – 01-31）、ITM-3 装修、ITM-9 门店保洁外包（活跃外部任务 TASK-2） |
| `in_review` 评审中 | 1 | ITM-13 开业活动策划（BOT-1 负责，排期 01-18 – 01-26） |
| `done` 已完成 | 2 | ITM-2 选址、ITM-8 招牌与菜单设计（外部 TASK-1 完成回执） |
| `canceled` 已取消 | 1 | ITM-5 外卖上线 |
| `duplicate` 重复 | 1 | ITM-14 外卖平台重复对接 |

保留原有故事线：项目树 / 依赖环（ITM-6 ↔ ITM-7）/ geo / 决策 / 外部任务（完成 + 活跃）/ 两个 Bot（BOT-1 店员 Bot、BOT-2 调研 Bot）/ 评论 / 团队 / 成员 / 通知。行尾属性样例：负责人 `BOT-1`（ITM-4、ITM-13）与 `BOT-2`（ITM-12）；排期 `12-28 – 01-31` 等（除 ITM-9 / 决策条目外均有）；进度 `2/12`（ITM-1）；更新时间全部行可见。`seed-state.json` 记录完整 id / 进度 / 外部任务 / 成员 / 通知摘要。

## 逐条真机验收（§6.5 12 项 + 视觉 / 390px / 主题）

| # | 交互 | 结果 | 实测要点（均经刷新验证持久化） |
|---|---|---|---|
| 1 | 新建条目 | 通过 | 工具栏打开弹窗（`role=dialog`、`aria-modal=true`、标题自动聚焦、默认待办）→ 状态下拉按词序列七态 → 选「进行中」→ 标题输入 Enter 创建；新行 ITM-15「新条目 A」出现在进行中组并选中高亮（`data-selected=true`），总数 15；刷新后仍在 |
| 2 | 行内改状态 | 通过 | ITM-4 状态按钮打开菜单：当前待办勾选且禁用，合法目标为 待排期 / 进行中 / 已取消 / 重复；Esc 关闭并还焦点；选「进行中」后行移入进行中组（待办 5→4，进行中 3→5）；刷新后保持；`aria-expanded` 正确 |
| 3 | 行内改标题 | 通过 | 双击标题出现 28px 高输入框并聚焦；改为「消防验收（复核）」Enter 保存，刷新后保持；双击后 Esc 不改标题；行聚焦 F2 打开编辑、Esc 关闭 |
| 4 | 打开详情 | 通过 | 点 ITM-1 行进入 `?item=ITM-1` 文档详情（正文可见）；返回列表后行数 / 数据保留；在紧凑 + 标题升序状态下再次打开详情并返回，视图状态仍保持 |
| 5 | 分组 / 空分组 | 通过 | 折叠「进行中」组：`aria-expanded=false`、组内 0 行、计数仍为 `(5)`；Display 分组切「不分组」得 15 行平铺，切回状态恢复七组；筛选待办时打开「显示空分组」补齐七组、6 个空组计数 `(0)` |
| 6 | 折叠持久化 | 通过 | 折叠后刷新：`aria-expanded=false`、组内 0 行、可见 10 行，`localStorage` 键 `matter.view.v2` 的 `collapsedGroups` 含 `status:in_progress`；再点展开恢复 5 行 |
| 7 | 搜索 | 通过 | 展开搜索框自动聚焦；输入「装修」实时剩 2 行（ITM-3 装修、ITM-10 是否延长装修工期？）；再次点搜索按钮收起后重开保留文本；Esc 清空、收起并还焦点到搜索按钮 |
| 8 | 筛选 | 通过 | 添加条件 状态 等于 待办 → 只剩 4 行（ITM-6/7/10/11）且工具栏按钮为「筛选 · 1」；刷新后筛选保持；清除后恢复 15 行 |
| 9 | 排序 | 通过 | Display 排序改「标题」并切升序：待办组标题按中文升序排列、`localStorage` sort 为 `{path:'title',dir:'asc'}`；刷新后排序保持 |
| 10 | 显示属性 | 通过 | 关闭「进度」chip：`aria-pressed=false`、所有行尾 `data-row-property="progress"` 消失、`listProperties` 不含 progress；刷新后保持；重新打开恢复 ITM-1 的 `2/12` |
| 11 | 紧凑密度 | 通过 | 打开「紧凑模式」：`data-density=compact`、行高 44→32px、分组头仍 34px；刷新后保持；Display「重置」恢复默认状态 |
| 12 | 刷新 | 通过 | 点击刷新：观察 `aria-busy` 曾为 true、全程未出现骨架、行数最小 15 且行顺序不变、`compact` 与标题排序保留；无闪烁清空 |
| 13 | 筛选空态 / 行内错误 | 通过（部分评估） | 搜索无匹配 → 空态标题「没有匹配的条目」+「清除筛选」，点击恢复 15 行；双标签：A 改 ITM-10 标题后，B 用旧版改状态 → 行下 `role=alert`「条目已在别处更新，已载入最新版本，请重试」且同步到新标题，再次操作成功、刷新后保持；只读成员令牌 RPC 写入返回 `remote-access/denied`、数据不变 |

**视觉 / 几何 / 响应式 / 主题**：

- 几何实测与 §6.3 一致：行高 44px（紧凑 32px）、分组头 34px、状态字形 14×14、状态按钮 28×28、工具栏搜索 / 刷新图标按钮 28×28、视图页签 34px、工具栏计数「14 项」。
- 截图 13 张在 `screenshots/`：默认列表、下半七态分组、新建弹窗、新建状态菜单、行内状态菜单、详情、筛选结果、筛选空态、紧凑列表、冲突行内错误、加载骨架、暗色主题、390px 窄容器等。
- 暗色主题通过宿主 `body[data-ds-dark-theme]` 切换：浅色标题 / 组名 / 行尾对比度 18.9 / 5.8 / 3.71；深色 17.45 / 10.42 / 8.54；七态字形颜色在明暗两套 token 下各为 7 种不同颜色。
- 390px 窄容器：文档与列表横向溢出均为 0，主容器宽 390，工具栏 5 个按钮全在视口内且可点；行尾属性（负责人 / 排期 / 进度 / 更新时间）折到第二行且不出行框（ITM-1 行高 52px，trailing.top ≥ title.bottom）。
- 加载骨架：延迟列表响应时 `role=status`、5 行骨架、行轴 44px。

## 真机暴露并修复的缺陷

1. **CSS Modules 作用域漏掉复合选择器**（`packages/client/ui-matter/scripts/build-client.mjs`）：`scopeCss` 的正则带 `(?<![\w-])` 负向断言，导致 `.iconBtn.iconBtn`、`.propChip.propChip` 等第二个类名不被作用域化，整套提升特异性的规则失效（真机量到搜索 / 刷新图标按钮 36×28 而非 28×28）。修复为对每个 `.class` token 统一作用域化，并新增 `tests/build-client.spec.ts` 回归测试；重建 `lib/client.js` 后图标按钮恢复 28×28，面板 chip / 触发器 / 状态菜单样式生效。
2. **新建弹窗状态下拉被遮罩挡住**（`create-item-dialog.module.css`）：弹窗遮罩 `z-index: 1200` 高于 DSH 菜单 portal 的 `1100`，真机表现为状态下拉菜单在遮罩下无法点击（Playwright 命中 mask）。将弹窗 overlay 调到 `1000`（低于 DSH 菜单 1100、高于宿主内容），状态下拉可正常展开并选中七态。
3. **紧凑模式行高 36px 而非 32px**（`list-view.module.css`）：紧凑行 `min-height: 32px; padding: 4px 8px` 内含 28px 状态按钮，实际撑到 36px。为紧凑行的状态按钮 / 占位加 `margin-block: -2px`，既保留 28px 点击热区（内缩在 32px 行内）又让行高精确 32px；真机量测确认 32px。

## 评估项（未在已 seed 宿主自然触发）

- **空态（暂无条目）**：宿主 seed 固定 14 条且内核无 delete RPC，无法在不改服务端数据的情况下清空；由 `@matter/ui-matter` jsdom 单测 `list-page.spec.tsx` / `matter-main-page.spec.tsx` 覆盖「暂无条目 + 新建条目」。
- **首次加载失败 / 刷新失败错误条**：需让后端失败（拦截请求会向控制台注入网络错误，污染「无 console error」证据）；由同一组 jsdom 单测覆盖错误态「加载失败 + 重试」与刷新失败条；真实机验证了加载骨架（5 行 / 44px）与行内冲突错误（真实两标签 `item/conflict`）。
- **只读成员页面**：DSH Web UI 用 launch token 换宿主 Cookie 登录，成员令牌是 Matter Bearer 令牌（无 UI 登录入口）；真机以成员令牌调用 `matterItems/get` 允许、`matterItems/update` 返回 `remote-access/denied` 且数据不变作为等价验证，UI 文案「没有权限修改条目」由单测覆盖。

## 证据文件

| 文件 | 内容 |
|---|---|
| `README.md` | 本文件：日期、环境、seed 摘要、逐条结果、修复缺陷、评估项、复现 |
| `run-m7-browser.mjs` | 无头 Chrome 验收脚本（读写真实宿主 RPC，失败也落盘，token / Cookie 脱敏） |
| `record.json` | 52 项断言、环境、几何 / 主题 / 窄容器实测、冲突 / 成员拒绝 / 骨架记录、GIF 摘要 |
| `transcript.json` | 逐步时间线（step / check / screenshot / data，token 已脱敏） |
| `wp-m7-output.txt` | 脚本完整终端输出（52 PASS / 0 FAIL） |
| `gates.txt` | `pnpm run check-all` 与关键构建 / 单测门禁结果 |
| `screenshots/` | 13 张截图（`01-list-default.png` … `12-list-narrow-390.png`、`03b-create-status-menu.png`、`03-create-dialog.png` 等） |
| GIF | `.playwright-mcp/m7-wp3/m7-demo.gif`（gitignored）：1200×750、1.5×、结尾停留 2s、10fps、128 色、146 帧、14.6s、2,991,621 字节（≤5 MiB）；源录屏 265 帧 / 18.9s，内容为创建条目 → 行内改状态 → 行内改标题 → 打开详情返回 → 折叠并刷新保持；原始 `demo.mp4` / `frames/` 同在 gitignored 目录 |

## 复现

```sh
pnpm run generate:typert
pnpm --filter @matter/item-controller build
pnpm --filter @matter/bot-controller build
pnpm --filter @matter/external-controller build
for p in team access comments notifications integration; do pnpm --filter @matter/plugin-$p build; done
pnpm run build:client
node .playwright-mcp/web-host/start-web-host.mjs
node default-workspace/verification/M7/run-m7-browser.mjs
```

`run-m7-browser.mjs` 默认从 `.playwright-mcp/web-host/host-url.txt` 读取常驻宿主地址（也可 `--url <url>`），并写入 `default-workspace/verification/M7/` 与 gitignored `.playwright-mcp/m7-wp3/`；脚本会创建条目并改状态 / 标题，重跑前请先用 `start-web-host.mjs` 重新 seed。宿主脚本与快照位于 gitignored `.playwright-mcp/web-host/`（`README.md`、`seed-web-host.mjs`、`check-web-host.mjs`、`seed-state.json` 已同步为七态）。

## 偏差

- `run-m7-browser.mjs` 针对常驻宿主运行（任务要求保持宿主常驻供用户打开），不是像 M4 那样每次自起一次性隔离宿主；因此依赖刚 seed 的七态数据，验收后已重新 `start-web-host.mjs` 恢复干净 seed 再交给用户。
- 真机在独立初始验收中暴露上述 3 处产品缺陷，修复并重建客户端后重新 seed 重跑整套脚本，最终证据对应修复后的构建（`check-all` 结果见 `gates.txt`）。
