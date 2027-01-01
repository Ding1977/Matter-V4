# @matter/plugin-team

## Summary

团队插件：以独立 DSH 插件包提供 `Team` 实体与成员 actor 列表（`TEAM-<n>`）、内存 `TeamStore` 端口与 `MemoryTeamStore`、`TeamService`、`matterTeams` 5 个 Remote 方法与 `team/*` 3 个错误码，以及 Cordis host 插件与 bundle patch。团队独立于 Item 与权限插件；存在 `matterAccess` 时可选注册成员只读动作。

## Configuration

插件配置为 `{ now?: () => number }`（默认 `Date.now`）。bundle patch `cordis.patch.yml` 插入一行 `id: matter-plugin-team`、`name: '@matter/plugin-team/host'`、`config: {}`。挂载后 `ctx.matterTeams` 是 `TeamService`，Remote 命名空间为 `matterTeams`（宿主服务键 `matterTeamsRemote`）。可选注入 `matterAccess` 时调用 `registerMemberActions(['matterTeams/getTeam', 'matterTeams/listTeams'])`，插件释放或权限服务撤下时撤销注册；缺失时 owner 仍可读写。

## Contract

- `matterTeams` 5 个方法：`createTeam(request)`、`getTeam(teamId)`、`listTeams()`、`addMember(teamId, request)`、`removeMember(teamId, request)`；请求 DTO 不含调用者 `actor` / `owner`，写入方法的调用者 actor 由 `resolveCaller(ctx.invocation)` 推导并仅做格式校验。
- `Team` = `{ id, name, description?, owner, members, createdAt, updatedAt }`：`name` 去首尾空白后 1–64 字符、拒控制字符、全局唯一（重复 `team/conflict`）；`description` ≤ 500 字符；`owner` 固定 `user:owner`；`members` 为 `user:<id>` / `bot:<id>` actor（≤ 100 字符）去重保序；无删除团队、无事件流。
- `addMember` / `removeMember` 对既有 / 缺失成员幂等 no-op 且不更新 `updatedAt`；未知团队与非法 actor 分别 `team/not-found` / `team/invalid`。
- 错误码 `team/invalid`、`team/not-found`、`team/conflict` 经 `RemoteErrorDetailsMap` 声明合并并映射为 `RemoteError`；DTO 为纯 JSON 值。

## Model Experience

#### What the model sees

None（插件不向模型注入提示词、工具或会话内容）。

#### Token effect

None.

#### KV Cache effect

None.

## Known Limitations and Deferred Work

- 内存 provider，无持久化与跨进程恢复；宿主重启后团队与成员清空。
- 不提供团队删除 / 归档、角色权限与团队绑定 Item 字段；成员列表不自动包含 owner。
- 权限插件缺失时只有 owner 可调用（插件本身不实现认证 Provider 或 policy）。
- `lib/` 契约产物（`typert.host.*`、`typert.remote-client.*`、`host.*`）由 `build` 生成，不提交进 git。
