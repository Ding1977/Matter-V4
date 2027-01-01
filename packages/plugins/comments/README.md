# @matter/plugin-comments

## Summary

评论插件：以独立 DSH 插件包提供 `Comment` 实体（`CMT-<n>`，按 `itemId` 关联 Item）与独立 `comment_events` 事件流（`comment/added`）、内存 `CommentStore` 端口与 `MemoryCommentStore`、`CommentService`、`matterComments` 3 个 Remote 方法与 `comment/*` 2 个错误码，以及 Cordis host 插件与 bundle patch。评论不是 Item capability，不写 Item 字段或内核事件；存在 `matterAccess` 时可选注册成员动作。

## Configuration

插件配置为 `{ now?: () => number }`（默认 `Date.now`）。bundle patch `cordis.patch.yml` 插入一行 `id: matter-plugin-comments`、`name: '@matter/plugin-comments/host'`、`config: {}`。插件依赖 `item` 服务校验目标 Item 存在；挂载后 `ctx.matterComments` 是 `CommentService`，Remote 命名空间为 `matterComments`（宿主服务键 `matterCommentsRemote`）。可选注入 `matterAccess` 时调用 `registerMemberActions(['matterComments/add', 'matterComments/list', 'matterComments/events'])`，插件释放或权限服务撤下时撤销注册；缺失时仅 owner 可调用且评论仍工作。

## Contract

- `matterComments` 3 个方法：`add(itemId, request) → Comment`、`list(request?) → { comments, next? }`、`events(request?) → { events, next? }`；请求 DTO 不含 `author` / `actor` / `createdAt`，作者由 `resolveCaller(ctx.invocation)` 推导（owner 为 `user:owner`，成员为 `user:<memberId>`）。
- `Comment` = `{ id, itemId, author, body, createdAt }`：`body` 去首尾空白后 1–4000 字符且拒绝 NUL；Item 不存在或非法为 `comment/item-not-found`，参数非法为 `comment/invalid`。
- `CommentStore` 端口：`insertComment(comment, event)`（评论与事件原子写入）、`getComment`、`listComments`、`appendEvent`、`readEvents`；`MemoryCommentStore` 持有独立 `seq` 的只追加 `comment_events`，与内核事件序列无关。
- `list` 按 `createdAt` / `id` 升序，默认 50、最大 200，opaque base64url 游标；`events` 按 `seq` 升序，默认 100、最大 200，`next` 为末条 `seq`。
- 事件 `comment/added` 的 payload 为 `{ comment, actor, at }`，`itemId` 列在事件行上；不进入 `matterItems/events` 或 DSH 会话日志。M6 不做评论编辑、删除、回复线程或 @ 提醒。
- 错误码 `comment/invalid`、`comment/item-not-found` 经 `RemoteErrorDetailsMap` 声明合并并映射为 `RemoteError`；DTO 为纯 JSON 值。

## Model Experience

#### What the model sees

None（插件不向模型注入提示词、工具或会话内容）。

#### Token effect

None.

#### KV Cache effect

None.

## Known Limitations and Deferred Work

- 内存 provider，无持久化与跨进程恢复；宿主重启后评论与事件清空。
- 不提供评论编辑 / 删除 / 回复线程 / @ 提醒 / 富文本，也不提供 Timeline UI 第五源合并。
- 权限插件缺失时只有 owner 可调用（插件本身不实现认证 Provider 或 policy）。
- `lib/` 契约产物（`typert.host.*`、`typert.remote-client.*`、`host.*`）由 `build` 生成，不提交进 git。
