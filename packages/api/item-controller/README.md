# @matter/item-controller

## Summary

Item 内核的远程契约适配层：wire DTO、18 个错误码到 RemoteError 的映射、`actor` 推导、`matterItems` Remote 服务（11 个方法，含 decision 回答与事件读取）、Cordis host 插件与 Typert 生成契约。

## Model Experience

#### What the model sees

No model-visible surface.

#### Token effect

None.

#### KV Cache effect

None.

## Known Limitations and Deferred Work

- 可见性钩子默认放行（单用户 owner）；行级权限过滤在 M6 接入。
- `lib/` 契约产物（`typert.host.*`、`typert.remote-client.*`、`host.*`）由 `build` 生成，不提交进 git。
