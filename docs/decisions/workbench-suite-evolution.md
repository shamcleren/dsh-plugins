# 产品定位升级：面向官方 DSH 生态的旗舰工作台套件

日期：2026-12-08。

## 背景

随着官方 DeepSeek Harness (`@deepseek-ai/dsh`) 持续演进，上游已原生提供公证签名的跨平台 Electron Desktop、实验性插件发现市场 (`@deepseek-ai/dsh-experimental-plugin-market-bundle`)、内置定时调度、工作树、多代理协同和 Windows 沙箱。与此同时，2026 年个人与团队 AI 工作台的主流形态呈现出以下趋势：

1. **全渠道常驻代理**：在 Mac mini / Linux 服务器 / 个人电脑上常驻运行，通过微信、企业微信等 IM 随时触发任务、处理审批并接收主动交付。
2. **垂直闭环工作台**：超越纯聊天界面，以“扫描 → 证据审计 → 分支修复 → 自动复扫 → 通知汇报”等闭环交付真实工程价值。
3. **人机协同浏览器代理**：保留原页面上下文与人工登录/写操作审批边界，覆盖企业内网与 SaaS 门户。
4. **低摩擦标准分发**：通过 npm、GitHub Releases 与标准发现索引直接接入官方客户端，不强制用户克隆全仓或本地编译桌面壳。

## 决定

1. **定位升级**：本仓库由“重包装的自定义 DSH 发行版”升级为 **DSH Workbench Suite（DeepSeek Harness 旗舰工作台插件套件）**，聚焦三大核心能力柱（`im` 全渠道 IM、`security-scan` 代码安全审计修复闭环、`saas-browser-workspace` 通用人机协同 SaaS 浏览器）及 `github-workspace` / `web-search` / `wecom-tools` 协同扩展。
2. **双轨接入与宿主解耦**：
   - 支持单插件直装（npm、GitHub Releases 及兼容官方 Format-1 规范的 `dsh-market-index.json` 发现索引），原生兼容官方 DSH Web、官方 Desktop 与远程主机部署。
   - `apps/macos` 与 `desktop-share` 明确作为**可选的 macOS 原生增强壳**（提供官方 Electron 尚未内置的微信系统分享扩展、零中断热重启与崩溃自愈），不再作为使用核心插件的前提。
3. **解除 `127.0.0.1` 硬编码限制并统一 `owner` 鉴权**：
   - `im`、`security-scan`、`github-workspace`、`marketplace` 解除 `webServer.host !== '127.0.0.1'` 启动硬崩溃，使 `localhost`、`::1` 及受保护的远程主机/VPS/Docker 部署可用；所有管理 RPC 统一强制校验 `ctx.connection.admit(request)` 且 `principal.kind === 'owner'`，HTTP 500 不向客户端透传内部错误栈。
4. **跨插件松耦合协同（基于 Cordis 可选服务）**：
   - `im` 提供跨平台统一通知服务 `ctx.imNotify`（同时覆盖微信与企业微信，保持 `wechatPush` 与 `wechat_*` 工具向后兼容）。
   - `github-workspace` 提供只读工作区目录服务 `ctx.githubWorkspace`。
   - `security-scan` 通过结构化可选接口消费上述服务，在不引入跨包硬依赖、保持 `shamcleren/dsh-security-scan` 独立分发的前提下，打通 **GitHub 仓库发现 → 安全扫描 → 修复复扫 → IM 高危/完结通知** 闭环。
5. **一键场景装配 (`dhp mode apply`)**：
   - 将 `docs/modes.json` 扩展至 4 套审核场景（`remote-development`、`devsecops-workbench`、`research-briefing`、`enterprise-ops`），并通过 `dhp mode apply <id> [--dry-run]` 真正完成缺失插件的安装，同时坚持不自动修改用户模型、凭据、默认预设或定时任务的安全边界。
6. **去内网残留与产物瘦身**：
   - 清理硬编码占位域名、默认私有 OAuth Client ID 及历史内网组件残留；`marketplace` 聚焦 GitHub 公开源 + 可选通用自建 GitLab OAuth 源。
   - 生产发布包不再携带巨型前端 `.js.map`；`saas-browser-workspace` 清除 v0.1 死代码并泛化为多站点可视化配置；`dsh-pet` 精简内置宠物至单个轻量起始包（保留用户目录扩展能力），同步补齐 URL-only GitHub Releases 迁移脚本兼容性。

## 影响

- 核心插件可直接服务更广泛的官方 DSH Web / Desktop / 远程 Linux 主机用户，不再被 macOS 本地编译门槛限制。
- 跨插件能力通过公开可选 Cordis 服务协作，不破坏各组件的独立安装、独立卸载与独立发布契约。
- `dsh-market-index.json` 经官方 `@deepseek-ai/dsh-plugin-market-index` 严格校验，并由回归测试保证与 `marketplace.json` 同步。
