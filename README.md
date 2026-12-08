# DSH Workbench Suite · DeepSeek Harness 旗舰工作台套件

面向个人开发者与工程团队的 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）旗舰场景插件套件，围绕官方 DSH 的公开扩展点构建，**零私改上游源码**，兼容官方 **DSH Desktop、Web 与远程主机/VPS 部署**，并可选配套 macOS 原生增强壳。

核心聚焦三大高壁垒垂直能力与跨插件闭环：

1. **全渠道 IM 工作台 (`im`)**：统一管理个人微信与企业微信机器人，支持远程派活、审批、追问与跨平台主动通知 (`im_notify`)，已解除 `127.0.0.1` 硬锁，适配 Mac mini / Linux 服务器 7×24 常驻部署。
2. **代码安全审计与修复闭环 (`security-scan`)**：免模型 Token 的 Semgrep/Gitleaks/OSV 规则扫描 + 只读运行时基线 + 证据化 AI 审计 + 独立分支修复复扫闭环；可自动发现 `github-workspace` 仓库，并在扫描完结或命中高危问题时经 `im` 主动推送摘要。
3. **人机协同 SaaS 浏览器工作台 (`saas-browser-workspace`)**：支持多站点可视化管理、CDP 实时原页面分屏接管、写操作逐项审批卡与幂等执行收据，将企业内部门户与 SaaS 接入受控 Agent 工作流。

---

## 快速开始（双轨接入）

当前锁定并验证官方 `@deepseek-ai/dsh@0.2.1-rc.5`。你可以任选**轻量直装**或**托管工作台一键装配**：

### 方式一：单插件直装到已有官方 DSH（零克隆，推荐）

如果你已安装官方 DSH（Web 或 Desktop），无需克隆本仓库或编译本地壳：

- **npm 直接安装旗舰安全扫描**：
  ```sh
  dsh plugin --profile web add @shamcleren/dsh-security-scan@0.19.0
  ```
- **通过官方发现索引浏览全部套件**：本仓库提供经 `@deepseek-ai/dsh-plugin-market-index` Format 1 校验的 [dsh-market-index.json](dsh-market-index.json)，可在官方 DSH 插件发现页添加索引 URL：
  `https://raw.githubusercontent.com/shamcleren/dsh-plugins/main/dsh-market-index.json`

### 方式二：托管工作台 + 一键场景装配 (`dhp mode apply`)

适合希望统一管理锁定运行时、自动事务升级、多插件一键场景装配，或在 macOS 使用微信系统分享 / 热重启增强壳的用户（**无需预装 Node.js、npm 或 pnpm**）：

```sh
git clone https://github.com/shamcleren/dsh-plugins.git
cd dsh-plugins
make init                     # Linux 安装 Web 版；macOS 额外构建可选原生增强壳（仅 Web 加 WEB_ONLY=1）
./dhp mode list               # 查看 4 套精选场景组合
./dhp mode apply devsecops-workbench   # 一键安装安全审计 + GitHub + IM 闭环所需插件
./dhp restart                 # 启动或热重启 DSH
```

> 常用场景 ID：`remote-development`（远程开发）、`devsecops-workbench`（安全审计闭环）、`research-briefing`（资料简报）、`enterprise-ops`（企微协同 + SaaS 浏览器代理）。支持 `--dry-run` 先行预览，不自动修改你的模型、凭据或定时任务。更多安装选项（`WEB_ONLY=1`、自定义 `DIR`、故障续装与 `dhp gc`）见 [安装选项](docs/installation.md)。

---

## 插件矩阵

| 定位 | 插件名 | 核心能力与文档 |
| --- | --- | --- |
| **核心旗舰** | `im` | [统一管理个人微信与企微机器人、共享会话、审批、跨平台 `im_notify` 与远程部署](plugins/im/README.md) |
| **核心旗舰** | `security-scan` | [Python/Go/JS 安全扫描、证据化 AI 审计、修复复扫闭环与可选 IM/GitHub 联动](plugins/security-scan/README.md) |
| **核心旗舰** | `saas-browser-workspace` | [多站点人机协同 SaaS 浏览器：可视化站点配置、CDP 实时接管、写操作审批卡与幂等执行](plugins/saas-browser-workspace/README.md) |
| **协同基座** | `github-workspace` | [自动准备 `gh` CLI、按组织接入仓库、`git-crypt` 加密解锁、按仓库并发锁与自动同步](plugins/github-workspace/README.md) |
| **轻能力包** | `web-search` | [免 API Key 的 Exa 联网搜索与正文读取，支持自定义 MCP 端点与高可用重连](plugins/web-search/README.md) |
| **轻能力包** | `wecom-tools` | [企业微信文档、智能表格、日程、会议、待办与群聊摘要办公 Skill](plugins/wecom-tools/README.md) |
| **签名目录** | `marketplace` | [默认 GitHub + 可选通用自建 GitLab OAuth 的 SHA-256 签名插件目录页](plugins/marketplace/README.md) |
| **macOS 增强** | `desktop-share` | [macOS 分享扩展与微信转发文件导入当前对话草稿（需配合可选 macOS 增强壳）](plugins/desktop-share/README.md) |
| **macOS 增强** | `dsh-pet` | [轻量 macOS 桌面悬浮宠物、鉴权事件推送任务卡与外部自定义宠物包导入](plugins/dsh-pet/README.md) |

---

## 日常管理命令 (`dhp`)

安装后新开终端可在任意目录执行 `dhp`（仓库内可直接 `./dhp`）。**安装、更新或卸载插件前请先退出 DSH，完成后重启。**

```sh
dhp status                               # 只读查看运行状态、版本与待更新项
dhp doctor                               # 只读诊断安装、锁、兼容性、凭据权限与端口
dhp mode list                            # 查看全部场景组合
dhp mode apply remote-development        # 一键装配缺失插件（可加 --dry-run）
dhp plugin list                          # 查看全部插件安装状态与版本
dhp plugin install im                    # 安装或更新单个插件
dhp plugin update --all                  # 更新全部已安装的本仓库插件
dhp plugin exec security-scan -- --help  # 在当前工作目录执行已安装插件 CLI
dhp gc --keep 3                          # 清理历史 profile 备份与已确认失效的锁备份
dhp update                               # 同步 GitHub main 并事务升级运行时、插件与 App（离线加 --no-sync）
dhp restart                              # 重启 DSH（Web 模式加 --web）
```

卸载插件使用 `dhp plugin remove <插件名>`（保留配置与用户数据）。详细插件管理、源码开发安装与重启边界见 [插件管理指南](docs/plugin-management.md)。

---

## 安全与架构边界

- **最小权限与严格鉴权**：管理型 HTTP RPC 统一经官方 `connection.admit` 与 `owner` 主体校验，错误响应不回显内部堆栈或凭据；支持本机及受保护远程主机部署。
- **确定性供应链校验**：依赖安装禁用生命周期脚本 (`--ignore-scripts`)，发布包核对精确字节大小、SHA-256 与 `sourceDigest`；已同时支持本地 `artifacts/` 与不可变 GitHub Releases URL 分发（见 [发布分发决策](docs/decisions/release-artifact-distribution.md)）。
- **独立数据目录与原子事务**：配置、会话与凭据统一存储在 `~/.dsh`；更新使用暂存目录、事务日志与失败回滚，永不覆盖用户配置或终止未知进程。
- **可选 macOS 原生增强壳**：`apps/macos`（`dist/DeepSeek Harness.app`）为可选增强组件，补齐官方 Desktop 尚未提供的微信系统分享扩展、零中断热重启与崩溃自愈，详见 [macOS Shell 说明](apps/macos/README.md)。

---

## 开发与验证

仅开发源码时需要 Node.js 22.19+/24+ 与 pnpm 11；普通用户无需执行以下命令：

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm --dir runtime install --frozen-lockfile --ignore-scripts
pnpm typecheck
pnpm test
pnpm build
pnpm run market-index -- --check
pnpm test:macos   # macOS 原生增强壳验证
```

独立安全扫描分发仓为 [shamcleren/dsh-security-scan](https://github.com/shamcleren/dsh-security-scan)，由本仓源码经 `scripts/export-security-scan.mjs` 导出。

更多决策文档：[定位升级决策](docs/decisions/workbench-suite-evolution.md) · [工作台交付边界](docs/decisions/personal-workbench.md) · [安装设计](docs/decisions/unified-bootstrap.md) · [上游兼容](docs/upstream-migration.md) · [GitHub 维护](docs/github-maintenance.md)。
