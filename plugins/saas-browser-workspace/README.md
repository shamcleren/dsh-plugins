# SaaS 工作台 · SaaS Browser Workspace

**让 Agent 找到候选记录，你在对话里筛选、对比，选好再继续。** 适合经常查看工单、服务目录或项目清单的人。需要核实网页、处理登录或审批变更时，再使用右侧工作台。

本插件通过 DSH 公开扩展点工作，兼容目标为官方 **0.2.1-rc.5 Web profile**。单机 owner 使用，站点需单独授权和配置。

## 离线体验

在开发仓库安装好 workspace 依赖后，从仓库根目录执行以下命令。用浏览器打开生成的 `dist/saas-preview.html` 即可试用。页面使用实际的筛选组件和六条虚构工单，不连接网站、模型、账号或现有 DSH 安装。

```sh
pnpm --filter @shamcleren/dsh-saas-browser-workspace run preview
```

1. 点「支付」标签，或在搜索框输入多个用空格分隔的关键词。名称、类型、版本、说明和标签都参与匹配。
2. 在两条记录上分别点「对比」。可以在中途切换筛选条件，已加入对比的记录会保留。点「清空筛选」恢复全部记录，点「清空对比」放回候选项。
3. 点「让 Agent 查看」。离线示例只展示选择结果。连接真实站点后，这一步才会在原会话中请求 Agent 只读查看这一条记录。

[查看离线示例截图](../../docs/plugins/saas-compare.png)

## 工作方式

- **查询留在对话里。** `saas_present` 的 `table`、`list` 和 `summary` 共用同一种交互。每轮回复下方显示最后一次成功展示的结果，工具步骤收起后仍可筛选。普通浏览步骤不会反复打开侧栏。需要补参或审批时工作台会提示你处理。
- **搜索有明确范围。** 本地筛选只覆盖本批已读取的记录，按站点配置最多取页面前 50 个可见卡片。类型旁的数量会随关键词和标签更新。要查下一页或扩大网站查询范围，请在对话里继续说明。
- **选择跟着结果走。** 对话卡和侧栏共享本次筛选及对比。展开原网页、执行结果或站点管理，记录仍在原处。断线时能看旧结果，不能发起操作。新一批记录、站点或工作台实例会清空筛选和对比，旧消息仅保留工作台入口。
- **网页控制权归你。** 登录时自动弹出实时 Chromium 页面，暂停模型观察。已登记审批路径的变更先展示操作前的截图、目标控件和参数差异。owner 点击确认后，服务端复查 DOM 指纹并单次执行。文字回复不能代替确认。
- **会话独立。** 默认每分钟检查一次，回收空闲超过 30 分钟的浏览器。达到 20 个会话时，优先回收最久未活跃的空闲会话。

## 安装与配置

先退出 DSH，在仓库执行：

```sh
git pull --ff-only
./dhp plugin install saas-browser-workspace
```

在 `~/.dsh/profiles/web/cordis.patch.yml` 确保浏览器运行时已启用（如已启用 `@anweat/dsh-browser`，保留原 `browser` 条目并将 `saas-browser-runtime` 设为 `disabled: true`）：

```yaml
- id: saas-browser-runtime
  config:
    enabled: true
    channel: chrome
    headless: true
    automationMode: standard
```

执行 `./dhp restart` 后：

1. **可视化配置**。打开会话右侧的 **SaaS 工作台**，点击「添加站点」或右上角「站点」，填写名称和 HTTPS 入口。按需补充登录路径、允许来源和只读按钮文案。保存后无需重启。
   - 只需查看原网页时，可跳过「识别结果卡片」。
   - 要在对话里筛选，展开「识别结果卡片」。填写每条记录的容器选择器（如 `.result-card`）和容器内的名称选择器（如 `.card-title`）。说明、类型、版本和标签可选。选择器必须与目标网页匹配。
   - 这里的规则仅读取网页内容。网站搜索框、列表空态和执行规则通过下方文件配置。
2. **文件配置**与可视化站点可以并存。也可在 `cordis.patch.yml` 的 `saas-browser-workspace` 条目中配置只读的 `siteFile`（单站点 JSON）、`sitesFile`（多站点 JSON 数组或 `{ "version": 1, "defaultSiteId": "...", "sites": [...] }`）、内联 `sites` 或 `executionStateDir`：

```yaml
- id: saas-browser-workspace
  config:
    sitesFile: /absolute/private/sites.json
    executionStateDir: /absolute/private/saas-execution-state
```

首次安装使用 `plugin install`；已安装用户后续执行 `./dhp update` 获取 catalog 更新。未配置任何站点时面板会引导用户添加站点，不会访问任何默认外部网站。

## 站点配置格式

仅观察与浏览门户页面时，最小配置只需名称、入口地址和允许来源：

```json
{
  "id": "ops-portal",
  "name": "Operations Portal",
  "url": "https://portal.example.com/",
  "allowedOrigins": ["https://portal.example.com", "https://sso.example.com"],
  "loginPaths": ["/login"],
  "readOnlyLabels": ["View Logs", "Inspect"],
  "promptHint": "Start from the Incidents tab and filter by active status."
}
```

需要结构化列表检索、审批写入或受限聊天/执行能力时，可按站点实际 DOM 补充可选字段：

```json
{
  "id": "service-catalog",
  "name": "Service Catalog",
  "url": "https://portal.example.com/catalog",
  "allowedOrigins": ["https://portal.example.com", "https://login.example.com"],
  "blockedHosts": [],
  "loginPaths": ["/login"],
  "navigationPaths": ["/projects"],
  "navigationQueryKeys": ["space"],
  "approvalPaths": ["/projects/settings"],
  "readOnlyLabels": ["Configuration", "Overview"],
  "promptHint": "Use the search input to filter items before opening details.",
  "selectors": {
    "search": ".search-input",
    "results": ".result-list",
    "card": ".result-card",
    "name": ".card-title",
    "type": ".card-type",
    "version": ".card-version",
    "tags": ".card-tag",
    "description": ".card-description"
  },
  "emptyText": "No results",
  "screenshotMasks": [],
  "execution": [
    {
      "mode": "use",
      "origin": "https://app.example.com",
      "paths": ["/run"],
      "scope": ".runner",
      "input": "textarea.prompt",
      "submit": "button.send",
      "output": ".reply",
      "busy": ".busy",
      "error": ".error",
      "labels": ["Launch App"]
    }
  ]
}
```

### 字段与安全策略说明

- **`allowedOrigins` / `blockedHosts`**：允许来源必须精确包含协议、域名和端口；禁止域名及其子域名优先拒绝。对 GET 页面导航，若站点将登录跳转指向明文 HTTP，仅在**同域且已授权的 HTTPS 来源**存在时以本地 307 升级，保留路径与参数，不放行明文 HTTP。
- **`loginPaths`**：登记业务站点自身的同源登录路径（精确 pathname），这些页面仅交给用户在实时弹框操作，不进入模型观察。
- **`navigationPaths` / `navigationQueryKeys`**：限制 `saas_browser` `open.url` 允许访问的同源路径与查询参数键；外站、凭据、fragment、未登记路径与额外参数一律拒绝。
- **`readOnlyLabels`**：除内置中性只读标签外，允许直接点击的站点只读导航按钮文案。破坏性关键词（如保存/发布/删除/分享/权限/上传/下载及英文对应词）始终被拒绝，即使写入 `readOnlyLabels` 也不会放行。
- **`promptHint`**：附加到系统提示词中对应站点条目的简短指引（最多 2000 字符）。
- **`approvalPaths`**：与入口同源的精确路径，开启逐项确认写入（点击、填写、下拉选择）。确认截图在会话内存中保留 5 分钟，遮挡密码框、敏感字段与 `screenshotMasks`。
- **`execution`**：最多两条规则（`mode: "debug"` 与 `mode: "use"`）。每条规则可配置 `labels` 声明触发导航的按钮文案；`mode: "use"` 的 `labels` 仅在当次点击期间允许打开一个匹配已登记执行路径的新窗口。提交通过唯一 `request_id` 去重并在 `executionStateDir` 按会话与站点隔离持久化收据，绝不自动重发。

## 多站点交互流程

1. 当注册多个站点时，用户可在工作台顶部下拉框或 **“站点”** 面板切换当前会话站点、设置默认站点；Agent 也可在 `saas_browser` 的 `open` 动作中通过可选 `site` 参数（站点 ID 或名称）定向打开目标门户。
2. 缺少业务参数时，Agent 调用 `saas_ask` 渲染表单（拒绝索取密码、验证码或密钥）；遇到登录跳转自动暂停并弹出实时登录页，完成后点击 **“交还 Agent 并继续”**。
3. Agent 通过 `saas_browser` 观察页面，调用 `saas_present` 在对话中展示查询结果。点击 **「让 Agent 查看」** 后，同一会话会收到一条只读请求，包含记录在原列表中的序号和名称。需要核对实时原网页时可打开右侧工作台。
4. 在 `approvalPaths` 页面上，写操作生成确认卡，由本机 owner 核对截图和字段变更后单次确认执行。

## 启动独立演示

准备仓库外、仅本人可读的站点与模型配置文件后运行：

```sh
pnpm --filter @shamcleren/dsh-saas-browser-workspace run build
DSH_SAAS_SITE_CONFIG=/absolute/private/site.json \
DSH_SAAS_MODEL_CONFIG=/absolute/private/model.json \
DSH_SAAS_PROMPT='打开已注册门户，检索相关记录并让我选择一条查看详情。' \
  pnpm --filter @shamcleren/dsh-saas-browser-workspace run demo
```

演示打包真实 tarball 并通过官方 CLI 安装到独立临时 profile，使用配置的真实 DSH 模型适配器（无硬编码回复或脚本配方）。模型凭据通过 `apiKeyEnv` + 专用 credentials 服务导入，不允许内联 `apiKey` 或自定义认证 headers。

## 实际复用与扩展点

| 组件 / 扩展点 | 角色 |
| --- | --- |
| `@anweat/dsh-browser@0.2.3` | 复用的公开 `BrowserService` 浏览器会话管理（版本锁定）。 |
| `@changfenhuang/dsh-genui@0.16.0/embed` | 复用的会话补参表单渲染。 |
| DSH 公开扩展点 | `defineTool`、`systemPrompt`、会话队列、`conversation.chat.turnTail`、右侧面板、工具卡、`shell.overlay`、owner 鉴权 HTTP/RPC、`@deepseek-ai/dsh-home-paths`。 |
| 本插件提供 | 多站点注册表与可视化管理、受限观察/动作、来源与重定向策略、CDP 实时 JPEG 流、人工接管、逐项审批卡与会话空闲回收。 |

模型仅暴露三个工具：`saas_browser`、`saas_present`、`saas_ask`。

## 范围与边界

- 面向单机本机 owner；不提供跨用户共享账号、完整远程桌面或文件上传/下载。
- 站点配置保存在本地 `DSH_HOME/saas-browser-workspace/sites.json`（`0600`），来自 `cordis.patch.yml` 的配置站点在 UI 中只读，避免覆盖用户手动维护的配置。
- 查询结果、页面观察与审批截图保存在当前会话内存；执行收据可跨重启保留，但不恢复浏览器现场或未提交表单。
- 登录页面不进入模型观察；业务观察过滤已识别的密码/密钥控件与 `screenshotMasks` 区域，实时画面仅限本机 owner 鉴权访问。
- origin 拦截、Service Worker 屏蔽和 WebSocket 关闭属于浏览器层约束，不等同于操作系统级网络沙箱。

## 验证

```sh
pnpm --filter @shamcleren/dsh-saas-browser-workspace run typecheck
pnpm --filter @shamcleren/dsh-saas-browser-workspace test
pnpm --filter @shamcleren/dsh-saas-browser-workspace run build
DSH_SAAS_MODEL_CONFIG=/absolute/private/model.json \
  pnpm --filter @shamcleren/dsh-saas-browser-workspace run test:smoke
```

自动化测试覆盖：
- 多站点注册表加载、严格 Schema 校验、`0600` 持久化、原子写入与配置只读保护。
- 30 分钟空闲浏览器回收、被动轮询不干扰回收、活跃会话保护、20 会话 LRU 回收与全忙降级。
- 站点 CRUD RPC（含 owner-only 鉴权拦截）、多站点切换（RPC 与工具 `site` 参数）、通用系统提示词与 `promptHint` 动态注入。
- 真实 Chromium 下的中性默认只读标签、自定义 `readOnlyLabels`、破坏性标签阻断、受限执行与去重收据、逐项确认审批卡、CDP 实时流、HTTP → HTTPS 升级与越界重定向拦截。
- React + GenUI 浏览器测试覆盖对话卡与侧栏联动、筛选对比、旧卡失效、300px 深色窄栏、站点字段映射、表单校验、断连恢复、实时画面与审批卡。

验收 catalog 中的确切发布包时，在 smoke 命令前设置 `DSH_SAAS_ARTIFACT=/absolute/path/to/catalog-package.tgz`。
