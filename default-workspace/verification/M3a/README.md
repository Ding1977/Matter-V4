# M3a · 隔离宿主浏览器验证与录屏证据（WP6）

验证日期：2027-01-01

一句话结论：M3a 真机验证通过——隔离 DSH 0.4.0-rc.1 宿主同时挂载 `@matter/item-controller/host` 与 `@matter/ui-matter` 浏览器插件，经真实 RPC 写入 8 条 Item 后，在无头 Chrome 中逐项验证同一批 Item 的列表 / 表格 / 看板三视图切换、主区文档详情打开、BlockNote 正文编辑自动保存、嵌入 Item 视图块实时投影、验收 / 证据 / 决策页签与一张决策卡回答；35 项断言（含截图与 GIF 校验）全部通过，真机暴露并修复 5 处前端缺陷，异常项：无。

## 环境与驱动结论

| 项 | 值 |
|---|---|
| 宿主 CLI | `/tmp/dsh-bots-rc1-cli/node_modules/.bin/dsh`，`0.4.0-rc.1` |
| Node | `v24.13.1` |
| 隔离根 | `<tmpdir>/m3a-host`（`HOME=<root>/home`、`DSH_HOME=<root>/dsh-home`、profile `m3a`；结束停止宿主并清理，不触碰真实 `~/.dsh`） |
| profile 挂载 | `assembleHost({ withUiMatter: true })`：`cordis.patch.yml` 顶层 `insert` 追加 `id: matter-ui-matter` / `name: '@matter/ui-matter'`；`node_modules/@matter/ui-matter` 链接到仓库包；构建产物 `packages/client/ui-matter/lib/client.js` 需先经 `pnpm run build:client` 生成 |
| 浏览器驱动 | 本机无 Playwright 浏览器缓存、`orca` CLI 不在 PATH；使用全局 `playwright-core@1.59.1`（`~/.npm-global/lib/node_modules/playwright-core`）以 `channel: 'chrome'` 驱动系统 `Google Chrome` 无头实例（隔离 context，1440×900），未另装 driver |
| 录制手段 | Playwright `recordVideo` 所需 `~/Library/Caches/ms-playwright/ffmpeg-*/ffmpeg-mac` 缺失且未授权安装；改用 CDP `Page.startScreencast` 连续抓取重绘帧（390 帧 JPEG），系统 `ffmpeg` 按帧时间戳拼成 `demo.mp4`，再经 `.agents/skills/record-browser-gif/scripts/encode_gif.py` 编码 GIF（`--speed 1.5 --final-hold 2 --fps 10 --max-width 1200 --colors 128`） |
| 证据运行 | `node default-workspace/verification/M3a/run-m3a.mjs`（退出码 `0`，35/35 通过） |

## 逐项验证结果

1. **配置合成（`--dump-config`）**：controller 与 ui-matter 两行均挂载，`typert-loader` 含 controller，stderr 为空。
2. **宿主启动与认证**：从 stdout 抓 `http://127.0.0.1:<port>/?token=...`（token 不落盘），启动 `1347ms`；`/connect?token=...` 返回 `302` 并下发 1 个 Cookie；无插件导入错误。
3. **数据 seed（真实 RPC）**：`capabilities()` 含 `document` / `decision`；创建「开一家店」（`children` / `progress` / `milestone`，派生进度 `{ done: 1, total: 3, ratio: 1/3 }`）及子项「选址」「装修」「试营业」；创建文档「远程契约迁移说明」（`document` / `acceptance` / `children`）及子项「保留 Wire DTO」「事件带 actor 与 at」，并创建挂在文档下的决策「是否采用方案 B？」；共 8 条 Item。
4. **三视图切换**：列表 8 行、表格 8 行（表头 ≥3 列，`updatedAt` 已格式化为 `12-31`）、看板 8 卡 / 四状态列齐全；三视图 Item id 集合一致；切换视图不重新请求 `list`（请求数保持 1）。
5. **文档详情与导航**：点击列表行在主区内替换为 `DocumentDetailPage`（不新增主区键），URL 同步 `?item=ITM-5`；标题区显示标题、`编号 ITM-5`、`验收 0/2`、`决策 待回答 1`；侧栏三页签「验收 / 证据 / 决策」。
6. **正文编辑与保存**：在真实 BlockNote 编辑器输入「编辑正文」，自动保存状态到「已保存」；`插入嵌入视图` 生成 `matterItemView` 块，实时投影文档下 3 个子项（含分组与只读标记）；经 RPC `get(ITM-5)` 校验 `fields.document.blocks`（`rev: 3`）包含编辑段落与 `matterItemView` 块（`view: list`、`parentId: ITM-5`）。
7. **侧栏页签与决策回答**：证据页签渲染；决策页签渲染决策卡并默认选中推荐项「方案 B」；点击提交后卡片变为「已回答 / 回答：方案 B」，顶部 chip 更新为「决策 待回答 0」；RPC 校验决策 Item `state: answered`、`answer: 方案 B`、`rev: 2`。
8. **返回与浏览器健康**：点击「返回列表」回到主区列表并清掉 `?item=`；全程无 pageerror、无 console error；宿主结束前存活并由脚本 `SIGTERM` 停止。
9. **GIF**：编码成功——1200×750、189 帧（源视频 25.4s）、时长 18.9s、速度 1.5×、结尾停留 2s、527,047 字节（<5 MiB）；抽帧人工核验覆盖列表 / 表格 / 看板 / 详情编辑+嵌入视图 / 决策已回答，无敏感 token。

## 真机暴露并修复的前端缺陷

1. **宿主无法加载客户端插件**：`@matter/ui-matter` 的 `.` 导出原指向 `src/client/apply/index.ts`（含 TSX），宿主 Loader 报 `ERR_UNKNOWN_FILE_EXTENSION .tsx`；新增无副作用 host 入口 `src/host.ts` 并让 `package.json` 的 `.` 导出指向它（`dsh.client` 仍指向浏览器入口），补 `tests/host.spec.ts`。
2. **主区点击行不进入文档详情**：`MatterMainPage` 原只写 `?item=` 查询参数，主区仍停留在列表；补齐主区内导航（详情同键替换主区、返回列表、URL 查询同步、初始 `?item=`/`/items/:id` 识别），补 `matter-main-page.spec.tsx` 用例。
3. **BlockNote 编辑面崩溃**：`BlockNoteSurface` 的 `useMemo` 创建 editor 后未 `return created`，`editor` 恒为 `undefined`，真机报 `useBlockNoteEditor was called outside of a BlockNoteContext provider or BlockNoteView component`；补 `return created`，并新增真实组件单测 `tests/blocknote-surface.spec.tsx`。
4. **表格更新时间显示原始时间戳**：`TableView` 对 `updatedAt` / `createdAt` 直接渲染 13 位毫秒值；改为经 `formatShortDate` 显示 `MM-DD`（与列表/看板一致），补 `views.spec.tsx` 断言。
5. **回答决策后顶部计数不更新**：回答决策卡后详情页 chip 仍显示「决策 待回答 1」；`DecisionPanel` 新增 `onAnswered` 回调，经 `DetailAside` 传至 `DocumentDetailPage` 更新决策 Item 状态与计数，补 `document-detail.spec.tsx` 断言。

## 证据文件

| 文件 | 内容 |
|---|---|
| `run-m3a.mjs` | 隔离宿主装配、seed、浏览器验证、截图、CDP 录屏与 GIF 编码脚本（token / Cookie 脱敏，失败也落盘） |
| `record.json` | 35 项断言、seed id、保存后的 `document.blocks`、决策回答结果、浏览器错误/警告、GIF 编码摘要 |
| `host-log.txt` | 宿主启动日志（launch token 已脱敏） |
| `gates.txt` | 本地门禁结果 |
| `screenshots/` | 6 张真机状态截图：`01-list.png`、`02-table.png`、`03-board.png`、`04-detail.png`、`05-embedded.png`、`06-decision.png` |
| 录制产物 | GIF 与原始帧/中间视频在 gitignored 路径 `.playwright-mcp/m3a-wp6/`（`m3a-demo.gif`、`demo.mp4`、`frames/`）；按 `record-browser-gif` 规范仅通过 `gh --attach` 附到 PR，不提交进分支 |

## 复现

```sh
pnpm --filter @matter/item-controller build
pnpm run build:client
node default-workspace/verification/M3a/run-m3a.mjs
```

可用 `--dsh <bin>`（或 `M2A_DSH_BIN`）、`--root <dir>`、`--evidence <dir>`、`--work <dir>` 覆盖；`--keep` 保留隔离目录排查。若 `playwright-core` 不在全局 npm 树，可设 `M3A_PLAYWRIGHT_CORE` 指向其安装目录。

## 偏差与范围说明

- 本机无 `orca` CLI（仅 `Orca.app`），且 Playwright 浏览器缓存为空；浏览器驱动使用全局 `playwright-core` 驱动系统 Chrome 无头实例。
- Playwright 内置 `recordVideo` 因缺少 `ffmpeg-mac` 不可用，未安装任何软件；改用 CDP `Page.startScreencast` 连续帧 + 系统 `ffmpeg` 拼装视频后交给 skill 的编码器；原始帧与中间视频保留在 `.playwright-mcp/m3a-wp6/` 供 QA。
- 数据由验证脚本通过真实 `matterItems` RPC 写入隔离宿主，浏览器只走真实 UI 与 HTTP 契约，无 mock 传输或测试专用 hook；宿主页面自带的 Playwright 之外，控制台仅有 1 条 BlockNote 关于宿主 viewport meta 缺 `interactive-widget=resizes-content` 的 warning（宿主页面配置，不属本包）。
- 首次加载时 DSH 首页会出现「无法创建默认工作区」toast 与预览版引导弹窗；脚本在进入 Matter 前完成引导关闭并等待 toast 消失，GIF 从 Matter 列表状态开始录制。
