# @matter/plugin-access

## Summary

权限插件：以独立 DSH 插件包提供 `member` 主体（`PrincipalMap` 声明合并）、`Member`（`MEM-<n>`）成员目录与内存 `MemberStore`、Bearer `mat_` 认证 Provider 与按成员缓存的 Peer、`member` 远程访问 policy 与成员动作注册 seam、`matterAccess` 5 个 Remote 方法与 `access/*` 2 个错误码，以及 Cordis host 插件与 bundle patch。

## Configuration

插件配置为 `{ now?: () => number }`（默认 `Date.now`）。bundle patch `cordis.patch.yml` 插入一行 `id: matter-plugin-access`、`name: '@matter/plugin-access/host'`、`config: {}`。插件注入 `connection`、`connection:authentication` 与 `remoteAccess`；挂载后 `ctx.matterAccess` 是 `MatterAccessService`，Remote 命名空间为 `matterAccess`（宿主服务键 `matterAccessRemote`）。

## Contract

- `matterAccess` 5 个方法：owner 可调 `createMember({ name })`（返回 `{ member, token }`，明文 token 只返回一次）、`getMember(memberId)`、`listMembers()`、`revokeMember({ memberId })`；`whoami()` 返回 `{ actor, kind, id? }`（owner 为 `{ actor: 'user:owner', kind: 'owner' }`，成员为 `{ actor: 'user:MEM-1', kind: 'member', id: 'MEM-1' }`）。请求 DTO 不含调用者 `actor` / `owner`。
- `Member` = `{ id, name, createdAt, revokedAt? }`：`name` 去首尾空白后 1–64 字符、拒控制字符、可重名；token 为 32 字节随机 base64url 加 `mat_` 前缀（47 字符），store 只保存 `sha256(token)` 十六进制摘要索引，成员记录 / 列表 / 查询不含 token 或哈希。
- 认证 Provider 仅在 `Authorization: Bearer mat_...` 命中有效成员、`POST`、pathname 匹配 `^/api/matter[A-Za-z0-9]*/[A-Za-z0-9]+$` 时返回按 memberId 缓存的 `PeerScope`；SSE、exact Fetch 路由、`/connect`、`/api/remote.mux` 与非 Matter 命名空间返回 `undefined`（最终 401）。
- `member` policy 为活动成员绑定一条 `resource: { kind: 'global' }` 的 binding，动作集合 = 固定只读 `matterItems/get|list|events|derive|capabilities` 与 `matterAccess/whoami` + `registerMemberActions(actions)` 按引用计数注册、可 disposer 撤销的动作；吊销或缺失成员返回空 binding 与 `member-revoked` / `member-not-found` 理由；未列动作由 Gateway 返回 `remote-access/denied`。
- `registerMemberActions` 只接受 `<namespace>/<method>` 形式并拒绝内核写动作（`matterItems` 非固定只读）、`matterBots/*`、`matterExternal/*` 与 `matterAccess/*`（`whoami` 除外）；动作集合变化与成员吊销调用 `remoteAccess.invalidate`，吊销先销毁该成员缓存 Peer。
- 错误码 `access/invalid`、`access/not-found` 经 `RemoteErrorDetailsMap` 声明合并并映射为 `RemoteError`；DTO 为纯 JSON 值。插件释放时注销 Provider 与 policy、销毁全部缓存 Peer 并移除 `ctx.matterAccess`。

## Model Experience

#### What the model sees

None（插件不向模型注入提示词、工具或会话内容）。

#### Token effect

None.

#### KV Cache effect

None.

## Known Limitations and Deferred Work

- 内存 store，无持久化与跨进程恢复；宿主重启后成员目录与 token 清空。
- 仅全局白名单，无逐 Item ACL / 行级过滤、多用户角色、OAuth / SSO 与 token 轮换 UI。
- 不开放 bot / external 主体直连 RPC，不向成员开放内核写动作、`matterBots/*`、`matterExternal/*`、通知或集成示例；成员不能访问 SSE 或 DSH `session/*`。
- 权限插件不依赖团队插件，二者各自独立挂载；成员目录不自动同步团队成员。
- `lib/` 契约产物（`typert.host.*`、`typert.remote-client.*`、`host.*`）由 `build` 生成，不提交进 git。
