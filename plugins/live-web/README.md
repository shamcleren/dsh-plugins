# 实时网页 · Live Web

**把任意 HTTPS 网页自然融入当前对话——免 MCP、免预配、不用每次点名插件。** 直接在聊天里贴一个网址或描述要查看的网页，Agent 会自动打开并读取真实页面结构，用开放式数据绑定 GenUI（Bento 指标卡、滑块实时推演、分布图、可排序/筛选/展开表格、横向卡片流与内联表单）在对话里直接呈现；遇到登录自动接管，非只读写操作直接在输入框上方浮出截图与参数确认卡。

本插件通过 DSH 公开扩展点工作，兼容目标为官方 **0.2.1-rc.5 Web profile**（单机 owner 使用），支持「Session 级即开即用任意 HTTPS 网页」与「已收藏常用站点策略」两种模式。

## 离线体验

在开发仓库安装好 workspace 依赖后，从仓库根目录执行以下命令，用浏览器打开生成的 `dist/live-web-preview.html` 即可试用。页面运行真实的 Open Data-Bound GenUI 渲染器与对比组件，使用合成数据，不连接网站、模型、账号或现有 DSH 安装。

```sh
pnpm --filter @shamcleren/dsh-live-web run preview
```

1. 切换顶部 4 个真实网页场景：**工单分诊台**（Bento Hero + SLA 环 + `segmented-control` 即时切换 + `choices` 决策 + 页内建单）、**配额实时推演**（拖动 `slider` 实时公式重算月费与 QPS + 一键填入目标节点数）、**PR 评审台**（`steps` CI 阶段 + `timeline` + 覆盖率环 + 评论/合并审批）、**服务目录漫游**（横向 `carousel` 卡片流 + 卡片对比）。
2. 在各场景中直接拖拽滑块、切换视图、本地过滤/排序/展开表格或点击页面控件，体验零模型往返的流畅本地交互与 Session 级安全闭环。

## 自然融入对话的工作方式

- **无需显式点名，开箱即用。** 只要在普通会话中提到任意 HTTPS 网址、已收藏站点，或让 Agent 查看/筛选/对比/操作网页内容，模型就会自然调用 `web_browse` 与 `web_present`——不必再说「用 SaaS 控制台打开」。也可以点击输入框左下角轻量的地球图标，随时粘贴网址或一键切入常用站点。
- **零前置配置接入任意 HTTPS 网页（无 MCP）。** 无需提前写 YAML、配站点或写 CSS 选择器：本插件为当前会话建立隔离的临时网页边界，自动提取主内容区数据表、重复卡片集合、表单字段、正文列表、原生搜索框及同源安全链接/Tab/分页；已收藏站点继续严格执行其 `allowedOrigins`、`navigationPaths` 与 `execution` 策略。
- **开放式数据绑定智能界面（Open Data-Bound GenUI）。** `web_present` 不局限于固定模板：模型可按当前网页与问题自由编排 `spec`（Bento `grid`、`hero`、环形/条形 `progress`、`segmented-control` + `when` 即时切屏、`slider` + `computed` 实时推演、`choices` 决策卡、`carousel` + `entity-card`、`timeline`、`steps`、图表、可排序筛选表与内联表单），并通过 `$bind` 指令直绑真实 DOM 数据与控件，同时提供 `searchSite`、`triggerControl`、`followup` 会话级交互闭环。
- **对话内一键登录、直点交互与高危确认。** 平时零打扰（底部状态条在无活跃网页时完全隐藏）；有网页接入后在输入框上方呈现极简状态条。遇到跨域 SSO 或登录页时，自动提取非敏感一键登录按钮（如「快速登录」）直接渲染在对话内供单次点击并自动续跑任务（密码/扫码登录可随时展开实时 Chromium 页面，凭据永不进入模型上下文）。同页搜索和只读导航可直接更新卡片。其他操作可交给 Agent 继续处理。删除、发布、支付、审批等高危操作以及 Agent 自主发起的非只读写操作仍需带标框冻结截图与参数 Diff 的二次确认。
- **历史轮次保留只读快照。** 旧轮次卡片在对话中保持可读，仍支持本地排序、筛选、切 Tab 与滑块推演，同时自动禁用会话操作按钮，避免复用旧行号误操作新页面。兼容渲染旧版 `saas_present` 会话历史记录。
- **会话独立与空闲回收。** 默认每分钟检查一次，回收空闲超过 30 分钟的浏览器；达到 20 个并发会话时优先回收最久未活跃的空闲会话。

## 卡片如何跟随网页变化

卡片顶栏显示网页来源和读取时间。实时卡片可从右上角刷新数据、查看原网页或打开侧栏。有记录时可切换智能视图和卡片对比。窄屏下工具栏会换行，配色跟随宿主的浅色或深色主题。

带放大镜的搜索框会在提交后搜索原网站。带筛选图标的输入框只过滤已读取的表格内容，输入时即时生效。

筛选、排序、展开、切换选项卡和滑块计算直接在前端完成。站内搜索和同页只读导航由浏览器执行，结果直接更新卡片，无需再次请求模型。点击顶栏的“刷新数据”可重读当前页面，网站不会重新加载。

聊天窗口可见时，同一会话的卡片、侧栏和输入框共用一条更新连接。工作区空闲时，网页结构或输入变化会触发重读。连续变化合并处理，同一张卡片通常只传变化字段。窗口转入后台后断开连接，回到前台重新核对最新状态。连接中断或增量无法校验时，插件先取完整状态，再临时按约 750 毫秒的间隔轮询，随后尝试恢复推送。

- 仅 `$bind` 绑定的数据随网页更新。模型写下的文字和历史消息保留生成时的内容。来源、路径或 URL 片段改变，或者 Agent 再次调用 `web_present` 时，原卡片退回只读快照。切换到后台、Agent 工作、等待确认和人工接管时暂停自动读取。
- 同一张卡片里，更新数据、重排同一批记录或追加读取时保留筛选、排序、展开、滑块和选项卡。无法确认记录身份、行被替换或列结构变化时会重建表格，以免把旧行的详情展开在另一条记录上。
- 每次读取增加 50 条，单页最多 200 条。统计只覆盖已读取的记录。“继续读取”只读取当前网页已加载的行，不会自动翻页或滚动。网页没有提供总量时，插件无法得知尚未加载的数据。虚拟表格声明总数未知时显示问号。分段表格共用筛选词，排序在各段内生效。正文中的附表单独摘取最多 20 条数据行。
- 操作前会重新核对控件、所在行及当前页面。目标变化时拒绝旧操作并尝试重读，绝不自动重放点击。重名记录按记录 ID 选择。站内搜索使用自己的输入框。自定义 `submit` 用于搜索、填表或下拉选择时，在 `groups` 中指定唯一的目标字段 ID。

## 本地回归验证

在仓库根目录运行以下命令。测试使用本地网页和隔离浏览器，模拟 DSH 服务与会话传输，无需登录业务站点或配置模型。

```sh
pnpm --dir plugins/live-web exec playwright install chromium
pnpm --filter @shamcleren/dsh-live-web run typecheck
pnpm --filter @shamcleren/dsh-live-web run build
pnpm --filter @shamcleren/dsh-live-web test
```

设置环境变量 `DSH_LIVE_WEB_UI_ARTIFACT_DIR` 可保存界面截图。`tests/workspace-updates.spec.mjs` 覆盖增量校验、慢连接、断线回退和后台暂停。工单用例会分别走推送和轮询两种路径，并在推送模式下检查首次读取后无需再轮询状态。快速登录用例分别从输入框上方和侧栏单击模拟登录按钮，检查会话状态更新和网页布局变化后，原网页只收到一次点击，任务只续跑一次。`tests/agent-ui.spec.mjs` 中的工单用例从真实卡片发起搜索，再由网页主动改动工单、重排行并切到登录界面，检查卡片状态、统计范围、接管和模型续跑次数。

## 安装与升级

先退出 DSH，在仓库执行：

```sh
git pull --ff-only
./dhp plugin install live-web
./dhp restart
```

- **浏览器隔离**。随包注册的 `live-web-browser` 默认启用，首次网页操作才启动 Playwright 管理的独立 Chromium。无头和有窗口模式均使用独立应用及临时用户目录。旧配置中的 `channel`、`executablePath` 不再选择系统浏览器。保留 `headless`、`storageStatePath`、`authProfiles`、代理和审批策略。请勿另行加载可启动系统浏览器的服务。
- **从旧版 `saas-browser-workspace` 无痛迁移**：已安装旧插件的用户直接执行 `./dhp update`（或 `./dhp plugin install live-web`），事务升级会自动移除旧包、安装 `@shamcleren/dsh-live-web`，并迁移 `cordis.patch.yml` 中的旧覆盖项（`saas-browser-workspace` → `live-web`、`saas-browser-runtime` → `live-web-browser`）。旧本机站点文件 `DSH_HOME/saas-browser-workspace/sites.json` 会在首次打开时自动兼容读取，后续修改写入 `DSH_HOME/live-web/sites.json`（不删除旧文件）。

### 浏览器安装与离线使用

默认 `autoInstall: true`。缓存缺失时，首次操作按所选驱动下载匹配版本。macOS 默认缓存位于 `~/Library/Caches/ms-playwright`，可用 `PLAYWRIGHT_BROWSERS_PATH` 指定其他目录。应用和插件包均不内置浏览器。安装失败时请检查网络及缓存权限，随后重试。不会调用系统 Chrome 或 Edge。

离线机器可在相同系统、架构及插件版本的环境下预装浏览器。使用插件所在 Web profile 的 Node 和 Playwright，在该 profile 下执行 `node node_modules/playwright/cli.js install chromium`。预装与运行需使用同一缓存路径。将 `live-web-browser` 的 `autoInstall` 设为 `false` 时只使用插件锁定的 Playwright 浏览器，缓存缺失会拒绝启动。升级后需核对浏览器版本。

同一工作区复用页面及登录态。默认空闲 30 分钟后，下一次回收检查会关闭空闲工作区，并在没有其他上下文时关闭由本插件管理的浏览器。可用 `live-web.idleTimeoutMs` 调整。正在执行、人工接管及有效审批中的页面会保留。退出或重启后不自动恢复未保存的表单。macOS 上每个受管浏览器另有一个等待 Host 退出的轻量守护进程，仅用于异常断开时向该实例发送关闭命令。

### 按需收藏常用站点与策略配置

不需要配置也能立即浏览任意 HTTPS 网页；若某个高频网站需要保存专属登录路径、导航白名单、`promptHint` 或受限执行范围：

1. **可视化收藏**：点击输入框地球按钮里的「管理常用站点…」，或打开右侧「实时网页」面板右上角「站点」添加/收藏，保存后立即生效、无需重启。
2. **文件配置**（只读，与可视化收藏并存）：可在 `cordis.patch.yml` 的 `live-web` 条目中配置 `siteFile`、`sitesFile`、内联 `sites` 或 `executionStateDir`（也支持环境变量 `DSH_LIVE_WEB_SITE_CONFIG` / `DSH_LIVE_WEB_SITES_CONFIG` / `DSH_LIVE_WEB_STATE_DIR`，并兼容读取旧 `DSH_SAAS_*`）：

```yaml
- id: live-web
  config:
    sitesFile: /absolute/private/sites.json
    executionStateDir: /absolute/private/live-web-execution-state
```

## 站点配置格式

仅观察与浏览页面时，最小配置只需名称、入口地址和允许来源：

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

需要精细列表选择器、审批路径或受限执行能力时，可按站点实际 DOM 补充可选字段：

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

### 安全边界说明

- **`allowedOrigins` / `blockedHosts`**：允许来源必须精确包含协议、域名和端口；禁止域名及其子域名、云元数据地址（`169.254.169.254` 等）优先拒绝。远程明文 HTTP GET 导航仅在合法 HTTPS 目标存在时以本地 307 升级，不放行明文 HTTP。
- **原网页操作**可以在内嵌页面完成。若已将 `live-web-browser` 配置为 `headless: false`，空闲或人工接管时还可选「切到浏览器」，激活当前任务的原标签页。窗口中的操作由你直接完成，处理结束后点击「交还 Agent 并继续」。默认无窗口模式保留内嵌接管，不会另开网址或复制登录信息。Agent 发起的写操作仍需逐项确认。
- 点击**快速登录**后显示「正在登录…」。回合结束或页面插入其他控件不会让原按钮失效。登录请求尚未返回时，插件最多等待约 15 秒，不会自动补点。如果网页更换了按钮、切到下一步验证或需要扫码，请查看最新登录页并按提示操作。
- **`loginPaths` 与密码框检测**：登录路径及出现可见密码框的页面自动进入实时弹框人工接管，不进入模型观察。
- **`readOnlyLabels` 与破坏性拦截**：破坏性关键词（保存/发布/删除/分享/权限/上传/下载及英文对应词）始终被拒绝自动点击，即使写入 `readOnlyLabels` 也不会放行。
- **审批与去重收据**：确认截图在会话内存中保留 5 分钟，遮挡密码框、敏感字段与 `screenshotMasks`；执行提交通过唯一 `request_id` 去重并在 `executionStateDir` 持久化收据，绝不自动重发。

## 启动独立演示

准备仓库外、仅本人可读的站点与模型配置文件后运行：

```sh
pnpm --filter @shamcleren/dsh-live-web run build
DSH_LIVE_WEB_SITE_CONFIG=/absolute/private/site.json \
DSH_LIVE_WEB_MODEL_CONFIG=/absolute/private/model.json \
DSH_LIVE_WEB_PROMPT='打开目标网站，检索相关记录并在对话里生成可筛选对比的交互视图。' \
  pnpm --filter @shamcleren/dsh-live-web run demo
```

## 实际复用与扩展点

| 组件 / 扩展点 | 角色 |
| --- | --- |
| `@anweat/dsh-browser@0.2.3` | 复用的公开 `BrowserService` 浏览器会话管理（版本锁定）。 |
| `@changfenhuang/dsh-genui@0.16.0/embed` | 复用的开放 Data-Bound GenUI 对话组件与会话补参表单渲染。 |
| DSH 公开扩展点 | `defineTool`（含 `presentCall`）、`systemPrompt`、会话队列、`conversation.chat.turnTail`、`conversation.input.dock`、`conversation.input.left`、右侧面板、工具卡、`shell.overlay`、owner 鉴权 HTTP/RPC、`@deepseek-ai/dsh-home-paths`。 |
| 本插件提供 | Session 级零配置网页接入、多站点收藏与策略管理、开放式 `$bind` Data-Bound GenUI 编排、CDP 实时 JPEG 流、人工登录接管、输入框内联审批卡与会话空闲回收。 |

模型仅暴露三个通用工具：`web_browse`、`web_present`、`web_ask`。

## 范围与边界

- 面向单机本机 owner；不提供跨用户共享账号、完整远程桌面或文件上传/下载。
- 常用站点配置保存在本地 `DSH_HOME/live-web/sites.json`（`0600`），来自 `cordis.patch.yml` 的配置站点在 UI 中只读；首次升级自动兼容读取旧 `DSH_HOME/saas-browser-workspace/sites.json`。
- 查询结果、页面观察与审批截图保存在当前会话内存；执行收据可跨重启保留，但不恢复浏览器现场或未提交表单。
- origin 拦截、Service Worker 屏蔽和 WebSocket 关闭属于浏览器层约束，不等同于操作系统级网络沙箱。

## 验证

```sh
pnpm --dir plugins/live-web exec playwright install chromium
pnpm --filter @shamcleren/dsh-live-web run typecheck
pnpm --filter @shamcleren/dsh-live-web test
pnpm --filter @shamcleren/dsh-live-web run build
DSH_LIVE_WEB_MODEL_CONFIG=/absolute/private/model.json \
  pnpm --filter @shamcleren/dsh-live-web run test:smoke
```
