# IM 工作台

一个插件管理工作台的即时消息渠道，当前内置个人微信 iLink 与企业微信智能机器人。统一设置入口包含平台选择、连接开关、默认工作区、账号配置、连接状态和实际能力；不同账号、平台与会话保持隔离。

```sh
dhp plugin install im
dhp restart
```

进入 **设置 → 插件 → IM 工作台**，选择平台。个人微信点击扫码绑定；企业微信配置机器人凭据引用、允许用户与管理员，再启用接收。新安装默认不连接任何平台。企业微信文档、日程等办公能力仍由独立的 `wecom-tools` 提供。

| 平台 | 配置与使用 | 能力 |
| --- | --- | --- |
| 个人微信 | [扫码、账号、媒体、主动通知](README.wechat.md) | 文本、图片、文件、视频、审批、追问与持久化通知队列 |
| 企业微信 | [机器人凭据、用户权限与多机器人](README.wecom.md) | 单聊与群聊、文本、媒体、审批、追问与主动通知 |

`/help` 查看命令，`/workspace` 查询或选择工作区，`/new` 新建会话，`/status` 查看当前会话。微信和企微的管理员都可以用 `/session` 查看当前聊天的历史，发送 `/session <编号>` 切回其中一个会话。帮助、历史列表和工作区查询无需先创建模型会话，账号权限仍按各渠道配置执行。消息格式、媒体读取、Host 和连接失败使用不同提示，状态页只保留错误分类和时间，不显示消息正文或凭据。

渠道默认工作区使用“平台 · 名称”：例如 `微信 · 生活助手`、`企业微信 · 开发助手`。微信在设置页填写工作区名称（`wechat.workspaceName`）；企微使用当前机器人的名称（`wecom-aibot.name` 或 `bots[].name`）。未命名时，微信显示账号的稳定短标识，企微显示默认机器人或 Bot ID。微信多个账号仍共用其渠道默认工作区，不会为改名拆分会话。

升级时会更新原默认标题，之后只跟随本插件记录的自动标题；手动改名或明确选定的工作区保留。目录、工作区 ID 与历史会话不变，改名不重连账号。标题记录位于 `DSH_HOME/channels/im-workspace-titles/`，只存工作区 ID 和显示名。

## 统一主动通知（`im_targets` / `im_notify` / `ctx.imNotify`）

本插件提供跨平台统一通知服务 `ctx.imNotify`（包导出 `@shamcleren/dsh-im/notify`）以及两个模型工具：

- **`im_targets`**：列出当前已连接且可送达的通知目标（`{ id, platform, label, accountId }`），不包含任何凭据。渠道内会话仅能看到自身绑定的会话目标。
- **`im_notify`**：向微信或企业微信的活跃目标发送文本通知（支持 `text`、`targetId`、`platform`、`idempotencyKey`、`source`）。
  - **微信**：委托 `wechatPush` 与现有持久化 outbox，继续遵循 24 小时交互窗口、频控与幂等策略。原有 `wechat_*` 工具与 `ctx.wechatPush` 服务保持 100% 兼容。
  - **企业微信**：通过已认证的在线机器人向最近活跃会话或指定目标推送 Markdown 通知；未连接或无活跃目标时返回结构化 `{ ok: false, error }`，不伪造投递结果。
  - **多平台安全**：当多个平台同时存在可用目标且未指定 `platform` 或 `targetId` 时，默认拒绝并返回 `target-ambiguous`；渠道内会话禁止跨平台通知。
  - **宿主插件集成**：同进程宿主插件（如定时任务或安全扫描）可注入可选的 `ctx.imNotify` 服务调用 `listTargets()` 和 `send(...)`。

当宿主挂载了 `ctx.credentials` 服务时，个人微信 iLink Bot Token 优先通过稳定凭据引用 `WECHAT_ILINK_TOKEN_<sanitizedAccountId>` 读写，避免明文写入 `accounts.json`；历史 `accounts.json` 中的旧版 token 仍透明兼容，不丢失已有登录态。

## 远程与容器部署兼容性

管理 RPC（`/im/state`、`/im/sessionSource`）不再硬编码限制 `webServer.host === '127.0.0.1'`，可直接运行在 `localhost`、`::1`、`0.0.0.0` 及远程 VPS / Docker 部署中。所有 `/im/*` RPC 端点统一在读取请求体前校验 `connection.admit(request)` 与 `principal.kind === 'owner'`，非 owner 主体均返回 `403`。

## 从旧插件升级

已安装本仓库 `wechat` 或 `wecom-aibot` 时，退出 DSH 后执行 `dhp update`，再重新启动。受保护的更新事务会安装统一发布包、移除旧包并保留账号、凭据引用、工作区设置、消息游标、通知队列和会话绑定；原来未安装或停用的平台不会自动连接。旧配置命名空间 `wechat`、`wecom-aibot` 保留，新连接开关为 `connectionEnabled`，不重新解释旧版已忽略的 `enabled` 字段。

旧安装命令作为 `im` 的安装别名；已有旧包时会走相同的整体更新事务。卸载旧包名只卸载对应旧包，不卸载整个 IM。统一安装后的渠道启停在 IM 设置页操作，卸载整个插件使用 `dhp plugin remove im`。配置及插件数据不随卸载清除。

## 扩展平台（飞书 / Telegram / Slack 接入蓝图）

飞书、Telegram、Slack 等新平台尚未内置，但公共内核与注册契约已就绪。新增平台放置在 `src/adapters/<platform>/`，按以下蓝图接入即可复用同一包与统一管理入口：

1. **复用 `src/core/` 公共核心**：
   - `src/core/host-api.ts`：Host 会话、事件流、模型与追问桥接；
   - `src/core/channel-commands.ts` / `src/core/session-commands.ts` / `src/core/commands.ts`：统一管理命令（`/help`、`/workspace`、`/session`、`/model`、`/preset` 等）；
   - `src/core/approval.ts`：渠道审批瀑布流拦截与生命周期取消；
   - `src/core/channel-identity.ts`：会话 ID 前缀与侧边栏自动标题标记；
   - `src/core/workspace.ts` / `src/core/workspace-title.ts`：默认工作区引导与自动标题管理；
   - `src/core/wake.ts`：macOS 防休眠断言。
2. **注册到统一 Hub 与通知服务**：
   - 注入 `imHub` 并调用 `scope.imHub.register({ id, capabilities, state })`，将运行状态与错误分类暴露给统一设置页；
   - 注入 `imNotify` 并调用 `scope.imNotify.registerSender({ platform, listTargets, ownsTarget, send })`，自动接入 `im_targets`、`im_notify` 与 `ctx.imNotify`；
   - 平台自有认证凭据通过 `ctx.credentials` 管理，连接、重连与关闭流程由适配器自身负责并在 `ctx.effect` 清理。

架构参考与边界见 [统一 IM 决策](../../docs/decisions/unified-im.md)。本插件只使用锁定的 DSH `0.2.1-rc.5` 公开扩展点。
