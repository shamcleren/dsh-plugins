# 实时网页（Live Web）：Session 原生融入、Open Data-Bound GenUI 与任意站点交互边界

日期：2026-12-19。

## 背景

既有 `saas-browser-workspace`（「SaaS 工作台」）在安全执行与登录接管上已有完整边界（见 [执行边界决策](saas-browser-execution-boundary.md)），但在三个体验层面存在明显局限：

1. **展示层僵化**：对话中仅有一种固定的 5 字段卡片（`name/type/version/description/tags`），详情页与非列表页面退化为纯链接按钮；新查询发生后旧轮次卡片消失，无法回看。
2. **接入成本高**：未在 `sites.json` 或 `SiteManager` 预登记的站点无法直接打开；未配 CSS 选择器的网页无法识别列表与搜索框；非预登记 `approvalPaths` 无法发起逐项确认交互。
3. **品牌窄化与显式唤醒摩擦**：名称「SaaS 工作台」及工具前缀 `saas_*` 强烈暗示仅用于特定 SaaS 控制台；系统提示词置于较低顺序且偏重“已登记门户”，导致用户在普通对话中贴网址或查询网页时，模型往往不会主动启用，必须显式点名「用 SaaS 控制台」；同时登录、审批与快捷打开高度依赖右侧栏。

## 决定

### 1. 全量升级命名为「实时网页 · Live Web」（`@shamcleren/dsh-live-web`）与平滑迁移

- 插件目录、包名、catalog ID、Cordis 节点、工具与路由统一去 SaaS 化：
  - 目录与包：`plugins/live-web`、`@shamcleren/dsh-live-web`、catalog ID `live-web`、Cordis 条目 `live-web-browser` / `live-web`。
  - 模型工具：`web_browse`、`web_present`、`web_ask`（均实现 DSH 原生 `presentCall` 语义标题），替代 `saas_browser` / `saas_present` / `saas_ask`。
  - RPC / HTTP 路由：`/live-web`、`/api/live-web/frame`、`/api/live-web/live`。
- **老用户零破坏迁移**：
  - 在 `scripts/retired-plugins.mjs` 登记 `saas-browser-workspace`（`@shamcleren/dsh-saas-browser-workspace`）→ `live-web` 替换关系，并新增 `scripts/live-web-migration.mjs` 在 `dhp update` 暂存升级阶段将 `cordis.patch.yml` 中的旧覆盖项（`saas-browser-workspace` / `saas-browser-runtime`）迁移至 `live-web` / `live-web-browser`。
  - `SiteRegistry` 持久化路径升级为 `DSH_HOME/live-web/sites.json`（`0600`）；当新路径尚不存在时自动只读回退加载旧 `DSH_HOME/saas-browser-workspace/sites.json`，后续编辑写入新路径而不改动旧文件。
  - 客户端 `ToolCard` 与 `tool.call.toolview` 保持对历史 `saas_present` / `saas_browser` / `saas_ask` 对话记录的只读兼容渲染；服务端环境变量优先读取 `DSH_LIVE_WEB_*` 并回退支持 `DSH_SAAS_*`。

### 2. 自然融入 Session 对话流（零显式点名 + 输入框原生联动）

- **自然模型路由**：`live-web` 系统提示词移至 `order: 3200`（位于内置 `web_fetch` 与 `MCP_SERVERS` 之后），明确指导模型在对话中出现任意 HTTPS 网址、已收藏站点或需要实时读取/筛选/对比/交互的网页场景时直接调用 `web_browse` + `web_present`，无需等待用户点名插件；开放式无网址检索仍交由联网搜索发现链接后再衔接。
- **输入框上方自适应活态条（`conversation.input.dock`）**：无活跃网页时完全隐藏、零视觉占用；一旦当前会话打开网页，即在输入框上方显示极简单行状态条，并直接在对话流内展开登录接管入口、写操作 `ApprovalCard` 与 `web_ask` 参数表单——不再强制弹开右侧栏打断对话。
- **输入框快捷接入（`conversation.input.left`）**：在输入框工具栏提供极轻地球按钮，点击可快速输入任意 HTTPS 网址或一键选择已收藏站点。
- **零前置配置启动**：复用 `@anweat/dsh-browser` 默认启用的浏览器运行时（自动探测本机 Chrome / Edge），侧栏空态不再阻塞用户先注册站点。

### 3. 展示层采用开放式 Data-Bound GenUI（方案 A）

- `web_present` 除 `auto | dashboard | genui | table | details | summary | list | results` 预设视图与结构化 `blueprint` 外，开放完整的安全声明式 `spec`（`{ title?, gap?, computed?, items: [...] }`），允许模型结合网页语义与用户意图自由编排 `@changfenhuang/dsh-genui/embed` 的 33 种安全原语：Bento `grid`+`span`、`hero`、`stat`（含微折线与 delta）、`progress`（环形/进度条/目标线）、`segmented-control` + `when` 条件分支、`slider` + `computed` 实时本地公式推演、`choices` 交互决策卡、`carousel` + `entity-card` 卡片流、`timeline`、`steps`、`blocks`、`accordion`、`tabs`、`chart`、`table`、`keyvalue`、`callout` 与内联表单。
- **开放编排 + 零幻觉数据水合（`$bind`）**：支持 `records_table`、`records_cards`、`records_choices`、`records_chart`、`doc_table`、`doc_fields`、`doc_list`、`doc_text`、`page_search`、`page_actions`、`gaps`、`executions`、`metric` 从真实 `PageObservation` 水合数据；不可信网站文本统一转义，阻断行内 Markdown/KaTeX 注入。
- **严格动作白名单与会话闭环**：所有交互动作经 `sanitizeSessionAction` 校验，仅放行锚定真实观测的 `select:<recordId>`、`select-records`、`control:<ref>`、`search:<ref>`、`fill:<ref>`、`select-option:<ref>`、同源 `navigate:<url>`、`execute:debug|use`、`followup:<slug>`、`open-panel`/`open-browser`。禁用依赖宿主专用代码/剪贴板原语的节点。
- **历史轮次保留只读快照**：旧轮次保持可读与本地交互，同时通过移除 `GenuiActionContext` 自动禁用所有会话动作按钮，防止复用行号误操作新页面。

### 4. 控制层保持确定性硬编码与 Session 级安全基线

- 写操作逐项审批（`ApprovalCard` 的冻结带标框截图、before/after diff 与 DOM 指纹复查）、人工登录接管（`LiveBrowser`）、站点配置管理（`SiteManager`）及执行收据（`Executions`）均不由模型生成。
- Session 级临时网页仅允许 HTTPS（本机夹具允许 localhost HTTP），拒绝 URL 凭据与云元数据地址；若命中已收藏站点的 origin，强制沿用该站点的严格策略；非只读写入全路径自动开启逐项确认；跨域跳转、登录路径或可见密码框自动进入人工接管并阻断模型观察。

## 影响

- 普通对话中发送网址或提出网页查询/对比/操作需求即可自然获得开放式交互界面，无需点名插件、接入 MCP 或预配 YAML。
- 已安装旧版 `saas-browser-workspace` 的用户通过 `dhp update` 自动平滑替换，配置、站点收藏与历史会话卡片均受保护。
- 临时站点的通用静态资源放行属于浏览器层策略，不等同于操作系统级网络沙箱；高敏内网系统仍应通过收藏站点显式收敛 `allowedOrigins`。
