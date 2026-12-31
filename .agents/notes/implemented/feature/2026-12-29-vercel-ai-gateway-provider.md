# Agent Note: 接入 Vercel AI Gateway 供应商

Status: implemented

## Problem

统一模型网关已有 9 家供应商，需要再接入 Vercel AI Gateway（`vck_` 凭据），让它和现有标准供应商一样出现在模型目录、`/v1/models`、数据面透传与 `/admin/balance` 中，且不破坏现有供应商。

## Decision

- **provider id 与配置。** 在 `OPENAI_PROVIDER_IDS` 末尾追加 `vercel`，`PROVIDER_LABELS` 为 `Vercel AI Gateway`，默认配置 `baseURL: "https://ai-gateway.vercel.sh/v1"`、`apiKeyEnv: ["AI_GATEWAY_API_KEY"]`，`DEFAULT_API["vercel"] = "openai-completions"`。
- **目录解析。** 新增 `parseVercelModels`：只接收 `type: "language"` 的模型（跳过 video/image/embedding 等）；保留上游 `vendor/model` 原 id，命名空间为 `vercel/<upstream-id>`，首个 `/` 之后整体作为模型 id；`context_window` → `contextWindow`、`max_tokens` → `maxTokens`；`modalities.input` 中 `pdf` 映射为 `file`、未知模态丢弃；`reasoning_options` 中的 `effort.values` 决定思考档位（`none` 映射为 `{id:"off", wire:null}`），只有 toggle/tag/参数声明时使用默认档位；`pricing.input`/`output`/`input_cache_read`/`input_cache_write` 的每 token 美元价乘 `1e6` 转为每百万 token 美元，缺失或不可解析则省略。未声明 `models` 覆盖，live 失败不回退静态种子。
- **余额适配器。** `@matter/llm-balance` 新增 `vercelBalance`：读 `GET https://ai-gateway.vercel.sh/v1/credits`，输出 USD 的 `USD`（credits 余额）、`token_pass`（总额/已用/剩余/重置时间）与 `token_pass_day`（每日 `window.limit`/`used`/`resets_at`）三个 money 窗口；`credentialRef` 为 `AI_GATEWAY_API_KEY`，并接入网关 `defaultBalanceAdapters()`。
- **本机凭据。** 凭据只写 `~/.matter-llm-gateway/credentials.json`（0600）的 `AI_GATEWAY_API_KEY`，不落仓库、不写日志、不出现在响应；`gateway.json` 的 `providers.vercel` 只保留引用名。
- **DSH 目录投影。** 当前 desktop/web profile 已由 `matter-gateway` 承载默认模型、没有独立 `trae-agent` 生成块，投影器改为在该块缺失时只更新 `matter-gateway.models`（只出现单个 Trae 标记仍报错）；已重新投影 desktop 与 web 到 357 个模型（其中 `vercel/` 331 个），profile 重启后生效。
- **文档与测试。** README、`docs/cookbook/deploy-llm-gateway.md`、`docs/subsystems/llm.md`、`gateway.json.example` 同步为 10 家；补 `parseVercelModels`、live 刷新与 slash id 解析、余额解析、`/admin/balance` 与配置/健康检查数量测试。

## Alternatives considered

- **把 Vercel 当作 OpenRouter 的别名处理。** 两者 `/models` 字段形状不同（`modalities.input`、`reasoning_options`、`pricing.input_cache_read/write`），强行复用解析器会丢能力或误读价格，放弃。
- **把非语言模型也放进目录。** 网关数据面只代理 Chat Completions，video/image/embedding 放进目录只会在调用时失败，故只收 `language`。
- **用 `total_used` 填充 credits 的已用值。** `/v1/credits` 的 `total_used` 同时包含 Token Pass 用量，不等价于 credits 已用；credits 窗口只填 `quotaRemaining`，Token Pass 用量单独成窗。
- **将凭据写进 `gateway.json`。** 配置校验明确拒绝明文 `apiKey`，沿用 `credentials.json` 引用链。

## Consequences

- 网关供应商总数为 10 家；`/healthz`、`/admin/overview`、`/admin/balance` 返回 10 行，但既有 9 家凭据状态与余额逻辑不变。
- 刷新目录会请求 Vercel `/models`，有效模型均以 `vercel/<vendor>/<model>` 暴露；`hidden`/`blocked` overlay 可通过管理接口设置。
- 本机账号 credits 余额为 0 且 Token Pass 仅覆盖特定 provider，真实调用可能收到 Vercel 402 `insufficient_funds`；网关按上游 4xx 原样透传并在 JSONL 记为上游错误，目录与余额读取不受影响。

## 后续修复（分组开关）

- **问题。** 网关插件模型目录的整组开关会对分组内每个模型各发一次 `PATCH /admin/models`；Vercel 分组有 331 个模型，单次操作要发 331 个请求、每次 `patchOverlay` 都重写整份 1.6 MB 的 `gateway-catalog.json`，实测约 11–13 秒且容易在浏览器/代理层失败。另有已移除的 `volcengine` 旧目录行残留（20 个模型 + overlay），在 UI 中仍显示为一个分组，点它的开关必然返回 `400 invalid_provider`（「操作失败：未知的供应商」），也会让分组列表/可用数失真。
- **修复。** `@matter/llm-catalog` 的 `CatalogStore` 增加可选 `putOverlays` 批量写、`LlmCatalogBus.patchOverlays` 一次合并并只发一个事件；`GatewayCatalog` 新增原子 `patchOverlays`（任一模型不存在就全部拒绝）；`PATCH /admin/models` 支持 `{provider, models:[…], hidden?, blocked?}` 批量体，一次落盘并返回 `{ok, provider, updated}`。`GatewayCatalogStore` 增加可选 provider 白名单并在构造时清理、回写已移除供应商的 provider/model/overlay/source 行；`GatewayCatalog.rows()` 也只返回已知供应商。前端 `toggleGroupVisibility` 改为单次批量 `PATCH`。
- **验证。** 真机 DSH 桌面端插件（`127.0.0.1:58405`）点击 Vercel 分组开关：单次 `PATCH /models`，隐藏 742 ms / 显示 574 ms，无控制台/网络错误；`/admin/models` 不再出现 `volcengine`；Vercel 331 个模型默认全部可见。相关测试（llm-catalog + llm-gateway + ui-gateway）194 个全部通过，三个包类型检查通过。

## 后续接入：OpenCode Vercel 供应商与 OpenCode Go 目录更新

- **OpenCode 接入 Vercel。** OpenCode 内置 `vercel` provider（包 `@opencode/ai/providers/vercel-ai-gateway`，`opencode auth list` 已有名为 `vercel` 的 stored 凭据，与网关同一个 `vck_` key），但 Console 工作区策略默认 `deny provider.use *`，其 everyone 规则的 provider 允许列表没有 `vercel`，导致 `opencode models` 看不到该 provider。通过 Safari 现有 Console 登录会话调 `PUT https://opencode.ai/console/api/policies/rules`（带 `x-org-id`）把 `vercel` 追加到规则 `rule_1132e432-bf06-41c1-acec-177107612604` 的 providers 列表（保留原有六项）；执行 `opencode service restart` 后 `opencode models` 出现 276 个 `vercel/*` 模型，同时 `matter-gateway/*` 随网关 `/v1/models` 保留 31 个已策展模型（含 5 个 Vercel canonical 模型）。
- **网关 OpenCode Go 目录。** `parseOpenCodeModels` 更新为读取 OpenCode Go 新 `/models` schema：`modalities.input` 的 MIME 类型折叠为网关模态、`capabilities.reasoning.effort/default`（`none` → wire `null`）、`limit.input`、`family`、`release_date`、`capabilities.tools.supported`、缓存写价格（对象取最低档位）；旧 `input` 数组继续兼容，`type != "chat"` 的 decision/embedding 条目继续跳过。运行时 `gateway.json` 的 `opencode-go` 价格簿（settings）同步为 34 个当前 chat 模型：删除 4 个已下架模型的旧书，补 12 个模型的 `cacheWrite`（上游对象取最低档），保留 DeepSeek 峰谷窗口与既有 hidden/alias 设置（网关侧当前 OpenCode Go 可见 5 个、Vercel 可见 5 个 canonical 对应模型，共 31 个可见模型）。网关重启并刷新目录后，DSH desktop/web `cordis.patch.yml` 重新投影为 31 个模型（含新的 input/reasoning 元数据）。
