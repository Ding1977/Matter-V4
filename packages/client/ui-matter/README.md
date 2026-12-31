# @matter/ui-matter

## Summary

Matter 客户端外壳：contract / domain / apply 三层骨架、路由、locale、mock 与 remote 适配层（`createRemoteItemClient`，含 SSE 订阅）及三视图 view model 投影。

## Model Experience

#### What the model sees

No model-visible surface.

#### Token effect

None.

#### KV Cache effect

None.

## Known Limitations and Deferred Work

- 无 React 与 DSH client 依赖：浏览器 React 组件、槽位注册与录屏归 M3a；apply 层目前只有路由占位。
