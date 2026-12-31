# @matter/ui-matter

## Summary

Matter 客户端外壳：contract / domain / apply 三层、mock 与 remote 适配层（`createRemoteItemClient`，含 SSE 订阅）、三视图 view model 投影，以及可加载的 DSH client 插件骨架（槽位、locale 与路由占位）。

## Model Experience

#### What the model sees

No model-visible surface.

#### Token effect

None.

#### KV Cache effect

None.

## Known Limitations and Deferred Work

- 呈现层视图仍是占位：三视图、文档详情正文与右栏内容在后续 PR 实现。
