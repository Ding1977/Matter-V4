# M2a 只读调研：最小 DSH Web 宿主 + `@matter/item-controller`

- 日期：2026-12-31
- 性质：只读调研（未改仓库代码、未安装依赖、未启动服务），唯一写入本文件
- 对照来源：
  - DSH 源码：`~/projects/dsh-src`（包版本 `0.4.0-alpha.1`，vendor cordis `4.2.2-alpha.3`）
  - 本机可运行的 rc.1 CLI：`/tmp/dsh-bots-rc1-cli/node_modules/.bin/dsh`（`dsh --version` = `0.4.0-rc.1`，cordis `4.3.0`、protocol `0.4.0-rc.1`）
  - v3 同构先例：`~/projects/matter-v3`
  - v4 现状：`docs/design/remote-contract.md`、`item-kernel-spec.md` §9、`product-plan.md` §6、根 `package.json`、`scripts/generate-typert.mjs`、`packages/item/item`、`packages/client/ui-matter`

---

## 1. 结论摘要

**结论：M2a 可行。** DSH 0.4 的 Typert Remote、`RemoteError`、`ctx.invocation.peer.principal`、webserver 路由、profile/bundle 挂载与 v3 使用的机制同构；v3 的 `issue-controller`、`realtime-controller`、`auth-host`、`dsh-bots` 与隔离验收脚本（r6）可直接当实现蓝图。v4 内核已经具备端口级 `readEvents` 事件重放与 18 个可序列化错误码，controller 主要是薄适配层。

**最大风险（按影响排序）：**

1. **生成器对 npm 安装的 protocol 不识别 `@Remote`（零 invocation 风险）**：v3 已踩过——npm 安装的 `@deepseek-ai/dsh-typert-protocol` 是外部 `.d.ts`，Typert analyzer 需要同 specifier 的 `declare module` 祖先才能认出 `Remote` 装饰器符号；v3 用 `tsconfig.host.json` 的 `paths` 指向 `typert-protocol-shim.d.ts` 解决（`~/projects/matter-v3/packages/api/llm-controller/typert-protocol-shim.d.ts` 注释、`packages/api/issue-controller/scripts/generate-typert.mjs` 同族做法见 `plugins/dsh-bots/scripts/generate-typert.mjs`）。v4 必须建等价 shim，否则生成 0 个 invocation。
2. **`lib/` 产物不提交与门禁顺序冲突**：`v4 .gitignore` 忽略 `packages/*/*/lib/`，而 Typert 生成器强制 `./typert` / `./remote` 导出的目标固定为 `./lib/typert.*`，v4 的 `verify-package-exports` 又检查导出目标文件必须存在。干净树上必须先跑“生成 + 编译”，`pnpm run packages` 才能绿；需要把生成/构建前置写进 M2a 的脚本与验收。
3. **版本基线错位**：v4 根已装 `@deepseek-ai/dsh-typert-generator@0.3.0-rc.2`（与 v3 根相同），cordis 已解析为 `4.3.0`；但 v4 尚未安装 `@deepseek-ai/dsh-typert-protocol`（`node_modules/@deepseek-ai` 只有 generator），且本机 `dsh-src` 是 `0.4.0-alpha.1`（vendor cordis `4.2.2-alpha.3`）、本机 rc.1 CLI 与 v3 用 `0.4.0-rc.1`（cordis `4.3.0`）。需要拍板钉哪个宿主版本；v3 内还出现过 rc.1/rc.2 protocol 副本分裂导致 `RemoteErrorDetailsMap` / `PrincipalMap` 声明合并失效的先例（`~/projects/matter-v3/packages/identity/auth-host/src/policy.ts` 注释）。
4. **`unknown` 字段与 Typert 严格 codec**：v4 内核的 `fields` / `derived` / `FieldPredicate.value` 都是 `unknown`；v4 已装 generator 0.3.0-rc.2 的 emitter 能把 `unknown` 投成 `z.unknown()`（`lib/index.js:3900`），但 v3 realtime dto 的注释明确写着“Typert descriptors reject `unknown`”（`~/projects/matter-v3/packages/api/realtime-controller/src/dto.ts:5`）。需要在 WP1/WP2 做一次生成实验确认；DTO 边界建议改成规范 `JsonValue` 或独立 DTO，避免直接暴露内核类型别名。
5. **前端真机验证成本**：`@matter/ui-matter` 目前是纯 TS mock 骨架（无 React、无 DSH client 依赖、无 `./client` 导出与构建产物、无 `cordis.patch.yml`）；M2a 验收第 6 条（浏览器里替换 mock 并做真实写入）需要补齐 DSH client 插件构建与依赖，工作量大于 controller 本身，应拆成单独工作包。

**建议的最小范围（M2a 核心）：**

- `@matter/item-controller`：DTO + 18 个错误码映射 + Typert 生成五份 exports 中的 host/remote 产物 + `ItemRemoteService`（`@Remote` 方法：get / list / create / update / attach / detach / setFields / derive / capabilities）+ Cordis host 插件（内存 store provider）+ SSE 路由 `GET /api/v1/events?since=N` + `actor` 从 `ctx.invocation.peer.principal` 推导。
- 单用户 `owner-only` 模式：两进程/两机器调用使用 DSH 自己的 launch token / Cookie（owner Peer）；`actor` 恒为服务端推导的 `user:owner`（或其他内部调用者 `system`）。**不**在 M2a 引入非 owner 身份与权限模型（Gateway 对任何非 owner Peer 都会强制走 `remoteAccess.decide`，没有 policy 会被拒，成本与 M6 重叠）。
- 验证用隔离 `DSH_HOME` + 临时 profile + `--dump-config` + 启 Web 宿主抓 token URL + `/connect` 换 API cookie + 另一进程用 `fetch` 调 `/api/matterItems/*` 与 `/api/v1/events?since=N`；浏览器前端验证放在第二个增量。

---

## 2. 逐条回答

### 2.1 依赖清单

**证据**：`~/projects/matter-v3/packages/api/issue-controller/package.json`、`~/projects/matter-v3/packages/api/realtime-controller/package.json`、`~/projects/matter-v3/packages/identity/identity/package.json`、`~/projects/matter-v3/packages/identity/auth-host/package.json`；`~/projects/dsh-src/packages/typert/*/package.json`；`~/projects/matter-v4/package.json`、`pnpm-lock.yaml`、`node_modules/@deepseek-ai`。

**v3 各包的 `@deepseek-ai/*` 声明：**

| v3 包 | `peerDependencies` | `devDependencies` |
|---|---|---|
| `issue-controller` | `@deepseek-ai/cordis: ~4.3.0`；`@deepseek-ai/dsh-typert-protocol: >=0.3.0-rc.2 <0.5.0` | `cordis ~4.3.0`；`dsh-typert-generator 0.3.0-rc.2`；`dsh-typert-protocol 0.4.0-rc.1` |
| `realtime-controller` | `cordis ~4.3.0`；`protocol >=0.3.0-rc.2 <0.5.0` | `cordis ~4.3.0`；`protocol 0.4.0-rc.1`；`@types/node ^24.0.0` |
| `identity` | 无 | `dsh-typert-protocol 0.4.0-rc.1`（只用于 `declare module PrincipalMap` 的类型） |
| `auth-host` | `cordis ~4.3.0` | `cordis ~4.3.0`；`dsh-typert-protocol 0.4.0-rc.1`；`dsh-api-remote-access 0.4.0-rc.1`；`dsh-client-connection 0.4.0-rc.1`（用于 `Peer` / `ConnectionAuthentication` 类型） |
| v3 根 | — | `dsh-typert-generator 0.3.0-rc.2`（与 v4 一致） |

**dsh-src 0.4.0-alpha.1 各包版本：**

- `@deepseek-ai/dsh-typert-protocol` = `0.4.0-alpha.1`，peer：`cordis workspace:~`、`@deepseek-ai/dsh-error workspace:*`，依赖 `zod 4.6.6`、`dsh-brand`、`dsh-util-values`
- `@deepseek-ai/dsh-typert-generator` = `0.4.0-alpha.1`，依赖 `typescript ^6.0.3`，peer `cordis`
- `@deepseek-ai/dsh-host-webserver` = `0.4.0-alpha.1`，peer `cordis`（`register` 路由接口与 v3 使用的结构一致）
- `@deepseek-ai/dsh-api-gateway`、`dsh-api-remote-access`、`dsh-client-connection`、`dsh-host-authentication-token` 均为 `0.4.0-alpha.1`
- 本机 rc.1 CLI：`@deepseek-ai/dsh` `0.4.0-rc.1`、`cordis` `4.3.0`、`dsh-typert-protocol` `0.4.0-rc.1`
- dsh-src 的 `vendor/cordis` = `4.2.2-alpha.3`（与 rc.1 的 cordis 4.3.0 不同）

**v4 现状：**

- 根 devDeps：`@deepseek-ai/dsh-typert-generator: 0.3.0-rc.2`；锁文件解析为 `0.3.0-rc.2(@deepseek-ai/cordis@4.3.0)`，`node_modules/.pnpm` 中已有 `@deepseek-ai+cordis@4.3.0`
- 没有 `@deepseek-ai/dsh-typert-protocol`、没有 `zod`（v4 的 `node_modules/@deepseek-ai` 只有 generator；`pnpm-lock.yaml` 里无 protocol）
- `@matter/item` 无任何外部依赖；`@matter/ui-matter` 只依赖 `@matter/item`

**v4 `@matter/item-controller` 建议的依赖清单：**

| 类别 | 包 | 版本 | 说明 |
|---|---|---|---|
| dependencies | `@matter/item` | `workspace:*` | 内核（`ItemService`、`MemoryItemStore`、`CapabilityRegistry`、`ItemError`、类型） |
| peerDependencies | `@deepseek-ai/cordis` | `~4.3.0` | 类型 `Context`；运行时靠 DSH linked-dir peer 规则用宿主同一副本（`dsh-src/packages/boot/app-boot/README.md` “Linked directories”） |
| peerDependencies | `@deepseek-ai/dsh-typert-protocol` | `>=0.3.0-rc.2 <0.5.0`（照 v3）或直接钉 `0.4.0-rc.1` | `Remote`、`TypertRemoteService`、`RemoteError`、`PrincipalMap`、`RemoteErrorDetailsMap` 扩展点 |
| devDependencies | `@deepseek-ai/dsh-typert-protocol` | `0.4.0-rc.1` | 编译与测试必须安装；同时带来 `dsh-error` / `dsh-brand` / `dsh-util-values` / `zod` 传递依赖 |
| devDependencies | `@deepseek-ai/cordis` | `~4.3.0` | 测试里 `new Context()` |
| devDependencies | `@deepseek-ai/dsh-typert-generator` | `0.3.0-rc.2` | 与根 devDep 对齐（v3 controller 也写 0.3.0-rc.2） |
| devDependencies | `@types/node` | `^24.0.0` | 与根一致 |
| 可选 dev | `@deepseek-ai/dsh-client-connection` / `@deepseek-ai/dsh-api-remote-access` | `0.4.0-rc.1` | 只有当测试要直接 `new Peer` / 注册 policy 时才需要；v3 controller 本身没引，靠结构化接口 + `ctx.get()`；M2a 若走 owner-only 可不引 |

- **M2a 不需要**：`zod`（DTO 校验由 Typert 生成）、`@matter/matter-http-client`（M2a 不做远程 provider，`remote-contract.md` §6）、`@deepseek-ai/dsh-api-gateway` / `dsh-api-remote-access` / `dsh-host-webserver`（v3 controller 用结构化 slice 不 import 宿主实现类型；SSE 路由类型参考 `~/projects/matter-v3/packages/api/realtime-controller/src/sse.ts` 的 `SseWebServer`）。
- **Cordis 依赖**：需要 `@deepseek-ai/cordis`（peer + dev，类型/测试）。与 v3 一致，版本 `~4.3.0`。注意 v4 根已经锁了 `cordis@4.3.0`，不会再新增版本。若选择以 dsh-src `0.4.0-alpha.1` 作为唯一验证宿主，需另测 vendor cordis `4.2.2-alpha.3` 的兼容（协议层不依赖 cordis 新 API，风险低但需拍板基线，见 §4）。
- **版本差**：v4 的 generator 版本与 v3 根完全一致（0.3.0-rc.2）；v3 controller 用的 protocol `0.4.0-rc.1` 与 cordis `~4.3.0` 在 v4 需要新增安装（v4 的 pnpm store 目前没有 protocol）。安装 `protocol@0.4.0-rc.1` 会带来 `zod@4.6.6` 等传递依赖，这是 M2a 首次 `pnpm install` 的增量。

### 2.2 Typert 契约生成

**证据**：`~/projects/matter-v4/scripts/generate-typert.mjs`；`~/projects/matter-v3/scripts/generate-typert.mjs`；`~/projects/matter-v3/packages/api/issue-controller/scripts/generate-typert.mjs`、`realtime-controller/scripts/generate-typert.mjs`；`~/projects/matter-v3/plugins/dsh-bots/scripts/generate-typert.mjs`；`~/projects/dsh-src/packages/typert/generator/src/workspace.ts`、`analyzer.ts`；v4 已装的 `node_modules/@deepseek-ai/dsh-typert-generator/lib/index.js`；v3 `tsconfig.host.json`、`packages/api/llm-controller/typert-protocol-shim.d.ts`。

**v4 根脚本 vs v3：**

- 两边的根 `scripts/generate-typert.mjs` **逐字相同**：

```js
const root = findWorkspaceRoot(process.cwd())
const generator = new WorkspaceTypertGenerator(root, { checkDiagnostics: false, rejectBuildOutputs: true })
const artifacts = generator.generate(undefined, ['host'])
writeWorkspaceArtifacts(root, artifacts)
```

- v3 controller 包内 `scripts/generate-typert.mjs` 只有一行转发：`import "../../../../scripts/generate-typert.mjs"`（让包内 `pnpm run generate:typert` 能从包目录向上找到 workspace 根）。
- v3 `plugins/dsh-bots/scripts/generate-typert.mjs` 是另一种形态（不在 `packages/` 下的独立插件）：建临时 workspace，复制 `package.json`/`tsconfig.json`/`src`，自写最小 `tsconfig.host.json`（含 `references` 与 `paths: { '@deepseek-ai/dsh-typert-protocol': ['./typert-protocol-shim.d.ts'] }`），调用 `generateContributors(['host'])` 后拷贝 5 个产物到 `lib/`。**如果 controller 放 `packages/api/item-controller`，不需要这个变体**，直接复用根脚本即可；它的 shim 思路仍要抄。
- v4 已装的 generator `0.3.0-rc.2` 与 dsh-src `0.4.0-alpha.1` 的发现/校验逻辑一致：都从 `tsconfig.host.json` 的 `projectReferences` 读包（`lib/index.js:466-469` / `analyzer.ts:531-580`），只认 `packages/`（或 `vendor/`）下的项目；`generate()` 会对每个有 Typert surface 的包 emit 并 `validateExport()`。

**生成器对 controller 包的要求（缺一不可）：**

1. **tsconfig**：根 `tsconfig.host.json` 增加 `references: [{ "path": "./packages/api/item-controller" }]`（当前为空 `[]`）；controller 包有独立 `tsconfig.json`（v3 范式：`composite: true`、`declaration: true`、`outDir: "lib"`、`rootDir: "src"`、`rewriteRelativeImportExtensions: true`、`allowImportingTsExtensions: true`；v4 根 tsconfig 的 `noEmit: true` 要覆盖为 `false`）。
2. **paths**：根 `tsconfig.host.json` 的 `paths` 增加 `@matter/item-controller` → `./packages/api/item-controller/src/index.ts`（`@matter/item` 已有 source 映射，满足 `rejectBuildOutputs`：禁止分析时加载 `lib/`）。
3. **protocol shim**：根 `tsconfig.host.json` 的 `paths` 增加 `@deepseek-ai/dsh-typert-protocol` → 一个 shim `.d.ts`（如 `packages/api/item-controller/typert-protocol-shim.d.ts` 或放到共享位置）。shim 只需声明生成器 key 的 4 个符号身份（`RemoteError`、`TypertRemoteService`、`Remote`、`RemoteErrorDetailsMap`，照 v3 shim；v4 generator 还需要 `RemoteError` 的构造形状与 `TypertRemoteService.ctx`，直接用 v3 那份内容即可）。仅生成期使用，编译/运行仍解析 npm 的 `0.4.0-rc.1` 包。
4. **package.json 的 `exports` 五份**（照 v3 范式，`remote-contract.md` §3）：

```jsonc
"exports": {
  ".":        { "types": "./src/index.ts",       "default": "./src/index.ts" },
  "./types":  { "types": "./src/dto.ts",         "default": "./src/dto.ts" },
  "./host":   { "types": "./lib/host.d.ts",      "default": "./lib/host.js" },
  "./typert": { "types": "./lib/typert.host.d.ts","default": "./lib/typert.host.js" },
  "./remote": { "types": "./lib/typert.remote-client.d.ts", "default": "./lib/typert.remote-client.js" }
}
```

5. **`files`**：必须包含生成器检查的 5 个文件：`lib/typert.host.js`、`lib/typert.host.d.ts`、`lib/typert.remote-client.js`、`lib/typert.remote-client.d.ts`、`lib/typert.remote-client.d.ts.map`（不包含时 `validateExport` 抛 `TypertAnalysisError: package files must include ...`）；运行还另需 `lib/host.js` 与相关 `lib/**/*.js`/`d.ts`（v3 `files` 写法可照抄）。
6. **`dsh` 元数据**：与生成器无关；供宿主加载使用（见 §2.3）。
7. **依赖**：`@deepseek-ai/dsh-typert-protocol@0.4.0-rc.1` 已安装（用于类型解析与运行时；无它时 `.`/`./host` 编译失败）。

**v4 现在能直接跑 `pnpm run generate:typert` 吗？**

- 命令本身可以执行（`node_modules/@deepseek-ai/dsh-typert-generator` 已安装；`findWorkspaceRoot` 能找到 v4 根，因为根有 `tsconfig.host.json` 和 `packages/`），但它会输出 `generate-typert: wrote 0 artifact(s)`：`tsconfig.host.json` 的 `references` 为空 → 没有任何 registration；且现有两个包无 `@Remote` / `@typert` surface、无 `./typert` 导出。`tsconfig.client.json` 不存在时 client face 被跳过（不影响 host face）。
- **不能生成 controller 契约**，因为 controller 包、references、paths、shim、protocol 依赖、exports/files 五份都还不存在。
- 结论：前置条件全部具备（WP1/WP2 完成后）即可生成；**首次成功前必须有一次依赖安装（`@deepseek-ai/dsh-typert-protocol@0.4.0-rc.1` 及其传递依赖）**，这是本次调研未执行的动作。

### 2.3 宿主与挂载

**证据**：`~/projects/dsh-src/apps/cli/README.md`、`~/projects/dsh-src/apps/cli/src/profile-boot.ts`、`~/projects/dsh-src/packages/boot/app-boot/README.md`、`~/projects/dsh-src/packages/bundle/web-app/{package.json,cordis.patch.yml,src/startup.ts,README.md}`、`~/projects/dsh-src/packages/util/official-bundles/src/bundles.ts`、`~/projects/dsh-src/packages/bundle/base/cordis.patch.yml`、`~/projects/dsh-src/packages/host/authentication-token/src/{index.ts,browser-auth.ts}`、`~/projects/dsh-src/packages/client/connection/src/{index.ts,rpc-host.ts,rpc.ts,authentication.ts,peer.ts}`、`~/projects/matter-v3/plugins/dsh-bots/cordis.patch.yml`、`~/projects/matter-v3/plugins/dsh-bots/audit-evidence-2026-12-28-r6/scripts/run-r6.mjs`、`~/projects/matter-v3/plugins/dsh-bots/audit-2026-12-28-r6-report.md`、`~/.dsh/profiles/web/package.json`。

**DSH 0.4 的 profile / bundle 机制：**

- profile 在 `$DSH_HOME/profiles/<name>/`：`package.json` 的 `dsh.profile.bundles` 是有序 bundle 名列表；`cordis.yml` 是空根（`[]`）；`cordis.patch.yml` 是用户自己的 patch 层（顶层 YAML 数组，可为 `[]`）。
- 每个 bundle 是声明了 `dsh.bundle.patch` 的包（字符串或列表，指向 `cordis.patch.yml` 类文件），层叠顺序：bundles（按列表顺序）→ profile 的 `cordis.patch.yml` → 启动参数 `--patch <file>` overlay → `$DSH_HOME/cordis.patch.yml`（home 层最高）。
- patch 条目语义：按 `id` 覆盖 `config`（整块替换）或 `disabled`；`insert` 插入新行，`name` 可以是包 specifier、导出子路径（如 `@matter/item-controller/host`）或相对路径；YAML 支持 `!!js` 表达式。`dsh --profile <name> --dump-config` 可打印合成后的完整行（r6 用它对 `ui-sidebar` 行做断言，见 `dump-config-two-column.txt`）。
- 加载兼容性：`app-boot` 对每个插件行校验 `engines.dsh`（优先）或 `peerDependencies` 中所有 `@deepseek-ai/dsh-*` 的 semver 对当前运行版本；不匹配则行被拒绝（`disabled: true`）、bundle 不匹配被跳过。v3 `dsh-bots` 声明 `engines.dsh: ">=0.4.0-alpha.1 <0.5.0"`，v3 controller 声明 protocol peer `>=0.3.0-rc.2 <0.5.0`（在 rc.1 实测能加载，见 r6 报告）。
- 包解析：bundle 从 dsh 安装解析；out-of-tree 插件从 profile 的 `node_modules` 解析（`pnpm`、`link:` 依赖或手工 symlink 均可；r6 用 `profile/node_modules/@matter/*` symlink 到仓库包目录，真实 web profile 用 `dependencies: {"@matter/*": "link:/path"}`）。**linked 目录**的导入按 peer 规则走 runtime table（`app-boot` README “Linked directories”）：controller 把 `cordis` 与 `dsh-typert-protocol` 列进 `peerDependencies`，运行时就会解析到宿主同一份副本，避免多副本 `Context` / `RemoteError` 问题。
- 生成产物注册：base 层加载 `@deepseek-ai/dsh-typert-registry`（`typert` 行）与 `@deepseek-ai/dsh-typert-loader`（`typert-loader` 行，web-app patch 覆写其 `config.packages: ['@deepseek-ai/dsh-file-reference']`）。loader 自动扫描 Loader 条目包并 import 其 `./typert`；对 subpath 行（如 `@matter/item-controller/host`）或非自动发现的包，要显式写进 `typert-loader.config.packages`（v3 r6 overlay 列出全部 `@matter/*-controller`；typert-loader README “Explicit entries for nested plugins”）。显式条目缺 `./typert` export 会加载失败。
- base 层已包含 `typert`、`typert-loader`、`typert-gateway`（`@deepseek-ai/dsh-api-gateway`）、`remote-access`（`@deepseek-ai/dsh-api-remote-access`）；web-app 层包含 `webserver`（默认 `127.0.0.1:3080`，读 `webStartup`）、`web-runtime`（`printUrl: true` / `openBrowser`）、`connection`（prefix `/api` 路由，`auth: 'required'`）、`authentication-token`（launch token 换 Cookie、`/connect` 换 API Cookie）、`typert-gateway` 的客户端侧行等。
- Web 模板 bundles：`['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app']`（`official-bundles/src/bundles.ts:14-15`）。
- **启动命令**（`web-app/src/startup.ts` + README）：`dsh --profile <name> [--patch <overlay.yml>] --no-open --port <port>`；`--port 0` 由 OS 分配（r3 先例 `--port 0`；r6 先用 `net` 找空闲端口再传 `--port`）；`--host` 只接受具体 IPv4/IPv6 字面量，拒绝 wildcard；什么也不传默认 `127.0.0.1:3080`；启动后 stdout 出现 `dsh web: http://127.0.0.1:<port>/?token=<launch-token>`（r6 `startWeb` 用正则 `/http:\/\/127\.0\.0\.1:(\d+)\/\?token=([^\s]+)/` 捕获）。

**v3 是怎么跑起来的：**

- 真实 `~/.dsh/profiles/web/package.json`：`dsh.profile.bundles` 含 `@deepseek-ai/dsh-base`、`@deepseek-ai/dsh-web-app`、`@matter/ui-matter`、`@matter/dsh-bots`、`@matter/ui-workspace-hub`、`@matter/ui-agent-channel` 等；`dependencies` 里 `@matter/issue-controller`、`@matter/realtime-controller` 等指向 `link:/Users/dylan/orca/workspaces/matter-v3/real-profile-build/packages/...`（构建产物目录副本）。
- 9 个 controller 不是 bundle，而是通过 overlay（`plugins/dsh-bots/audit-evidence-2026-12-28-r6/overlay.yml`）：
  - `typert-loader.config.packages` 显式列出每个 `@matter/*-controller`（连同 `@deepseek-ai/dsh-file-reference`）；
  - `insert` 行 `name: '@matter/issue-controller/host'`、`name: '@matter/realtime-controller/host'`，配置 `workspaceId: default` 与 `remote: { url, tokenEnv }`。
- 启动：`spawn(DSH, ['--profile', PROFILE_NAME, '--patch', overlay, '--no-open', '--port', String(port)])`，环境带 `HOME`/`DSH_HOME`（隔离临时目录）与凭据环境变量（`run-r6.mjs` 的 `startWeb`）；`--dump-config` 先验证合成树。
- v3 客户端插件（`@matter/ui-matter`、`@matter/dsh-bots` 等）是 bundle：package.json 有 `dsh.bundle.patch: "./cordis.patch.yml"`，`cordis.patch.yml` 里 `insert` 一行 `name: '@matter/ui-matter'`；`dsh.client.platform: 'web'`、`exports "./client"` 指向构建出的 `lib/client.js`；浏览器 bundle 由 `scripts/build-client.mjs` 用 esbuild 打成 CJS（`~/projects/matter-v3/packages/client/ui-matter/package.json`、`scripts/build-client.mjs`）。

**v4 controller 挂进宿主需要哪些文件：**

| 文件 | 内容 |
|---|---|
| `packages/api/item-controller/package.json` | 五份 exports（见 §2.2）+ `files` + `peerDependencies`（cordis、protocol）+ devDeps；可选 `engines.dsh: ">=0.4.0-alpha.1 <0.5.0"`；若做成 bundle：`"dsh": { "manifestVersion": 1, "bundle": { "patch": "./cordis.patch.yml" } }`；若也写 `dsh.plugin: true`，`src/index.ts` 必须满足 `verify-plugin-entry-exports`（导出 `apply` 或 default service，不能两者都有；`name` 必须字符串字面量） |
| `packages/api/item-controller/cordis.patch.yml` | `- insert: [{ id: matter-item-controller, name: '@matter/item-controller/host', config: {} }]`（bundle 方式；若不用 bundle，则把这段 `insert` 放到 profile 的 `cordis.patch.yml` 或 overlay） |
| `packages/api/item-controller/src/host.ts` | Cordis 函数插件：`export const name = 'matter-item-controller'`、`export const inject = [] as const`、`export function apply(ctx, config)`；本地模式组装 `MemoryItemStore` + `CapabilityRegistry`（`registerBuiltinCapabilities`）+ `EventBus` + `ItemService`，`ctx.provide('item', service)`（规格 §9 的 `ctx.item` 服务），再 `new ItemRemoteService(ctx, backend, resolveCaller)`；`ctx.inject(['webServer'], …)` 注册 SSE 路由（生命周期绑在 webServer 上，`webCtx.effect`） |
| 根 `tsconfig.host.json` | `references` 加 controller 包；`paths` 加 `@matter/item-controller` 与 protocol shim |
| 宿主 profile | 隔离 `DSH_HOME/profiles/<name>/package.json`：`dsh.profile.bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', '@matter/item-controller']`（或在 profile `cordis.patch.yml` / overlay `insert` 行 `@matter/item-controller/host`）；`cordis.patch.yml: []`；`node_modules/@matter/item-controller` → `link`/symlink 到包目录；覆盖 `typert-loader` 的 `config.packages` 加 `'@matter/item-controller'`（注意 patch 覆盖整块 config，要重述 `'@deepseek-ai/dsh-file-reference'`）；使用构建后的 `lib/host.js` 等（`.ts` 源码直接加载对 Node/相对扩展名有要求，v3 先例走 `lib`） |
| `@matter/ui-matter`（前端） | 若要进宿主：需 `dsh.bundle.patch` + `cordis.patch.yml`（insert 一行 `@matter/ui-matter`）、`dsh.client.platform: 'web'`、`exports "./client": "./lib/client.js"`、构建产物 `lib/client.js`、React 与 DSH client 依赖、加入 `dsh.profile.bundles`（当前 v4 只有 `dsh.client.entry`，且 exports 只有 `.`，还触发不了 DSH 的 dual-face 规则 `isDualFacePackage`：需要 `./client` 子路径导出） |

### 2.4 SSE 路由

**证据**：`~/projects/matter-v3/packages/api/realtime-controller/src/{sse.ts,visibility.ts,caller.ts,host.ts,remote.ts,service.ts,dto.ts,remote-sse-proxy.ts,remote-backend.ts}`；`~/projects/dsh-src/packages/host/webserver/src/{index.ts,types.ts}`；`~/projects/dsh-src/packages/client/connection/src/index.ts`；`~/projects/matter-v4/packages/item/item/src/{store.ts,events.ts}`。

**v3 `sse.ts` 如何把 `/api/v1/events?since=N` 注册到 DSH webserver：**

- `SSE_PATH = '/api/v1/events'`。
- 定义结构化 slice `SseWebServer = { register(route: { kind: 'exact'; path: string; auth?: 'anonymous' | 'required' | 'deny'; handler: (req, res) => void | Promise<void> }): () => void }`（不 import `@deepseek-ai/dsh-host-webserver`，直接用 `ctx.webServer`，编译期零新增宿主依赖）。
- `registerSseRoute(deps, webServer)` 调用 `webServer.register({ kind: 'exact', path: SSE_PATH, auth: 'anonymous', handler })`；`createSseHandler` 自己校验 PAT（`Authorization: Bearer`）或 `matter_session` cookie，`401/403/405/500` 手写 JSON，并设置 SSE 响应头（`content-type: text/event-stream; charset=utf-8`、`cache-control: no-cache`、`connection: keep-alive`、`x-accel-buffering: no`）。
- handler 解析 `since = Number(url.searchParams.get('since') ?? '0')`（非有限或 <=0 归 0）；`res.on('close', () => abort.abort())`；15s 心跳 `: ping\n\n`（`unref`）；`for await (const frame of service.follow({ since, signal, pollMs, now, visible }))` 逐帧写 `sseFrame(frame)`：`id: ${seq}\nevent: ${type}\ndata: ${JSON.stringify(frame)}\n\n`；写背压等待 `drain`；客户端断开时结束。
- 挂载：`host.ts` 的 `withWebServer(ctx, cb)` → `ctx.inject(['webServer'], (webCtx) => { webCtx.effect(() => registerSseRoute(...), 'matter-realtime-controller: SSE route') })`；路由清理随 webserver 做 effect 释放。本地模式只需 `webServer` 存在；无 webserver（CLI/Electron）时 SSE 不注册，`matterEvents/follow` 这个 Typert stream 方法仍在。
- v3 的 `RealtimeService.follow` 是轮询循环（`pollMs` 默认 500，`createEventStream(db).poll({ since, limit, visible })`，批次为空就 sleep；`reset` floor 时发一次 reset 帧），不保存连接态订阅表；`source` 的 `visible` 在每帧/每批调用。
- DSH 0.4 alpha 的 `WebRoute`（`packages/host/webserver/src/index.ts:109-120`）与 v3 的 slice 形状一致：`kind: 'exact' | 'prefix'`、`path`、`handler(req, res, peer?)`、`auth?: 'anonymous' | 'required' | 'deny'`（默认 `required`）；`register` 返回 disposer，重复 path 抛错。匹配顺序 exact 全表 → 最长 prefix → fallback，所以 exact `/api/v1/events` 能优先于 connection 的 prefix `/api` 路由（v3 已实测同构）。
- 注意 DSH connection 对 `auth: 'anonymous'` 仍执行 source 检查（Host/Origin，见 `connection/src/index.ts` 的 `webserver/authorize`：`isTrustedRequest` 不过直接 403；`anonymous` 跳过认证但仍执行 `isTrustedApiRequest`）；对 `auth: 'required'` 则要求可用 Peer（cookie/token 认证后 `peer` 作为 handler 第三参传入）。

**v4 的 controller 要照搬哪些部分：**

- 照搬：`SSE_PATH`、`sseFrame`、SSE 响应头、15s heartbeat、`since` 解析、`abort`/`res.on('close')`、背压 `drain`、`registerSseRoute` 与 `ctx.inject(['webServer']) + webCtx.effect` 挂载模式、`SseWebServer` 结构化接口。
- 替换：数据源不查 SQLite，而用 v4 内核端口 `ItemStore.readEvents({ since, limit, itemId })`（`packages/item/item/src/store.ts:24-33, 240-252`：`seq > since` 升序、返回 `{ events, next? }`；`StoredEvent` = `{ seq, kind, itemId, payload }`，4 种 kind `item/created`、`item/updated`、`capability/attached`、`capability/detached`，payload 自带给 `actor`、`at`、`requestId?` 与 `item`/`changed`/`itemId`/`capabilityId`）。轮询循环照 v3 `follow`（`pollMs ?? 500`、`limit` 可用 100 或 500、空批 sleep、`signal` 取消）。
- 帧 DTO 建议照 v3 的 `EventFrameDto` 风格（`{ seq, type, itemId, ... }`，或更贴近内核：`{ seq, type, itemId, payload }`）；注意 `payload` 里含 `item` 快照 / `changed` / `actor` / `at` / `requestId`，都已是 JSON-safe（M1 序列化测试覆盖）。`item/created` 与 `item/updated` 的 payload 是联合类型，Typert 若同时把帧 DTO 用于 `@Remote({ mode: 'stream' })` 时要注意生成器的联合/判别支持（建议把 payload 以内核 `StoredEvent` 的判别联合或 `payloadJson: string` 过边界；SSE 本身只做 `JSON.stringify`，不经过 Typert codec，所以 SSE 不受限制；若同时暴露 Remote stream 方法则受生成器约束，见 §4）。
- 鉴权：v3 用 `auth: 'anonymous'` 是因为它必须自校验 Matter 自己的 PAT / `matter_session` cookie（多用户、自建 identity）。v4 M2a 单用户、没有自建 identity，建议改 `auth: 'required'`：由 DSH `connection` 的 `webserver/authorize` 做 Host/Origin + Cookie/Token 认证并传 `peer`（owner）；handler 里再拿 `peer?.principal` 推导 actor / 可见性。浏览器 EventSource 原生携带同源 Cookie；两进程/两机器验证用 `/connect` 换到的 API Cookie（见 §2.7）。若坚持照抄 v3 `anonymous`，需要自己写 cookie 解析与校验，徒增维护面且没有权限模型收益。
- 远程模式（`remote-sse-proxy` / `remote-backend`）：M2a 不做（`remote-contract.md` §6 先本地 provider）；v3 的代理只透传 `authorization`、`cookie`、`last-event-id` 到上游（`remote-sse-proxy.ts`），留待后续 M6/部署阶段。

**行级可见性 v3 怎么做：**

- `visibility.ts` 的 `eventVisible(db, workspaceId, caller, event)`：
  1. `entityTeamVisible(db, { workspaceId, userId, role }, event.entity.kind, event.entity.id)` 先按团队范围过滤；
  2. 非 `document` 事件直接放行；
  3. 文档事件查记录：不存在/别的 workspace/已删除 → 拒；
  4. `visibility !== 'private'` → 放行；
  5. 私有文档查 `hasResourceGrant(document.viewPrivate)`，再交给 `decideRequest({ role, action: 'document.viewPrivate', scopes, granted })` 做角色矩阵 + token scope 判定。
- SSE handler 的 `visible` 每个事件都重新 `callerOf(req, deps)` 与 `canView(caller)`（role 与 token scope 从请求头/cookie 重新解析，撤销下一帧生效），再 `eventVisible` 与 `service.canSeeChannelEvent`（channel/handoff 事件按参与者过滤）；`remote.ts` 的 `frameVisible` 在输出端再检查一次（防后端适配器丢过滤器）。
- v4 现状：`item-kernel-spec.md` §9 与 `remote-contract.md` §9 都把权限模型推到 M6；M2a 没有 team / 私有资源 / 角色矩阵数据。建议 controller 暴露 `EventVisibility = (frame/event, caller) => boolean` 钩子，M2a 默认实现为放行（仅 owner，单用户），SSE 每帧调用一次该钩子（占位），M6 权限插件替换实现；在报告/README 里显式写“M2a 单用户无行级过滤，M6 接入权限插件”。不要把 v3 的 `@matter/authorize`、`@matter/team`、`teamScopeVisible` 硬搬（v4 没有这些模型）。

### 2.5 actor 推导

**证据**：`~/projects/matter-v3/packages/identity/identity/src/index.ts`（`actorOfInvocation`、`PrincipalMap` 声明）、`~/projects/matter-v3/packages/identity/auth-host/src/index.ts`（`AuthenticationProvider` + `new Peer(ctx, { principal: matter-member })`）、`~/projects/matter-v3/packages/api/realtime-controller/src/caller.ts`（`identityOf`）；`~/projects/dsh-src/packages/typert/protocol/src/{types.ts,principal.ts,index.ts}`、`~/projects/dsh-src/packages/client/connection/src/{authentication.ts,peer.ts,rpc.ts,rpc-host.ts}`、`~/projects/dsh-src/packages/api/gateway/src/index.ts`、`~/projects/dsh-src/packages/typert/protocol/README.md`（“Identifying the caller and admitting non-owner callers”）。

**v3 `actorOfInvocation` 怎么看调用上下文：**

- 输入是 `ctx.invocation`（`Context["invocation"]`，即 `RemoteInvocation | undefined`），读 `invocation?.peer.principal`：
  - 无 invocation（进程内调用、测试、直接插件使用）或 `principal.kind === 'owner'` → 返回 `fallback`（部署 owner 的 `ActorContext`）；
  - `principal.kind === 'matter-member'` → `{ kind: 'member', actorId: member.memberId, workspaceId: member.workspaceId }`；
  - 其它 principal kind → **抛错** `PrincipalError('identity/unknown-principal')`（不静默降级成 owner）。
- v3 的非 owner principal 来自 `matter-member` 这个 `PrincipalMap` 声明合并（`packages/identity/identity/src/index.ts` 的 `declare module "@deepseek-ai/dsh-typert-protocol" { interface PrincipalMap { "matter-member": MatterMemberPrincipal } }`）；Host 在 `auth-host/src/index.ts` 注册 `connection.authentication.register({ authenticate(request) { ... } })`，用 PAT/会话 cookie 验证后 `new Peer(ctx, { principal: { kind: 'matter-member', ... } })` 返回给 Connection。`realtime-controller` 的 `identityOf` 同理，额外读 role/scopes（`caller.ts`）。

**DSH 0.4 里对应的机制：**

- `PeerScope.principal`（`packages/typert/protocol/src/types.ts:447-468`）：注释明确“Caller identity fixed at creation by in-process Host code; no wire field can set it.”；`PrincipalMap` 可声明合并（内建只有 `owner: { kind: 'owner' }`）。
- `ConnectionAuthentication`（`packages/client/connection/src/authentication.ts`）是有序凭证验证注册表；`AuthenticationProvider.authenticate(request)` 返回 provider 拥有的 `PeerScope` 或 `undefined`；`Peer`（`peer.ts`）构造时固定 principal、`PeerScope.signal` 在内核销毁时 abort。
- `HostConnectionService`（`rpc-host.ts`）在 `webserver/authorize` 里执行 source 检查 + `authentication.authenticate(facts)`，把 Peer 挂到请求路由；`/api` 路由 `auth: 'required'` 的 handler 拿到 `peer`，同时创建 `browserPeer` 作为 in-process 可信调用者的 owner Peer（`createPeer({ principal })` 是 in-process API）。
- Gateway `prepareInvocation`（`gateway/src/index.ts:770-840`）：先用 `request.peer` 构造 `GatewayInvocation`，再 `receiverContext.extend({ invocation })` 绑定到 `this.ctx.invocation`；因此 `ItemRemoteService` 方法内 `this.ctx.invocation?.peer.principal` 就是该调用的固定 principal。
- `principalOf(invocation)`（`protocol/src/principal.ts`）：非 owner 返回 principal，owner 或非 Remote 调用返回 `undefined`，可用于“只记录非 owner 调用者”的场景（v4 的 actor 必填，所以 v4 要自己给 owner 映射一个 actor）。
- 没有任何 wire 字段能设置 `principal`（protocol README 与 `types.ts` 注释）；客户端只能提供 args。

**v4 M2a 以最小代价做到“actor 不可由客户端伪造”：**

1. **DTO 不出现 `actor` 字段**：`CreateItemRequest`、`UpdateItemRequest` 等请求类型只声明业务字段（title/status/parentId/fields/expectedRev/requestId 等）；内核 `CreateInput`/`UpdatePatch` 等带 `actor` 的类型不放上 Remote 签名。写方法内部 `const actor = resolveCaller(this.ctx.invocation)` 拼出带 actor 的内核输入。
2. **resolver 只信 `ctx.invocation.peer.principal`**（照 v3 `actorOfInvocation` 形状）：

```ts
type Caller = (invocation: Context["invocation"]) => string // 内核 Actor: user:<id> | bot:<id> | system

// 无 invocation / owner → "user:owner"（内部系统调用另走 system，不经 Remote）
// 自定义 principal kind（未来 matter-member / item-bot）→ user:<id> / bot:<id>
// 其它未知 principal → 抛 RemoteError("identity/unknown-principal", ..., { principalKind })
```

   M2a 单用户模式下只会命中 `owner`（两进程/两机器的 DSH Cookie/Token 都是 owner Peer），所以实际 actor 恒为 `user:owner`。若 M2a 不做 `PrincipalMap` 扩展，resolver 仍然要以 `principal.kind` 分支并拒绝未知 kind，为后续扩展留缝。
3. **明面上的不伪造证据（双保险）**：
   - 顶层 args 只允许声明过的参数名：Gateway `assertExactArguments`（`gateway/src/index.ts:1607-1633`）发现多余字段直接 `gateway/arguments-invalid`；
   - 对象内多余字段：Gateway `validateArguments`（`1642-1655`）用生成 codec `parse`，DTO 未声明的字段被剥离（`gateway` README 明确“Typert-compiled codecs drop undeclared object fields”），所以 `request.actor = "user:fake"` 到不了 controller；
   - principal 只在 Host 创建 Peer 时固定（`PeerScope.principal` 注释），wire 无字段可写。
4. **M2a 要不要做非 owner 身份（bot / user 区分）？** 建议**不做**，理由：
   - Gateway 对任何非 owner Peer 的调用在 `prepareInvocation` 里强制查 `remoteAccess.decide({ principal, action, resources, args })`（`gateway/src/index.ts:783-811`）；没有注册 policy 会 `no-allow` / 直接拒绝，要额外实现 `AuthenticationProvider` + PrincipalMap 声明 + `remoteAccess.registerPolicy`（v3 `auth-host` 全套）；
   - 非 owner 走的路径还涉及 `/api` 的匿名/认证边界、`$events` 转发权限等，属于 M4 bots / M6 权限范围的基建；
   - M2a 验收只要求“actor 不可伪造”，owner-only + resolver 分支 + 严格 codec 剥离已可验证。若老板要求能看出不是伪造的 owner，可在测试里用 in-process Gateway 调用注入伪造 principal（需一个 allow-all 的测试 policy）验证 resolver 输出与未知 principal 拒绝，另记一个“最小 bot PAT 身份”待办。
5. **测试建议**：单测直接调 `resolveCaller(undefined)`、`resolveCaller({ peer: { principal: { kind: 'owner' } } } as ...)`、`resolveCaller({ peer: { principal: { kind: 'matter-member', ... } } })`、未知 kind 抛错；集成测试用生成 codec 对 `{ title, actor: 'user:fake' }` 做 parse 断言 `actor` 被剥离；真机测试在 HTTP body 的 `payload.args.request` 加 `actor` 并断言 SSE 事件 `actor = user:owner`（见 §2.7）。

### 2.6 错误映射

**证据**：`~/projects/dsh-src/packages/typert/protocol/src/{remote-error.ts,types.ts,principal.ts}`、`~/projects/dsh-src/packages/api/gateway/src/remote-error-codes.ts`、`~/projects/dsh-src/packages/api/remote-access/src/types.ts`、`~/projects/matter-v3/packages/api/issue-controller/src/{remote.ts,errors.ts}`、`~/projects/matter-v4/packages/item/item/src/errors.ts`。

**DSH 0.4 的 `RemoteError` / `RemoteErrorDetailsMap`：**

- `RemoteError<Code extends RemoteErrorCode>`（`protocol/src/remote-error.ts`）继承 `HarnessError`，字段 `code`、`message`、`details: RemoteErrorDetailsMap[Code]`，带 `isDSHRemoteError: true` 结构标记（跨副本/跨 realm 用 `remoteErrorOf(value)` 识别，不等 `instanceof`）。
- `RemoteErrorDetailsMap` 是可声明合并的接口（`protocol/src/types.ts:103-113`），protocol 包内置 3 条：`gateway/bad-request`、`gateway/cancelled`、`gateway/internal`；gateway 包（`remote-error-codes.ts`）合并了 21 个 `gateway/*` 基础设施码（`gateway/arguments-invalid`、`gateway/input-invalid`、`gateway/service-unavailable` 等，details 为 `{ endpoint: string; field?: string }`）；remote-access 包合并 `remote-access/denied`（details `{ action, reason }`）。`RemoteErrorCode = keyof RemoteErrorDetailsMap`。
- 跨副本注意：v3 注释记录过 rc.1/rc.2 protocol 版本分裂导致某包的 `RemoteErrorDetailsMap`/`PrincipalMap` 声明合并失效（`auth-host/src/policy.ts`），v4 必须保证 controller 与宿主解析到同一份 protocol（`peerDependencies` + DSH linked-dir 规则，见 §2.1/§2.3）。

**v3 的声明与映射方式：**

- `issue-controller/src/remote.ts` 顶部：

```ts
declare module "@deepseek-ai/dsh-typert-protocol" {
  interface RemoteErrorDetailsMap {
    "issue/conflict": { readonly issueId: string; readonly rev: number }
    "issue/not-found": { readonly issueId: string }
    // ...
  }
}
```

- `errors.ts` 的 `issueFailureOf(error)`：domain 错误（`IssueError` / `StorageError`）→ 协议中立的 `{ code, message, details }`；
- `remote.ts` 每个 `@Remote` 方法包在 `translate(() => ...)` 里：`try { await run() } catch (e) { throw remoteErrorOf(e) }`，`remoteErrorOf` 把 `IssueFailure` 转成 `new RemoteError(failure.code as never, failure.message, failure.details as never)`；非 domain 错误原样抛（Gateway 收敛成 `gateway/internal` / `gateway/bad-request`）。
- `IssueError` 的 code/details 与 controller 的 `RemoteErrorDetailsMap` 形状在 v3 是两份手写（`errors.ts` 里 domain 错误，`remote.ts` 里 remote map）。

**v4 的 18 个错误码如何登记：**

- 内核 `packages/item/item/src/errors.ts`：

  - `ITEM_ERROR_CODES`（18 个）：`item/not-found`、`item/invalid`、`item/conflict`、`item/transition-invalid`、`item/cycle`、`item/parent-not-found`、`item/field-unknown`、`item/field-invalid`、`item/field-required`、`capability/unknown`、`capability/duplicate`、`capability/invalid`、`capability/dependency-missing`、`capability/already-attached`、`capability/not-attached`、`capability/in-use`、`capability/no-derive`、`capability/derive-failed`
  - `ItemErrorDetailMap` 为每个 code 定义了 `{ readonly ... }` 形状（`item/not-found: { itemId }`、`item/conflict: { itemId; rev }`、`item/transition-invalid: { itemId; from; to }`、`capability/dependency-missing: { capabilityId; missing: readonly string[] }` 等）；`ItemError` 含 `code`/`message`/`details` 与 `toJSON()`。

- 在 controller 里用 `declare module '@deepseek-ai/dsh-typert-protocol'` 登记 18 条。两种写法：
  - 方案 A（推荐，单一事实来源）：`interface RemoteErrorDetailsMap extends ItemErrorDetailMap {}`（`ItemErrorDetailMap` 是 interface，可被扩展；不复制 18 条，details 形状只在 `@matter/item` 一处）。需要在 WP1 用 `tsc` 实测 TS 声明合并 + 生成器/loader 的验证（`typert-loader` 只检查生成产物，不读源码声明；生成器分析 `RemoteError` 抛出点不需要 map 的细节，应无障碍）。
  - 方案 B（保底，照 v3）：在 `src/remote.ts` 或 `src/remote-errors.ts` 逐条展开 18 个 key（可带 JSDoc），并写测试断言 `Object.keys` 与 `ITEM_ERROR_CODES` 一一对应（防漏）。若方案 A 不通过，用 B。
- 映射函数 `itemFailureOf(error)`（放 `src/errors.ts`）：`if (error instanceof ItemError) return { code: error.code, message: error.message, details: error.details }`；不是 `ItemError` 返回 `undefined`（原样抛，或显式映射为 `gateway/bad-request`/`gateway/internal`，与 v3 保持“非 domain 错误原样抛交给 Gateway”一致更简单）。
- `translate` 包装：每个 `@Remote` 方法 `async` 调用内核，`catch` 后 `throw new RemoteError(failure.code, failure.message, failure.details)`（若方案 A/B 的声明合并正确，`failure.code` 已是 `ItemErrorCode`，在合并后的 `RemoteErrorCode` 联合里，不需要 v3 的 `as never`；若类型仍报错，再按需窄化，避免 `unknown` 强转以过 `verification` 门禁）。
- 未知 principal 的错误：如果 resolver 要抛错，新增一条自定义 code（例如 `'identity/unknown-principal': { readonly principalKind?: string }`，在 controller 的 `declare module` 里登记，因为 v4 没有 `@matter/identity` 包）；注意 `RemoteError` 的 code 必须在 `RemoteErrorDetailsMap` 里声明，否则类型不过。也可以只让测试通过内部抛普通 Error（Gateway 会转 `gateway/internal`），但客户端按 `code` 路由拿不到 `identity/unknown-principal`，不推荐。
- 客户端侧：`./remote` 生成的 `TYPERT_REMOTE` 类型里 `RemoteError` 的 details 会按声明合并后的 map 窄化（`RemoteFailure` 是按 code 判别的联合；生成产物不内联错误码表）。`v4 @matter/ui-matter` 以后接 remote client 时按 `error.code` 分支读 `error.details`，不解析 `message`（与 `remote-contract.md` §4 一致）。

### 2.7 最小宿主验证路径

**证据**：`~/projects/matter-v3/plugins/dsh-bots/audit-evidence-2026-12-28-r6/scripts/run-r6.mjs`（`startWeb`、隔离 profile、overlay、`--dump-config`）、`audit-evidence-2026-12-28-r6/scripts/probe-plugin.mjs`（Host 内调用 `ctx.get('matterIssues').create(...)`）、`~/projects/matter-v3/packages/api/issue-controller/scripts/host-smoke.ts`；`~/projects/dsh-src/packages/host/authentication-token/src/{index.ts,browser-auth.ts}`（`/connect`、根 `?token=` 换 cookie）；`~/projects/dsh-src/packages/client/connection/src/{rpc-host.ts,rpc.ts,rpc-schema.ts,api-request-trust.ts}`；`~/projects/dsh-src/packages/api/gateway/src/index.ts`；`~/projects/dsh-src/packages/bundle/web-app/src/startup.ts`；`/tmp/dsh-bots-rc1-cli`（rc.1 CLI 实测 `dsh --version` = `0.4.0-rc.1`）；`node ~/projects/dsh-src/apps/cli/lib/bin.js --version` = `0.4.0-alpha.1`。

**可用宿主二进制（本机现状）：**

- rc.1：`/tmp/dsh-bots-rc1-cli/node_modules/.bin/dsh`（`dsh --version` → `0.4.0-rc.1`；目录在 `/tmp`，是临时安装，可能被系统清理；v3 r6 用它验收；cordis 4.3.0 / protocol 0.4.0-rc.1）。
- alpha.1（dsh-src）：`node ~/projects/dsh-src/apps/cli/lib/bin.js`（`--version` → `0.4.0-alpha.1`；源码仓库已有 `lib/` 构建产物与 `apps/web/dist`；vendor cordis 4.2.2-alpha.3）。
- 二者都通过 `--profile <name>` 启动；`dsh-src` 的 `dsh --profile web` 会读真实 `$DSH_HOME`，所以验证必须把 `DSH_HOME` 指到临时目录，绝不能碰 `~/.dsh/profiles`。

**完整验证步骤（隔离，不碰真实 `~/.dsh`）：**

1. **准备隔离根与 profile**（照 r6 的 `ROOT/HOME/DSH_HOME/PROFILE` 结构）：

```sh
ROOT=$(mktemp -d)
export HOME="$ROOT/home" DSH_HOME="$ROOT/dsh-home"
PROFILE="$DSH_HOME/profiles/m2a"
mkdir -p "$PROFILE/node_modules/@matter" "$HOME"
printf '[]\n' > "$PROFILE/cordis.yml"
printf '[]\n' > "$PROFILE/cordis.patch.yml"
```

   `$PROFILE/package.json`（bundle 方式时 `bundles` 末位加 `@matter/item-controller`）：

```json
{
  "name": "dsh-profile-m2a",
  "private": true,
  "dependencies": {},
  "dsh": {
    "profile": {
      "bundles": [
        "@deepseek-ai/dsh-base",
        "@deepseek-ai/dsh-web-app",
        "@matter/item-controller"
      ]
    }
  }
}
```

   `ln -s "$REPO/packages/api/item-controller" "$PROFILE/node_modules/@matter/item-controller"`（或 `dependencies` 写 `link:` + `pnpm` 安装；r6 用 symlink）。确保 controller 包已 `tsc -b` 产出 `lib/host.js` 等（`.gitignore` 忽略 `lib/`，需本地构建；先跑 `pnpm run generate:typert` + 包编译）。
2. **overlay 覆盖 `typert-loader`**（Patch 会整块替换 config，重述 web-app 原来的值）：

```yaml
- id: typert-loader
  config:
    packages:
      - '@deepseek-ai/dsh-file-reference'
      - '@matter/item-controller'
```

   若 controller 不做 bundle，则用 overlay 的 `insert` 行 `- id: matter-item-controller` / `name: '@matter/item-controller/host'` / `config: {}`；两种方式都需要上面的 `typert-loader` 显式包列表。
3. **先看合成树（不启动、不绑定端口）**：

```sh
"$DSH_BIN" --profile m2a --patch "$ROOT/overlay.yml" --dump-config
```

   确认 `matter-item-controller` 行出现、`typert-loader.config.packages` 含 `@matter/item-controller`、没有 skipped bundle / 兼容性拒绝（stderr 检查）。r6 已验证同形态 paths。
4. **启动最小 Web 宿主**：

```sh
"$DSH_BIN" --profile m2a --patch "$ROOT/overlay.yml" --no-open --port 0
```

   （r3 用 `--port 0`；r6 先用 `net.createServer().listen(0)` 找空闲端口再传 `--port`，两者均可。默认端口 3080；`--host` 省略即 `127.0.0.1`，拒绝 `0.0.0.0`。）
   从 stdout 抓启动行：`dsh web: http://127.0.0.1:<port>/?token=<token>`（r6 正则）；记录 spawn → URL 出现耗时作为启动耗时（未实测，r3/r6 的等待上限是 90s，预期远小于此）。
5. **换 API Cookie（另一进程用）**：`GET /connect` 是 `authentication-token` 注册的匿名 exact 路由（`authorizeConnect`）：`GET http://127.0.0.1:<port>/connect?token=<launch-token>`（`interactions` 可省略，默认 `none`；带一次 `interactions=answer` 则可用于 `$events` 交互流，M2a 不用），成功返回 `302`，`location: ./api/remote.mux`，`set-cookie: <name>=<signed-v2>; ...`（cookie 名由 authority 派生，直接保存 `set-cookie` 原值最稳）。浏览器侧另有 `GET /?token=<launch-token>` → `303` + 浏览器 Cookie（给 SSE EventSource 用）。`Host` 头必须是 `127.0.0.1:<port>`（或绑定的具体 IP；`isTrustedApiRequest` 校验 Host，带上同源 `Origin` 更稳；无浏览器标记的纯 API 请求只要求 Host 匹配）。
6. **两进程远程调用（最轻的外部客户端，不依赖浏览器）**：DSH 的 `/api` wire 在 `rpc-host.ts` 的 `rpcFetchHandler` + Gateway `remoteRequest` 定义清楚：

   - `POST http://127.0.0.1:<port>/api/<namespace>/<method>`（如 `/api/matterItems/create`）
   - headers：`content-type: application/json`、`Cookie: <上一步的 cookie>`（可加 `origin: http://127.0.0.1:<port>`）
   - body：

```json
{
  "type": "client-request",
  "rpcId": "1",
  "method": "matterItems/create",
  "payload": { "args": { "request": { "title": "开一家店", "requestId": "r1" } } }
}
```

   - 响应：

```json
{ "type": "server-response", "rpcId": "1", "result": { "ok": true, "value": { "id": "ITM-1", "title": "开一家店", "status": "open", "rev": 1, "createdAt": 0, "updatedAt": 0, "parentId": null, "capabilities": [], "fields": {} } } }
```

     失败时 `result: { ok: false, error: { code, message, details } }`（`rpcErrorSchema`）。
   - `payload` 只能有 `args` 一个 plain-object 字段，`args` 的键必须与 Remote 方法参数名一一对应（`assertExactArguments`）：`create(request)` → `{ request: {...} }`，`get(id)` → `{ id: "ITM-1" }`，`list(query)` → `{ query: {...} }`；`TYPERT_REMOTE.methods[endpoint].parameters[].wire` 是权威。
   - 也可在 Node 侧 import 生成的 `@matter/item-controller/remote`（`TYPERT_REMOTE`，纯 `remote-info`），用 `method.input().create().parse(...)` / `method.result.create().parse(...)` 做请求响应校验，并写一个薄 `Remote` 对象把调用转发到上面的 `fetch`；完整的 DSH `ClientRemote`（`@deepseek-ai/dsh-api-gateway/client` + `@deepseek-ai/dsh-client-connection` Node 入口）需要 client 侧 Cordis 装配，成本明显更高，M2a 验证脚本不必用，列为备选。
7. **SSE 重放**：

```sh
curl -N --cookie "$COOKIE" "http://127.0.0.1:<port>/api/v1/events?since=0"
```

   - 记录所有帧（`id: <seq>`、`event: <type>`、`data: <json>`）。
   - 通过第 6 步创建/更新 Item，观察帧到达；断开 curl，记下最后 `seq`（`S`）。
   - 重连 `?since=S`，断言只收到 `seq > S` 的事件、升序、无重复、无缺口；与服务端 `readEvents({ since: 0 })` 全量对比。
   - 断线场景：连接中断后服务端在 `res.on('close')` 里 abort，轮询停止，无泄漏。
8. **错误映射验证**：通过第 6 步触发一次 `update` 的 `expectedRev` 过期（`item/conflict`，details 含 `itemId`/`rev`）与一次 `attach` 未知 capability（`capability/unknown`，details 含 `capabilityId`）或 `item/field-invalid`，断言响应 `error.code` 与 `error.details` 与 `ItemErrorDetailMap` 形状一致；错误响应也能被生成客户端类型窄化。
9. **伪造 actor 验证**：
   - 在验证脚本里 RPC body 的 `payload.args.request` 内加入 `"actor": "user:fake"` → 由于 DTO 未声明 `actor`，Gateway 生成 codec 会剥离该字段，controller 使用 `ctx.invocation.peer.principal` 推导 `user:owner`；检查返回与随后 SSE 事件 payload 里的 `actor` 为 `user:owner`。
   - 把 `"actor"` 放到 `payload.args` 顶层（和方法参数 `request` 并列）→ 预期 `gateway/arguments-invalid`（`assertExactArguments` 的 extra 字段），不会进入方法。
   - 记录客户端请求原文与事件帧、宿主日志作为证据。
10. **两机器远程调用**：宿主用 `--host <本机非回环的具体 IP>`（`web-app/src/startup.ts` 拒绝 wildcard，允许具体地址；绑定地址本身自动被 `isBindAddressAuthority` 接受，无需 `--trusted-host`；若经域名/反代再给 `--trusted-host`）。另一台机器拿 `http://<ip>:<port>/?token=<token>` 里的 token 走 `/connect` 换 cookie，然后同第 6/7 步。需要 TLS 时 `--tls-cert`/`--tls-key` 成对提供，cookie 自动 `Secure`。注意 launch token 等价于进程凭据，测试环境用临时隔离实例。

**更轻的验证形态（按成本从低到高，推荐先做 L0/L1 再上 L2）：**

| 级别 | 形态 | 能证明 | 不能证明 | 先例 |
|---|---|---|---|---|
| L0 | 纯 Node 单测/`host-smoke`：`new Context()` + `new ItemRemoteService(ctx, backend, resolver)`，直接调 Remote 方法（或 `ctx.typertGateway.invoke` + 生成 descriptor） | 契约装配、错误 code/details、actor resolver（含伪造 principal 分支）、codec 剥离 | 真实宿主 Loader/typert-loader、HTTP/SSE 跨进程 | v3 `issue-controller/scripts/host-smoke.ts`、`tests/remote.spec.ts` |
| L1 | 隔离 DSH Web 宿主 + Host 内 probe 插件：在 profile 里 `insert` 一个临时 probe 插件（参考 r6 `probe-plugin.mjs`），在 Host 进程里 `ctx.get('matterItems').create(...)` 走 Gateway 的 in-process carrier，或 `fetch('http://127.0.0.1:<port>/...')` | 真实 bundle/loader/typert-loader/严格 codec/错误/首次契约可调；启动快、无浏览器 | 独立进程认证（`/connect`）、SSE 断线重放 | r6 `run-r6.mjs` + `probe-plugin.mjs` |
| L2 | 隔离 DSH Web 宿主 + 外部 Node 进程：`/connect` 换 cookie + `fetch POST /api/matterItems/*` + `curl/fetch GET /api/v1/events?since=N` | 跨进程、认证、RPC wire、SSE 重放、伪造 actor（验收 2/3/5 的核心） | 浏览器 UI 呈现 | r3/r6 启动/profile 先例 + 本报告 §2.7 RPC wire |
| L3 | L2 但宿主 `--host <LAN IP>`，另一台机器调用 | 两机器远程调用 | 浏览器 UI | startup.ts/connection trust 规则 |
| L4 | 浏览器真机：`@matter/ui-matter` client bundle 挂进 profile + 三视图 + 真实写入 + 录屏 | M2a 验收第 6 条 | — | v3 `run-r6.mjs` 的 Chrome 流程 / `record-browser-gif` skill |

**启动耗时说明**：本次未启动服务，无实测数据；v3 r6 的 `report.json` 时间包含 bootstrap/临时库/matter-server/DSH 启动/Chrome 全流程，不能拆出宿主单独耗时。启动超时上限先例为 90s（r3/r6 `waitFor(url, 90_000)`）。建议 WP4 脚本记录 `spawn` 到匹配到 `dsh web:` URL 的毫秒数并写入证据。

---

## 3. M2a 工作包建议

> 依赖关系：WP1 → WP2 → WP3 → WP4；WP5（前端）可在 WP2 契约生成后并行，依赖 `./remote` 产物。每个 WP 结束跑 `pnpm run typecheck`、`pnpm run typecheck:packages`、`pnpm run packages`、`pnpm run hygiene`、相关 `vitest`。

### WP1 · `@matter/item-controller` 骨架、DTO、错误映射、actor 纯逻辑

- **内容**：
  - 新建包 `packages/api/item-controller`（`@matter/item-controller`，`private: true`、`type: module`、license MIT）；`tsconfig.json`（composite、outDir lib、rootDir src、declaration、rewriteRelativeImportExtensions，覆盖 `noEmit: false`）与 `tsconfig.test.json`（v4 `typecheck:packages` 需要）。
  - 添加依赖：`dependencies: { "@matter/item": "workspace:*" }`；`peerDependencies: { "@deepseek-ai/cordis": "~4.3.0", "@deepseek-ai/dsh-typert-protocol": ">=0.3.0-rc.2 <0.5.0" }`；`devDependencies` 含 `@deepseek-ai/cordis ~4.3.0`、`@deepseek-ai/dsh-typert-protocol 0.4.0-rc.1`、`@deepseek-ai/dsh-typert-generator 0.3.0-rc.2`、`@types/node ^24.0.0`（首次安装需要联网/商店缓存）。
  - `src/dto.ts`：独立 DTO（`ItemDto`/`ItemViewDto`/`ItemQueryDto`/`CreateItemRequest`/`UpdateItemRequest`/`AttachRequest`/`DetachRequest`/`SetFieldsRequest`/`DeriveRequest`/`CapabilityDescriptorDto`/`ItemEventFrameDto` 等），**不包含 `actor`**；任意 JSON 字段用规范 JSON 类型（`Record<string, unknown>` 或导出的 `JsonValue`），并写 JSON round-trip 测试（无函数/Date/Map/Set/类实例）。DTO 与内核类型的边界转换函数集中一处（`toItemDto` 等）。
  - `src/errors.ts`：`declare module '@deepseek-ai/dsh-typert-protocol' { interface RemoteErrorDetailsMap ... }` 登记 18 个内核 code（优先 `extends ItemErrorDetailMap`，不行则逐条展开，并测试 18 码与 `ITEM_ERROR_CODES` 一一对应）；`itemFailureOf(error)`；若需未知 principal 错误则登记 `identity/unknown-principal`。
  - `src/caller.ts`：`resolveCaller(invocation)` 纯函数（owner/无 invocation → `user:owner`，预留 member/bot principal 分支，未知 kind 抛错）。
  - `README.md`（`## Summary` / `## Model Experience` 三个固定 H4 / `## Known Limitations and Deferred Work`，过 v4 README 门禁）。
  - 更新根 `tsconfig.host.json`（`paths` 加 `@matter/item-controller`；为 WP2 预留 `references`）；添加 protocol shim 文件（可与 WP2 同提交，但先落文件避免生成时才发现）。
- **涉及文件**：`packages/api/item-controller/{package.json,tsconfig.json,tsconfig.test.json,README.md,src/{index.ts,dto.ts,errors.ts,caller.ts,typert-protocol-shim.d.ts}}`、`packages/api/item-controller/tests/*.spec.ts`、根 `tsconfig.host.json`、根 `package.json`/`pnpm-lock.yaml`（安装依赖）、`docs/subsystems/item.md` 与 `docs/architecture.md`（后续文档更新可放到 WP2 完成时统一，避免文档超前）。
- **依赖**：无（可开工）；需要一次 `pnpm install` 拉 `@deepseek-ai/dsh-typert-protocol@0.4.0-rc.1` 等（本调研未做）。
- **验收**：
  - `pnpm run typecheck:packages` 包含本包通过；`pnpm run typecheck` 通过；
  - 18 个错误码在 `RemoteErrorDetailsMap` 中有类型登记且 `ItemError` → `RemoteError` 映射单测通过（含 `item/conflict`、`item/field-invalid`、`capability/unknown` 等典型 details）；
  - DTO JSON round-trip 测试通过（函数/Date/Map/Set/类实例不出现）；
  - `resolveCaller` 单测覆盖 owner、无 invocation、member/bot 预留 kind、未知 kind；
  - `pnpm run packages` 本包各自的 package-* 门禁通过（注意：exports 若此时已指向 `lib/` 且未构建会失败，WP1 可先用 `.`/`./types` 指向 `src`，把 `./host`/`./typert`/`./remote` 与 `lib` 放在 WP2 随生成一起加；或接受 WP1 末尾先跑一次 `generate` + `tsc -b`）。

### WP2 · Typert 契约生成 + `ItemRemoteService` + Cordis host 插件

- **内容**：
  - `src/remote.ts`：`ItemRemoteService extends TypertRemoteService`（`super(ctx, 'matterItems')`），`@Remote` 方法：`get(id, options?)`、`list(query?)`、`create(request)`、`update(id, patch)` 或 `update(request)`（与 DTO 一致）、`attach(id, capabilityId, request)`、`detach(id, capabilityId)`、`setFields(id, capabilityId, request)`、`derive(id, capabilityId)`、`capabilities()`（覆盖 M2a 验收的读/写/派生/描述符）；每个方法从 `this.ctx.invocation` 经 `resolveCaller` 得 actor，组装内核入参，包 `translate()` 把 `ItemError` 映射为 `RemoteError`；`actor` 不作为入参。
  - `src/host.ts`：Cordis 函数插件（`name`、`inject = []`、`apply(ctx, config)`）；本地模式创建 `MemoryItemStore` + `CapabilityRegistry` + `registerBuiltinCapabilities` + `EventBus` + `ItemService`，`ctx.provide('item', service)`；`new ItemRemoteService(ctx, backend, resolveCaller)`；预留 remote provider 配置占位（M2a 不做，`remote-contract.md` §6）。
  - `src/index.ts`：导出 DTO、服务、host 类型（照 v3 index 范式）。
  - `package.json`：补五份 exports（`.`、`./types`、`./host`、`./typert`、`./remote`，v3 可选 `./service`、`./errors`）、`files`（含 5 个生成产物与 lib 产物）、`scripts`（`generate:typert` 包内转发脚本照 v3、`build: node scripts/generate-typert.mjs && tsc -b`，脚本名需满足 v4 `verify-package-scripts`：kebab/camel、不得含 `../` 或绝对路径——包内脚本不能写 `../`，所以要么根 `scripts/generate-typert.mjs` 从根运行，要么用 v3 同款相对 import 的 `.mjs` 文件，脚本本身写 `node scripts/generate-typert.mjs`（不含 `../`））；若声明 `dsh.bundle.patch`（见 WP4）另加 `cordis.patch.yml` 与 `dsh` 字段；`engines.dsh`/`dsh.plugin` 按拍板。
  - 根 `tsconfig.host.json`：`references` 加 `./packages/api/item-controller`；`paths` 加 protocol shim 映射；根 `scripts/generate-typert.mjs` 不动（直接复用）。
  - 触发一次 `pnpm run generate:typert`，检查产出 `lib/typert.host.{js,d.ts}`、`lib/typert.remote-client.{js,d.ts,d.ts.map}`，并提交/构建说明（`lib/` 被 gitignore，门禁前需生成，见 §4 未决点 8）。
  - 注意：测试 `@Remote` 装饰器需要 TS 装饰器支持（v4 tsconfig 尚未设置 `experimentalDecorators`；Typert 用标准 decorator（`ClassMethodDecoratorContext`），TS 5.9 默认支持标准装饰器无需 flag；确认 `target ES2022` 下标准装饰器编译通过）。
  - DTO `unknown` 实验：若生成器对 `unknown` 投影失败或严格 codec 有问题，按 WP1 的 DTO 规则改用规范 `JsonValue` / `payloadJson`。
- **涉及文件**：`packages/api/item-controller/src/{remote.ts,host.ts,index.ts}`、包 `package.json`/`tsconfig.json`、包 `scripts/generate-typert.mjs`（可选）、`packages/api/item-controller/tests/{remote.spec.ts,errors.spec.ts,host.spec.ts}`、根 `tsconfig.host.json`、`packages/api/item-controller/lib/*`（构建产物，gitignore）、README 更新（Summary 写 Remote 方法、错误映射、actor）。
- **依赖**：WP1；`@deepseek-ai/dsh-typert-protocol@0.4.0-rc.1` 已安装；protocol shim 就位。
- **验收**：
  - `pnpm run generate:typert` 输出 `wrote 5 artifact(s)`（或至少 controller 的 5 个产物）；`./typert` 与 `./remote` 导出目标文件存在且与生成器校验匹配；
  - `tsc -b`（或包 build）生成 `lib/host.js`、`lib/host.d.ts`、`lib/dto.d.ts` 等，`./host` 可从 Node 导入；
  - `remote.spec.ts`：契约装配（`ctx.reflect.get('matterItems')`）、每个 Remote 方法可调、字段与派生值正确、错误映射 code/details 符合 18 码、DTO 剥离 `actor`（用生成的 codec/或直接断言传递到内核的 actor 来自 resolver）；
  - `host.spec.ts`（L0 形态）：`new Context()` + `new ItemRemoteService` 或 `ctx.typertGateway.invoke`（带测试 Peer）跑通 create/get/list/update + 冲突错误；
  - `pnpm run typecheck`、`typecheck:packages`、`packages`（生成后）、`hygiene` 通过；眼镜检查 `verify-package-exports` / `verify-package-paths` / `verify-package-scripts` / `verify-tsconfig-paths` 对 `lib/` 目标与 shim 路径的判定。

### WP3 · SSE 事件流路由（`/api/v1/events?since=N`）+ 重放 + 可见性钩子

- **内容**：
  - `src/sse.ts`：照 v3 `sse.ts` 的 `SSE_PATH`、`sseFrame`、`SseWebServer`（结构化 slice）、`createSseHandler`、`registerSseRoute`；`auth` 建议 `'required'` 并接收 `peer`（见 §2.4；若拍板沿用 `anonymous` 再写自校验，不推荐）；SSE 头、心跳 15s、背压、close abort、错误 JSON。
  - `src/events.ts`（或 `src/realtime.ts`）：`ItemEventFrameDto`、`followEvents({ store, since, signal, visible, pollMs, limit })` 轮询 `ItemStore.readEvents({ since, limit })`，按 seq 升序 yield 帧，空批 sleep（`pollMs` 默认 500），支持 `visible(frame, caller)` 过滤；无 retention 时不做 reset（或保留 `type: 'reset', reset: true` 兼容字段备用）。
  - `src/host.ts`：`ctx.inject(['webServer'], webCtx => webCtx.effect(() => registerSseRoute(deps, webServer), 'matter-item-controller: SSE route'))`；`deps` 持有 `store`、`resolveCaller`/`visible` 钩子、`now`；M2a `visible` 默认放行（单用户 owner），每帧经钩子调用为 M6 权限占位。
  - 可选：如决定同时暴露 Typert stream `@Remote({ mode: 'stream' })`（如 `matterItems/follow`），复用同一帧 DTO（需过生成器对 `AsyncIterable<ItemEventFrameDto>` 的支持与 `TYPERT_REMOTE` 生成验证）；M2a 设计稿只要求 SSE，可列为可选/后续。
  - 单元测试：用 `node:http` `createServer` 直接挂 `createSseHandler`（照 v3 `realtime-controller/tests/sse.spec.ts`）：`since=0` 全量、`since=N` 增量、空流心跳/取消、断线 abort、错误状态码、`visible` 过滤不重不漏、`sseFrame` 格式；在 host 测试里用假 `webServer` 验证 `register` 参数与 disposer。
- **涉及文件**：`packages/api/item-controller/src/{sse.ts,events.ts,host.ts}`、`packages/api/item-controller/tests/{sse.spec.ts,events.spec.ts}`、`src/dto.ts`（帧 DTO）、README/子系统文档补充事件流小节。
- **依赖**：WP2（需要 `ItemRemoteService` 与 host 插件、`./typert` 生成完成以在真实验证时注册）；`ItemStore.readEvents` 已存在（M1）。
- **验收**：
  - 单测覆盖 `since` 重放不重不漏、断线重连、过滤钩子、405/401/403、背压/取消；
  - 隔离宿主（WP4 脚本）里 `curl -N /api/v1/events?since=0` 收到创建/更新/挂能力事件；断开后用最后 `seq` 重连只收到新帧；
  - 帧 `data` 里的 `seq`/`type`/payload `actor` 与 RPC 写入一致；无可见性 ── M2a 默认全放行有单测说明。

### WP4 · 隔离最小宿主 profile + 验证脚本（L2 跨进程 + 伪造 actor + 证据）

- **内容**：
  - 写一份可重复运行的验证脚本（参考 `~/projects/matter-v3/plugins/dsh-bots/audit-evidence-2026-12-28-r6/scripts/run-r6.mjs` 的隔离与启动逻辑，去掉 Chrome）：临时 `HOME`/`DSH_HOME`/profile（bundles `dsh-base`、`dsh-web-app`、`@matter/item-controller`）；`overlay.yml` 覆盖 `typert-loader`（加 `@matter/item-controller`）与必要 config；`--dump-config` 断言；`spawn` `dsh --profile m2a --patch overlay --no-open --port 0`（或空闲端口）；正则抓 `dsh web: http://127.0.0.1:<port>/?token=...`；记录启动耗时；不打印 token（脱敏，学 r6 `redact`）。
  - 进程外客户端（同一脚本或独立 Node 文件）：`GET /connect?token=...` 取 `set-cookie`；用 `fetch` 走 `/api/matterItems/<method>` 做 create/get/list/update/attach/derive 并断言字段与派生值；触发 `item/conflict` 与一个字段错误断言 `code`/`details`；SSE 用 `fetch` 流式读取 `/api/v1/events?since=0`，断开后 `?since=lastSeq` 重放并断言不重不漏；在 `payload.args.request` 注入 `actor: "user:fake"` 断言事件 actor 为 `user:owner`、在 `payload.args` 顶层注入 `actor` 断言 `gateway/arguments-invalid`。
  - 证据归档到 `default-workspace/verification/M2a/`：`README.md`（结论）、宿主启动日志（token 脱敏）、客户端脚本输出、SSE 帧记录（重放前后 seq 列表）、错误响应 JSON、伪造 actor 请求/事件对照；同结构以后可直接加两机器运行说明与前端录屏。
  - 宿主选择：脚本参数化 `DSH_BIN`（本机 rc.1 `/tmp/dsh-bots-rc1-cli/node_modules/.bin/dsh` 或 `node ~/projects/dsh-src/apps/cli/lib/bin.js`），默认先用 rc.1（v3 实测路径）；对 alpha.1 也跑一次 `--dump-config` 与启动，记录兼容性差异（见 §4 未决点 1）。
  - 更新 `docs/cookbook/stage-verification.md` 的 M2a 小节（写上实际命令/脚本路径），但只在实现落地后更新（本调研不改）。
- **涉及文件**：`scripts/m2a-host-smoke.mjs`（或 `default-workspace/verification/M2a/run-m2a.mjs`；按 v4 门禁：新脚本若在 `scripts/` 下需过 `verify-*` 卫生检查，放 `default-workspace/` 更轻但需注意 .gitignore 规则）、`default-workspace/verification/M2a/*`、`docs/cookbook/stage-verification.md`（M2a 步骤补充）、`docs/subsystems/item.md`（远程契约小节/已知限制更新）、`docs/architecture.md`（`packages/item/` 表或新增 controller 行）。
- **依赖**：WP2（Remote + host 插件 + 生成/构建产物）；WP3（SSE）；`@matter/item-controller` 能进隔离 profile（symlink + `lib` 构建产物）；宿主二进制 rc.1/alpha.1 之一可用。
- **验收**：
  - 脚本一次运行输出机器可读汇总（全部断言 true / 失败原因）；`--dump-config` 显示 controller 行、typert-loader 包含包、无 skipped bundle/兼容性拒绝；
  - 证据文件齐全：两端日志（token 脱敏）、重放记录（断开前/重连后 seq 对比）、错误输出、伪造 actor 对照、启动耗时；
  - 干净树流程可复现：`pnpm install` → `pnpm run generate:typert` → controller 编译 → 验证脚本；不触碰真实 `~/.dsh`（`HOME`/`DSH_HOME` 全隔离）。

### WP5 · 前端 `@matter/ui-matter` 接入 remote client 与真机三视图验证

- **内容**：
  - 把 `@matter/ui-matter` 变成可被 DSH client 加载的插件：补 package.json（`dsh.client.platform: "web"`、`dsh.client.external` 如需、`dsh.bundle.patch: "./cordis.patch.yml"`、`exports "./client": { types, default: "./lib/client.js" }`、`files`、`scripts`（构建 client bundle，脚本内不得含 `../`，可复用 v3 `scripts/build-client-bundle.mjs` 模式但放包内脚本包装））；`cordis.patch.yml`（`insert` 一行 `name: '@matter/ui-matter'`）；`tsconfig.json`（jsx、composite、outDir lib、declaration、rewriteRelativeImportExtensions）；根 `tsconfig.host.json` 要不要加（client face 可走 `tsconfig.client.json`；v4 当前没有 client aggregate，按 DSH 0.4 dual-face 规则 `isDualFacePackage` 需要 `dsh.client` + `./client` 导出）。
  - 新增依赖（照 v3 ui-matter devDeps/deps 的精简版）：`react`/`react-dom` + `@types/react` + `@types/react-dom`、`@deepseek-ai/dsh-client-ui-primitives`、`@deepseek-ai/dsh-client-ui-slots`、`@deepseek-ai/dsh-client-locale`、`@deepseek-ai/dsh-api-gateway`（client 侧用 `ctx.remote` 挂载生成的 `TYPERT_REMOTE`）以及 `@matter/item-controller`（workspace 依赖，拿 DTO 类型与 `./remote` 生成产物；v3 ui-matter 依赖各 controller 包同型）。
  - 实现 remote 数据层：把 `ItemClient` 的 mock 实现替换成 remote 实现（通过 `ctx.remote` 挂载 `@matter/item-controller/remote` 的 `TYPERT_REMOTE`，或 M2a 最小版用薄 fetch adapter 调 `/api/matterItems/*` + 生成 codec 校验；优先 DSH `ctx.remote.$mount(TYPERT_REMOTE)`，与 DSH client 一致）；SSE 订阅 `EventSource('/api/v1/events?since=<lastSeq>')`（同源 Cookie 自动带）应用到本地 store；冲突以服务端 rev 为准；三视图（当前 `views.ts`/`apply` 原型）用真实 Item 数据渲染；locale 文案走 `locale/en.json`/`zh.json`（不硬编码）。
  - 客户端门禁：`client-packages`、`client-domain-graph`（contract → domain → apply）、`client-route-resolution`（routes.json）、`client-ui-i18n`、`locale-metadata`、`locale-dictionaries`、`css-selectors`、`theme-attributes`；`dsh.client` 启动与页面真机：隔离 profile 加入 `@matter/ui-matter`（bundles 或 patch insert），浏览器打开启动 URL，三视图真实数据渲染，做一次真实写入，录屏/截图归档到 `default-workspace/verification/M2a/`。
- **涉及文件**：`packages/client/ui-matter/package.json`、`cordis.patch.yml`、`tsconfig.json`/`tsconfig.test.json`、`scripts/build-client.mjs`（或复用的构建脚本）、`src/client/domain/*`（remote client 实现 + store/事件应用）、`src/client/apply/*`（槽位/路由/React 组件）、`src/client/contract/index.ts`（依赖 `@matter/item-controller/types` 或 `@matter/item` 类型，避免复制）、`locale/*.json`、`tests/*.spec.ts`、根 `package.json`/`pnpm-lock.yaml`（新增前端依赖）、`default-workspace/verification/M2a/`（录屏/截图/日志）。
- **依赖**：WP2（`./remote` 生成产物 + DTO）；WP4（隔离宿主 profile/启动脚本可复用，把 `@matter/ui-matter` 加进 bundles）；前端依赖安装。
- **验收**：
  - `pnpm run generate:typert` 后 `@matter/item-controller/remote` 可由 client 构建导入；client bundle 构建出 `lib/client.js`；
  - 浏览器隔离 profile 加载 `@matter/ui-matter` 无 `[data-slot-error]`；三视图渲染真实创建/更新的 Item；一次真实写入后 UI 与 SSE 事件一致；录屏/截图入证据目录；
  - 前端相关门禁（client-packages/client-domain-graph/client-route-resolution/client-ui-i18n/locale-metadata/locale-dictionaries/css-selectors/theme-attributes）全绿；
  - M1 的 mock 测试改为 contract 层可替换测试（保留 mock 用于单测，remote adapter 独立单测）。

> 可选第六个 WP（M2a 可延后）：**非 owner 身份最小闭环**（`AuthenticationProvider` + `Peer` + `PrincipalMap` 扩展 + `remoteAccess.registerPolicy`），用于 bot PAT / 用户区分。若 M2a 验收严格要求演示“不同 actor”，再插入；否则按 §2.5 记待办。

---

## 4. 未决问题与需要拍板的点

| # | 问题 | 证据/影响 | 建议默认 |
|---|---|---|---|
| 1 | **宿主版本基线**：以 `0.4.0-rc.1`（本机 rc.1 CLI + v3 实测；cordis 4.3.0 / protocol 0.4.0-rc.1）还是 `0.4.0-alpha.1`（本机 `dsh-src`；vendor cordis 4.2.2-alpha.3）为准？controller 的 protocol 钉 `0.4.0-rc.1` 还是 `0.4.0-alpha.1`？ | v4 风险表写“本机底座是 0.4.0-alpha.1”；但 v3 实际验收在 rc.1；`/tmp/dsh-bots-rc1-cli` 是临时目录可能被清；`dsh-src` 源码树有构建产物可直接跑 alpha.1。两版 protocol 的 Remote/RemoteError/PrincipalMap/RemoteStream API 源码比对同构（`dsh-src/packages/typert/protocol/src/types.ts` vs v3 `plugins/dsh-bots/node_modules/@deepseek-ai/dsh-typert-protocol/lib/types/types.d.ts`），但 cordis 版本不同。 | controller 依赖钉 `@deepseek-ai/dsh-typert-protocol@0.4.0-rc.1` + cordis `~4.3.0`（可安装、v3 已验）；WP4 对 rc.1 与 alpha.1 两个宿主各跑一次 `--dump-config` + 启动 + RPC/SSE；若 alpha.1 有差异再定兼容层。不要把 `/tmp` CLI 当长期依赖，记录获取 rc.1 CLI 的安装方式或使用 dsh-src。 |
| 2 | **M2a 的 actor 身份范围**：只做 owner-only（actor 恒为 `user:owner`，验证“不可伪造”靠严格 codec + principal）还是本期做最小非 owner 身份（PAT → `matter-member`/bot principal + `remoteAccess` policy）？ | Gateway 对非 owner 调用强制 `remoteAccess.decide`（`gateway/src/index.ts:783-811`）；没有 policy 会 `remote-access/denied`；v3 `auth-host` 是现成先例但依赖 v3 identity/storage/authorize。M2a 验收第 5 条只要求“伪造 actor 确认服务端使用认证上下文的 actor”。 | **owner-only** + `resolveCaller` 分支/未知 principal 拒绝 + 单测注入 principal；把非 owner 身份/权限留到 M4 bots / M6 权限（或列为 M2a 可选 WP6）。在 M2a 验收记录里明示“当前单用户，actor=user:owner；伪造的 actor 被剥离”。 |
| 3 | **SSE 路由鉴权模式**：`auth: 'required'`（DSH Cookie/API Cookie + connection 的 Host/Origin 校验，拿 `peer`）还是照抄 v3 `auth: 'anonymous'` + 自校验 token/cookie？ | v3 必须 `anonymous` 是因为自建 Matter PAT/会话；v4 M2a 无自建 identity；`auth: 'required'` 下浏览器 EventSource 自动带 Cookie、两进程走 `/connect` Cookie；`anonymous` 会绕过认证后自行解析。 | 选 `'required'`，不再实现第二套鉴权；若未来需要第三方系统不带 DSH Cookie 访问 SSE，再在 M6 权限/网关层加匿名路由与签名 token。 |
| 4 | **SSE 还是 Typert stream**：仅 SSE（设计稿 §5），还是同时提供 `@Remote({ mode: 'stream' })`（v3 同时有 `matterEvents/follow` 与 `/api/v1/events`）？ | v3 两套读同一 cursor/同一帧（`realtime-controller/src/remote.ts` + `sse.ts`）；生成器支持 stream（`protocol` README、generator README）；多一套流会多一组生成产物与测试面，但客户端 `ctx.remote.$stream()` 可能更顺。 | M2a 只交付 SSE（满足设计稿与验收）；stream 方法留接口/后续增量，若前端接入时发现 `$stream()` 更方便再单开小改动（不改内核）。 |
| 5 | **行级可见性 M2a 的默认实现**：`visible` 钩子默认放行（单用户），是否需要在 M2a 先按 `actor`/`workspace` 做任何过滤？ | 权限模型在 M6（`remote-contract.md` §9、`item-kernel-spec.md` §9 待定）；v4 内核无 team/private/document 模型；强行搬 v3 `eventVisible` 需要引入不存在的领域包。 | M2a 保留 `visible(event, caller)` 钩子并默认放行；README/子系统页写明“M6 前无行级过滤，单用户 owner”；M6 权限插件替换钩子。 |
| 6 | **前端真机范围与排期**：M2a 验收第 6 条（浏览器三视图 + 真实写入）是否在 M2a 内完成，还是 M2a 先交 controller + cross-process 验证、前端作为 M2a 第二个增量（WP5）？需要新增 React / DSH client 依赖与构建（package.json、build-client 脚本、client bundle 挂载）。 | v4 前端规划 §9 说 M1 只做纯 TS mock、M2a 才接 DSH 槽位与 React；当前 ui-matter 无 react、无 `./client` 导出、无 bundle。依赖安装体积与门禁（client-domain-graph 等）会增加。 | 拆成 WP5 紧随 WP1–WP4；若时间紧，先交 WP1–WP4 的跨进程/SSE/伪 actor 证据（核心验收 1–5），把 WP5 作为明确列出的剩余项写进 M2a 验证报告，不带着失联项进 M2b。 |
| 7 | **错误 details 声明的复用方式**：`interface RemoteErrorDetailsMap extends ItemErrorDetailMap {}` 还是 18 条逐条展开？ | 前者单一事实来源但需验证 TS 声明合并 + 生成器/loader；后者照 v3 需人工同步（测试兜底）。 | WP1 优先试 `extends`，若类型或生成链路不接受再逐条展开 + 一致性测试。 |
| 8 | **`lib/` 产物与门禁顺序**：v4 `.gitignore` 忽略 `packages/*/*/lib/`，但 `verify-package-exports` 检查导出目标存在、生成器强制 `./typert`/`./remote` 指向 `lib/`。干净树上 `pnpm run packages` 会在未生成/未编译时失败。是否新增根 prepare/`generate`+`tsc -b` 步骤、CI 门禁顺序、或让 `./host` 指向 `src/host.ts`？ | `.gitignore` 第 30 行；`verify-package-exports`（scripts/verify-package-exports.ts：`exists(join(pkg.dir, target))`）；generator `validateExport` 固定 `lib/typert.*` 路径；v3 仓库里 `lib/` 产物实际存在。 | 保留 `lib/` gitignore；约定“干净树先 `pnpm install && pnpm run generate:typert && pnpm exec tsc -b packages/api/item-controller` 再跑门禁”，或把 controller 的 build 挂到根 `generate:typert`/新增 `build:packages` 并在 CI/M2a 证据中写明；需要拍板是否接受 CI 多一步（否则 `packages` 门禁在干净 clone 不绿，与 M1 的 Done 标准冲突）。 |
| 9 | **`unknown` 与 DTO 边界**：直接复用内核 `Item`/`ItemView`/`ItemQuery` 作为 DTO，还是 controller 独立定义 DTO 并做显式 JSON 类型？ | 内核 `fields`/`derived`/`FieldPredicate.value`/`AttachInput.values` 为 `unknown`；v4 generator 0.3.0-rc.2 生成 `z.unknown()`，但 v3 注释称 Typert 拒绝 `unknown` 且 JsonValue 有专门投影（`analyzer.ts:1719` 识别 `@deepseek-ai/dsh-util-values` 的 `JsonValue`）。另外 v4 前端契约层已从 `@matter/item` re-export 类型（`packages/client/ui-matter/src/client/contract/index.ts`）。 | controller 在 `src/dto.ts` 独立定义 wire DTO（不直接 re-export 内核类型），任意 JSON 字段用规范 `JsonValue`/`Record<string, unknown>`；若生成器对 `unknown` 不报错且窗口最小，可再评估是否精简。避免把内核实现类型直接暴露为协议（`remote-contract.md` §2 已要求 DTO 规则）。 |
| 10 | **controller 是否做成 DSH bundle**：`dsh.bundle.patch` + `cordis.patch.yml`（profile bundles 加一行）还是沿 v3 用 profile overlay `insert` `@matter/item-controller/host`？另外 `typert-loader` 的自动发现是否覆盖 subpath row？ | bundle 更接近 DSH 插件模型（`dsh-bots` 先例）；v3 controller 全部走 overlay + 显式 `typert-loader.packages`；typert-loader README 说隐式只发现 Loader 条目，subpath/嵌套需显式配置。 | 做成 bundle（`package.json` 的 `dsh.bundle.patch` + `cordis.patch.yml` insert 行 `@matter/item-controller/host`），同时在验证 overlay 里显式把 `@matter/item-controller` 加入 `typert-loader.config.packages`（两种都测一次，确保 profile bundles 加载与 typert 注册都要成功）。 |
| 11 | **两机器验证的部署与凭据约定**：是否需要 `--trusted-host`、是否走 TLS、token 如何安全传给第二台机器、`--host` 用哪个具体 IP？ | `startup.ts` 拒绝 wildcard、`isTrustedApiRequest` 接受绑定 IP；非回环 plain HTTP 启动时会告警（`web-app/src/index.ts`）；launch token 等价于进程凭据。 | M2a 证据用本机/局域网隔离实例：`--host <LAN IP>` + 单独测试用户/临时 `DSH_HOME`，不碰真实 `~/.dsh`；token 只通过脚本内存传递、不落日志（脱敏）。两机器验证可放到 M2a 尾段，若环境无第二台机器则用同一机器两个进程 + 说明差距（记录到未决/证据）。 |
| 12 | **是否需要 `ctx.item` 服务对外暴露与 remote provider 配置占位**：host 插件 `apply` 的 `ctx.provide('item', service)` 是否作为 M2a 交付的一部分；`remote` 配置（`{url, tokenEnv}`）留给 M6？ | 规格 §9 写明 controller 作为 DSH 插件提供 `ctx.item` 服务；`remote-contract.md` §6 说 M2a 先本地 provider，远程 provider 再定。 | M2a host 本地模式 `ctx.provide('item', service)`（供其它 Host 插件消费），不实现 remote provider/SSE 代理（v3 的 `remote-backend.ts` / `remote-sse-proxy.ts` 留作后续模板）。 |

---

## 附：关键证据索引（便于复查）

| 事实 | 文件 |
|---|---|
| v4 根生成脚本 = v3 根生成脚本 | `~/projects/matter-v4/scripts/generate-typert.mjs`、`~/projects/matter-v3/scripts/generate-typert.mjs` |
| v4 已装 generator 0.3.0-rc.2 的发现/校验逻辑与 dsh-src 同构 | `~/projects/matter-v4/node_modules/@deepseek-ai/dsh-typert-generator/lib/index.js`（`projectReferences` 466-469、`validateExport` 4940-4970、`unknown`→`z.unknown()` 3900）；`~/projects/dsh-src/packages/typert/generator/src/workspace.ts`、`analyzer.ts` |
| protocol 需要 shim 才能被 analyzer 识别 `@Remote` | `~/projects/matter-v3/packages/api/llm-controller/typert-protocol-shim.d.ts`；`~/projects/matter-v3/tsconfig.host.json`（paths 指向 shim）；`~/projects/matter-v3/plugins/dsh-bots/scripts/generate-typert.mjs` |
| controller 五份 exports / 错误 map / translate / host 模式 | `~/projects/matter-v3/packages/api/issue-controller/{package.json,src/remote.ts,src/errors.ts,src/host.ts}` |
| SSE 路由与每帧可见性、重连 | `~/projects/matter-v3/packages/api/realtime-controller/src/{sse.ts,visibility.ts,service.ts,host.ts,remote.ts}` |
| `actorOfInvocation` / PrincipalMap / auth provider | `~/projects/matter-v3/packages/identity/identity/src/index.ts`（`actorOfInvocation`、`PrincipalMap` 声明）、`~/projects/matter-v3/packages/identity/auth-host/src/index.ts`（`new Peer` + `connection.authentication.register`） |
| DSH 0.4 Peer / principal / Gateway 绑定 `ctx.invocation` / 严格 args 校验 | `~/projects/dsh-src/packages/typert/protocol/src/{types.ts,principal.ts,remote-error.ts}`、`~/projects/dsh-src/packages/client/connection/src/{authentication.ts,peer.ts,rpc.ts,rpc-host.ts}`、`~/projects/dsh-src/packages/api/gateway/src/{index.ts,remote-error-codes.ts}` |
| webserver route / auth / `/api` prefix / `/connect` / token exchange | `~/projects/dsh-src/packages/host/webserver/src/index.ts`、`~/projects/dsh-src/packages/client/connection/src/index.ts`、`~/projects/dsh-src/packages/host/authentication-token/src/{index.ts,browser-auth.ts}` |
| profile / bundle / patch / 兼容性 / linked-dir | `~/projects/dsh-src/apps/cli/README.md`、`~/projects/dsh-src/packages/boot/app-boot/README.md`、`~/projects/dsh-src/packages/bundle/web-app/{package.json,cordis.patch.yml,src/startup.ts}`、`~/projects/dsh-src/packages/util/official-bundles/src/bundles.ts` |
| v3 隔离宿主启动、抓 URL、dump-config、probe、overlay | `~/projects/matter-v3/plugins/dsh-bots/audit-evidence-2026-12-28-r6/scripts/run-r6.mjs`、`probe-plugin.mjs`、`overlay.yml`；`audit-2026-12-28-r6-report.md` |
| v4 内核错误码 / 事件 / readEvents / DTO 形状 | `~/projects/matter-v4/packages/item/item/src/{errors.ts,events.ts,store.ts,service.ts,query.ts,inputs.ts,types.ts}` |
| v4 门禁约束（exports/tsconfig/files/README/脚本） | `~/projects/matter-v4/scripts/verify-package-exports.ts`、`verify-package-paths.ts`、`verify-tsconfig-paths.ts`、`verify-package-scripts.ts`、`verify-plugin-entry-exports.ts`、`verify-package-readme-*.ts`、`.gitignore` |
| 本机可运行宿主 | `/tmp/dsh-bots-rc1-cli/node_modules/.bin/dsh --version`（0.4.0-rc.1）；`node ~/projects/dsh-src/apps/cli/lib/bin.js --version`（0.4.0-alpha.1） |
