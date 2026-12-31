# @matter/item-controller

## Summary

Item 内核的远程契约适配层：wire DTO、18 个错误码到 RemoteError 的映射、`actor` 推导、`matterItems` Remote 服务（9 个方法）、Cordis host 插件与 Typert 生成契约。

## Model Experience

#### What the model sees

No model-visible surface.

#### Token effect

None.

#### KV Cache effect

None.

## Known Limitations and Deferred Work

- host 插件只组装本地内存内核（`MemoryItemStore`）；SSE 事件流路由在后续工作包补齐。
- `lib/` 契约产物（`typert.host.*`、`typert.remote-client.*`、`host.*`）由 `build` 生成，不提交进 git。
