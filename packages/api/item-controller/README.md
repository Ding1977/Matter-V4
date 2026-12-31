# @matter/item-controller

## Summary

Item 内核的远程契约适配层：wire DTO、18 个错误码到 RemoteError 的映射、actor 推导；Remote 服务与 host 插件在后续工作包补齐。

## Model Experience

#### What the model sees

No model-visible surface.

#### Token effect

None.

#### KV Cache effect

None.

## Known Limitations and Deferred Work

- WP1 只交付包骨架、DTO、错误映射与 actor 纯函数；Typert Remote 服务、Cordis host 插件与 SSE 事件流在后续工作包补齐。
