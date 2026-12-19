import { createRoot } from 'react-dom/client'
import { useMemo, useState, useSyncExternalStore } from 'react'
import { AgentState, type AgentRemote, type PresentationSnapshot } from '../../src/agent-contract.js'
import { agentZh } from '../../src/agent-locales.js'
import { buildPresentationSnapshot } from '../../src/presentation.js'
import { agentStyles } from '../../src/client/agent-styles.js'
import { importedStyles } from '../../src/client/styles.js'
import { GenuiPresentation } from '../../src/client/GenuiPresentation.js'
import { QueryResults } from '../../src/client/QueryResults.js'
import { Icon } from '../../src/client/Icon.js'
import { createWorkspaceStore } from '../../src/client/workspace-store.js'

const t = (key: keyof typeof agentZh) => agentZh[key]
const gen = '00000000-0000-4000-8000-000000000001'

const ticketRows = [
  ['支付回调偶发超时', '故障', 'P1', '林晨', '收银台晚高峰出现重复回调，部分订单状态更新延迟 8–15 秒。', 'P1', '支付', '影响结算'],
  ['结算页优惠金额显示异常', '故障', 'P1', '林晨', '组合优惠券抵扣后，移动端仍短暂显示原价。', 'P1', '支付', '移动端'],
  ['订单导出增加退款状态', '需求', 'P2', '周宁', '财务对账需要区分部分退款和全额退款列。', 'P2', '订单', '财务'],
  ['补齐退款通知重试时间线', '任务', 'P2', '陈墨', '在订单详情时间线中记录每次回调重试的时间与状态码。', 'P2', '订单'],
  ['账单支持按门店维度汇总', '需求', 'P2', '周宁', '店长希望每周自动查看各门店交易总额与退款率。', 'P2', '支付'],
  ['清理过期配送模板规则', '任务', 'P3', '陈墨', '归档 2025 年遗留模板并交运营复核。', 'P3', '配送'],
] as const

const ticketObs = {
  id: '00000000-0000-4000-8000-000000000002',
  url: 'https://desk.example.test/issues?status=open',
  title: '工单中心',
  capturedAt: new Date().toISOString(),
  recordsState: 'ready' as const,
  recordSource: 'table' as const,
  columns: ['标题', '类型', '优先级', '负责人'],
  text: '',
  controls: [
    { ref: 'e1', label: '站内搜索', role: 'searchbox', value: '', canFill: true, canClick: false, sensitive: false, purpose: 'search' as const },
    { ref: 'e2', label: '下一页', role: 'link', value: '', canFill: false, canClick: true, sensitive: false, purpose: 'navigation' as const },
    { ref: 'e3', label: '新建工单', role: 'button', value: '', canFill: false, canClick: false, sensitive: false, purpose: 'readonly' as const, approval: ['click' as const] },
  ],
  truncated: false,
  records: ticketRows.map(([name, type, priority, owner, description, ...tags], index) => ({
    id: 'r' + index,
    name,
    type,
    version: priority,
    description,
    tags: [...tags],
    actions: [],
    meta: { 标题: name, 类型: type, 优先级: priority, 负责人: owner },
  })),
}

const cloudObs = {
  id: '00000000-0000-4000-8000-000000000003',
  url: 'https://cloud.example.test/clusters/prod-pay/quota',
  title: '生产集群配额与账单',
  capturedAt: new Date().toISOString(),
  recordsState: 'unavailable' as const,
  text: '',
  controls: [
    { ref: 'c1', label: '目标计算节点数', role: 'input', value: '8', canFill: false, canClick: false, sensitive: false, purpose: 'readonly' as const, approval: ['fill' as const] },
    { ref: 'c2', label: '提交扩容变更', role: 'button', value: '', canFill: false, canClick: false, sensitive: false, purpose: 'readonly' as const, approval: ['click' as const] },
  ],
  truncated: false,
  records: [],
  document: {
    blocks: [{
      kind: 'fields' as const,
      title: '当前集群线上配置（来自真实 DOM）',
      fields: [
        { label: '集群标识', kind: 'text' as const, state: 'value' as const, value: 'prod-pay-ap-east-1' },
        { label: '当前计算节点', kind: 'number' as const, state: 'value' as const, value: '8 节点（¥240/月/节点）' },
        { label: '当前持久化存储', kind: 'number' as const, state: 'value' as const, value: '1,000 GB（¥0.8/月/GB）' },
        { label: '自动弹性伸缩', kind: 'toggle' as const, state: 'value' as const, value: '', checked: 'on' as const },
        { label: 'Access Token', kind: 'text' as const, state: 'redacted' as const, value: '' },
      ],
    }],
    gaps: [],
    truncated: false,
  },
}

const prObs = {
  id: '00000000-0000-4000-8000-000000000004',
  url: 'https://git.example.test/org/pay-core/pull/418',
  title: 'PR #418 · 幂等回调去重与重试退避',
  capturedAt: new Date().toISOString(),
  recordsState: 'unavailable' as const,
  text: '',
  controls: [
    { ref: 'p1', label: '查看文件改动', role: 'tab', value: '', canFill: false, canClick: true, sensitive: false, purpose: 'navigation' as const },
    { ref: 'p2', label: '批准并合并', role: 'button', value: '', canFill: false, canClick: false, sensitive: false, purpose: 'readonly' as const, approval: ['click' as const] },
    { ref: 'p3', label: '发表评论', role: 'textbox', value: '', canFill: false, canClick: false, sensitive: false, purpose: 'readonly' as const, approval: ['fill' as const] },
  ],
  truncated: false,
  records: [],
  document: {
    blocks: [],
    gaps: [{ kind: 'editor' as const, label: '源码 Diff 编辑器（14 个文件）' }],
    truncated: false,
  },
}

const catalogObs = {
  id: '00000000-0000-4000-8000-000000000005',
  url: 'https://catalog.example.test/services',
  title: '内部服务目录',
  capturedAt: new Date().toISOString(),
  recordsState: 'ready' as const,
  recordSource: 'collection' as const,
  text: '',
  controls: [
    { ref: 's1', label: '搜索服务', role: 'searchbox', value: '', canFill: true, canClick: false, sensitive: false, purpose: 'search' as const },
  ],
  truncated: false,
  records: [
    { id: 'r0', name: 'Payment Gateway', type: '核心交易', version: 'v4.2', description: '统一收银台与渠道路由，P99 延迟 38ms，支持幂等重试。', tags: ['Go', '99.99% SLA'], actions: [] },
    { id: 'r1', name: 'Risk Sentinel', type: '风控引擎', version: 'v3.8', description: '实时反欺诈规则与模型评分服务，支持热更新策略。', tags: ['Rust', '实时'], actions: [] },
    { id: 'r2', name: 'Settlement Ledger', type: '财务清分', version: 'v2.9', description: '多币种日终对账、退款清分与审计流水归档。', tags: ['Java', '强一致'], actions: [] },
    { id: 'r3', name: 'Notify Hub', type: '消息触达', version: 'v1.7', description: '统一邮件、企微、短信和 Webhook 重试投递通道。', tags: ['Node', '异步'], actions: [] },
  ],
}

interface Scenario {
  id: string
  tabLabel: string
  prompt: string
  snapshot: PresentationSnapshot
  compareObs?: typeof ticketObs | typeof catalogObs
}

const scenarios: Scenario[] = [
  {
    id: 'triage',
    tabLabel: '工单分诊台',
    prompt: '打开 https://desk.example.test/issues?status=open，帮我梳理待处理工单，挑出最紧急的，顺便能直接筛选或提单。',
    compareObs: ticketObs,
    snapshot: buildPresentationSnapshot({
      id: '00000000-0000-4000-8000-000000000101',
      sessionId: 'preview',
      generation: gen,
      siteName: 'desk.example.test',
      siteSource: 'session',
      view: 'genui',
      title: '工单分诊工作台',
      observation: ticketObs,
      listing: ticketObs,
      spec: {
        gap: 14,
        items: [
          {
            type: 'grid',
            cols: 3,
            items: [
              {
                type: 'hero',
                span: 2,
                label: '当前待处理',
                value: { $bind: 'metric', bind: { kind: 'records_count' } },
                title: '2 条 P1 支付故障待优先处理',
                subtitle: '均集中在晚高峰收银台与结算页，建议先排查回调超时问题。',
                delta: 'P1 × 2',
                spark: [2, 3, 5, 4, 6, 6],
                tone: 'warning',
              },
              {
                type: 'card',
                flat: true,
                title: 'SLA 响应余量',
                items: [
                  { type: 'progress', variant: 'ring', value: 78, valueLabel: '78%', label: '15 分钟达标率' },
                  { type: 'text', size: 'caption', tone: 'muted', content: '值班人：林晨 · 交易研发' },
                ],
              },
            ],
          },
          {
            type: 'segmented-control',
            id: 'triage_mode',
            options: ['优先决策', '全部工单', '分布洞察', '快速建单'],
            value: '优先决策',
          },
          {
            type: 'col',
            gap: 12,
            when: { field: 'triage_mode', op: 'eq', value: '优先决策' },
            items: [
              {
                $bind: 'records_choices',
                title: '建议优先切入哪一条？',
                prompt: '支持多选对比，提交后 Agent 直接在原页面钻取详情',
                mode: 'multi',
                recommendedIndex: 0,
                limit: 4,
                submitLabel: '让 Agent 优先排查所选工单',
              },
            ],
          },
          {
            type: 'col',
            gap: 10,
            when: { field: 'triage_mode', op: 'eq', value: '全部工单' },
            items: [
              { $bind: 'page_search', placeholder: '直接搜索原网站工单库…', submitLabel: '站内检索' },
              { $bind: 'records_table' },
              { $bind: 'page_actions', refs: ['e2'] },
            ],
          },
          {
            type: 'grid',
            cols: 2,
            when: { field: 'triage_mode', op: 'eq', value: '分布洞察' },
            items: [
              { $bind: 'records_chart', kind: 'donut', groupBy: 'type', title: '按类型分布' },
              { $bind: 'records_chart', kind: 'bars', groupBy: 'meta', metaKey: '负责人', horizontal: true, title: '按负责人负载' },
            ],
          },
          {
            type: 'card',
            flat: true,
            title: '发起新工单（提交后触发工作台审批）',
            when: { field: 'triage_mode', op: 'eq', value: '快速建单' },
            items: [
              { type: 'input', id: 'new_title', label: '工单标题', placeholder: '例如：晚高峰支付回调增加幂等锁' },
              { type: 'segmented-control', id: 'new_prio', label: '优先级', options: ['P1 紧急', 'P2 常规', 'P3 排期'], value: 'P1 紧急' },
              { type: 'textarea', id: 'new_desc', label: '现象与影响范围', rows: 3, placeholder: '补充时间段、影响门店或接口路径…' },
              { type: 'submit', label: '生成审批并提交到原站点', action: 'followup:create-ticket', groups: ['new_title'] },
            ],
          },
        ],
      },
    }),
  },
  {
    id: 'quota',
    tabLabel: '配额实时推演',
    prompt: '打开 https://cloud.example.test/clusters/prod-pay/quota，帮我算算如果大促前扩容到 12–20 个节点大概多少钱，满意的话再申请扩容。',
    snapshot: buildPresentationSnapshot({
      id: '00000000-0000-4000-8000-000000000102',
      sessionId: 'preview',
      generation: gen,
      siteName: 'cloud.example.test',
      siteSource: 'session',
      view: 'genui',
      title: 'prod-pay 集群扩容模拟器',
      observation: cloudObs,
      details: cloudObs,
      spec: {
        gap: 14,
        computed: [
          { id: 'compute_cost', expr: 'nodes * 240', format: { style: 'currency', currency: 'CNY', maximumFractionDigits: 0 } },
          { id: 'storage_cost', expr: 'storage * 0.8', format: { style: 'currency', currency: 'CNY', maximumFractionDigits: 0 } },
          { id: 'monthly_total', expr: 'nodes * 240 + storage * 0.8', format: { style: 'currency', currency: 'CNY', maximumFractionDigits: 0 } },
          { id: 'delta_cost', expr: '(nodes - 8) * 240 + (storage - 1000) * 0.8', format: { style: 'currency', currency: 'CNY', maximumFractionDigits: 0 } },
          { id: 'qps_cap', expr: 'nodes * 1850', format: { style: 'decimal', maximumFractionDigits: 0 } },
        ],
        items: [
          {
            type: 'grid',
            cols: 3,
            items: [
              {
                type: 'hero',
                span: 2,
                label: '预计月度总费用',
                value: '{{monthly_total}}',
                title: '较当前基线新增 {{delta_cost}} / 月',
                subtitle: '拖动下方滑块实时推演，零模型往返延迟；确认方案后再向原控制台提交扩容审批。',
                tone: 'accent',
              },
              {
                type: 'card',
                flat: true,
                title: '估算承载能力',
                items: [
                  { type: 'stat', label: '峰值 QPS 上限', value: '{{qps_cap}}' },
                  { type: 'stat', label: '计算 / 存储拆分', value: '{{compute_cost}}', delta: '+ {{storage_cost}}' },
                ],
              },
            ],
          },
          {
            type: 'card',
            flat: true,
            title: '拖拽调节目标规格',
            items: [
              { type: 'slider', id: 'nodes', label: '计算节点数（当前 8 节点）', min: 4, max: 32, step: 2, value: 14 },
              { type: 'slider', id: 'storage', label: '持久化存储 GB（当前 1,000 GB）', min: 500, max: 4000, step: 250, value: 1500 },
              {
                type: 'row',
                wrap: true,
                items: [
                  { type: 'submit', label: '将目标节点数填入控制台（需确认）', action: 'fill:c1', groups: ['nodes'] },
                  { type: 'button', label: '请 Agent 生成大促压测建议', tone: 'ghost', action: 'followup:capacity-plan' },
                ],
              },
            ],
          },
          {
            type: 'accordion',
            items: [{
              title: '查看原控制台当前线上字段（只读绑定）',
              items: [{ $bind: 'doc_fields', index: 0 }],
            }],
          },
        ],
      },
    }),
  },
  {
    id: 'pr',
    tabLabel: 'PR 评审台',
    prompt: '打开 https://git.example.test/org/pay-core/pull/418，帮我看看 CI 和评审卡在哪一步，准备好了再告诉我。',
    snapshot: buildPresentationSnapshot({
      id: '00000000-0000-4000-8000-000000000103',
      sessionId: 'preview',
      generation: gen,
      siteName: 'git.example.test',
      siteSource: 'session',
      view: 'genui',
      title: 'PR #418 · 幂等回调去重与重试退避',
      observation: prObs,
      details: prObs,
      spec: {
        gap: 14,
        items: [
          {
            type: 'steps',
            current: 3,
            steps: [
              { title: '静态检查', desc: '通过' },
              { title: '单元测试', desc: '142 / 142' },
              { title: '安全扫描', desc: '0 高危' },
              { title: '人工评审', desc: '待 1 位 Owner 确认' },
            ],
          },
          {
            type: 'grid',
            cols: 2,
            items: [
              {
                type: 'card',
                flat: true,
                title: '增量覆盖率',
                items: [{ type: 'progress', variant: 'ring', value: 94, valueLabel: '94%', label: '门禁要求 ≥ 85%' }],
              },
              {
                type: 'card',
                flat: true,
                title: '最新审查动态',
                items: [{
                  type: 'timeline',
                  items: [
                    { title: '林晨 推送了 2 个修复提交', desc: '补充并发重复回调的分布式锁单测', time: '14 分钟前' },
                    { title: 'CI 流水线全部通过', desc: '耗时 3m 18s，无新增安全告警', time: '9 分钟前' },
                    { title: '等待支付架构组审批', desc: '涉及 callback-handler.ts 核心路径', time: '当前' },
                  ],
                }],
              },
            ],
          },
          {
            type: 'card',
            flat: true,
            title: '快捷评审动作',
            items: [
              { type: 'textarea', id: 'review_note', label: '补充评审意见（可选）', rows: 2, placeholder: '例如：LGTM，建议合入后观察晚高峰 30 分钟重试曲线。' },
              {
                type: 'row',
                wrap: true,
                items: [
                  { type: 'button', label: '在原网页查看 Diff', tone: 'ghost', action: 'control:p1' },
                  { type: 'submit', label: '填写评审意见（触发审批）', action: 'fill:p3', groups: ['review_note'] },
                  { type: 'button', label: '批准并合并 · 需确认', tone: 'primary', action: 'control:p2' },
                ],
              },
            ],
          },
          { $bind: 'gaps' },
        ],
      },
    }),
  },
  {
    id: 'catalog',
    tabLabel: '服务目录漫游',
    prompt: '打开 https://catalog.example.test/services，把核心支付链路上的服务按卡片展示给我翻翻看。',
    compareObs: catalogObs,
    snapshot: buildPresentationSnapshot({
      id: '00000000-0000-4000-8000-000000000104',
      sessionId: 'preview',
      generation: gen,
      siteName: 'catalog.example.test',
      siteSource: 'session',
      view: 'genui',
      title: '支付链路服务目录',
      observation: catalogObs,
      listing: catalogObs,
      spec: {
        gap: 14,
        items: [
          { $bind: 'page_search', placeholder: '搜索内部服务目录…', submitLabel: '站内搜索' },
          { $bind: 'records_cards', layout: 'carousel' },
          {
            type: 'callout',
            tone: 'info',
            title: '零选择器自动识别',
            content: '未给该站点写任何 CSS 卡片选择器：工作台自动提取了服务卡片、版本与标签，左右滑动浏览，或切到「卡片对比」两两对照。',
          },
        ],
      },
    }),
  },
]

function Preview() {
  const [dark, setDark] = useState(false)
  const [activeId, setActiveId] = useState(scenarios[0]!.id)
  const [compareMode, setCompareMode] = useState(false)
  const [reply, setReply] = useState('')
  const scenario = scenarios.find(s => s.id === activeId) ?? scenarios[0]!

  const { store } = useMemo(() => {
    const obs = scenario.compareObs ?? scenario.snapshot.records.length ? ticketObs : undefined
    const state = AgentState.parse({
      sessionId: 'preview',
      configured: true,
      siteName: scenario.snapshot.siteName,
      siteSource: 'session',
      currentUrl: scenario.snapshot.url,
      phase: 'ready',
      operation: '',
      view: scenario.snapshot.view,
      title: scenario.snapshot.title,
      generation: gen,
      browserReady: true,
      revision: 1,
      ...(scenario.compareObs ? { listing: scenario.compareObs, observation: scenario.compareObs } : {}),
      presentation: scenario.snapshot,
    })
    const unsupported = async () => { throw new Error('offline-preview') }
    const remote: AgentRemote = {
      state: async () => structuredClone(state),
      async call(method, payload) {
        const p = (payload ?? {}) as Record<string, unknown>
        if (method === 'select') {
          const row = scenario.snapshot.records.find(r => r.id === p.recordId)
          state.selected = row
          state.selectedId = row?.id
          setReply(`已选中「${row?.name ?? p.recordId}」→ 正式运行时会在当前会话中只读钻取该条目详情。`)
          state.revision++
          return
        }
        if (method === 'searchSite') {
          setReply(`已触发站内实时检索（关键词：「${String(p.query ?? '')}」）→ 正式运行时会直接驱动原网页搜索框并刷新看板。`)
          state.revision++
          return
        }
        if (method === 'triggerControl') {
          const ctrl = scenario.snapshot.controls.find(c => c.ref === p.ref)
          const isApproval = p.action === 'fill' || p.action === 'select' || !!ctrl?.approval?.length
          setReply(isApproval
            ? `拦截非只读操作「${ctrl?.label ?? p.ref}」${p.text ? `（拟填入：${String(p.text)}）` : ''} → 输入框上方会直接浮出原网页冻结截图与参数 Diff，由你点击确认后单次执行。`
            : `已直接执行安全只读控件「${ctrl?.label ?? p.ref}」→ 正式运行时会立即刷新页面数据。`)
          state.revision++
          return
        }
        if (method === 'followup') {
          const selected = Array.isArray(p.selected) ? p.selected.join('、') : ''
          const fields = p.fields && typeof p.fields === 'object'
            ? Object.entries(p.fields as Record<string, string>).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join('，')
            : ''
          setReply(`已将交互结果回传当前会话（${selected || fields || String(p.label ?? p.action)}）→ Agent 将基于真实网页继续处理，涉及写入仍走会话内逐项确认。`)
          state.revision++
          return
        }
        return unsupported()
      },
      live: unsupported,
      frame: unsupported,
    }
    void obs
    return { store: createWorkspaceStore(remote, state.sessionId) }
  }, [scenario])

  useSyncExternalStore(store.subscribe, store.getSnapshot)

  return <main data-dark={dark}>
    <div className="shell">
      <header className="top">
        <div className="brand">
          <Icon name="globe" size={20} />
          <strong>实时网页 · Live Web</strong>
          <span>Session-Native GenUI</span>
        </div>
        <nav className="scenarios" aria-label="体验场景">
          {scenarios.map(item => <button
            key={item.id}
            type="button"
            aria-pressed={item.id === scenario.id}
            onClick={() => { setActiveId(item.id); setCompareMode(false); setReply('') }}
          >{item.tabLabel}</button>)}
        </nav>
        <button type="button" className="theme-btn" onClick={() => setDark(!dark)}>{dark ? '浅色' : '深色'}</button>
      </header>

      <div className="stream">
        <div className="user-msg">{scenario.prompt}</div>

        <section className="lw-agent lw-chat" data-snapshot="live">
          <header className="lw-topbar">
            <div className="lw-topbar-title">
              <h2>{scenario.snapshot.title}</h2>
              <div className="lw-meta">
                <span className="lw-host-pill"><Icon name="globe" size={12} />{scenario.snapshot.siteName}</span>
                <span className="lw-session-chip">Session 实时接入 · 无 MCP</span>
              </div>
            </div>
            <div className="lw-chat-actions">
              {scenario.compareObs && <div className="lw-view-switch" role="group">
                <button type="button" aria-pressed={!compareMode} onClick={() => setCompareMode(false)}>{t('smartView')}</button>
                <button type="button" aria-pressed={compareMode} onClick={() => setCompareMode(true)}>{t('cardCompareView')}</button>
              </div>}
              <button type="button" className="lw-ghost-btn" onClick={() => setReply('正式运行时，这里会展开 Chromium 原网页实时流（支持人工登录接管）。')}>
                <Icon name="globe" size={14} />原网页
              </button>
            </div>
          </header>

          {compareMode && scenario.compareObs
            ? <QueryResults store={store} observation={scenario.compareObs} t={t} compact />
            : <GenuiPresentation
                snapshot={scenario.snapshot}
                store={store}
                t={t}
                live
                openBrowser={() => setReply('正式运行时，这里会展开 Chromium 原网页实时流供你核对图形或复杂编辑器。')}
              />}
        </section>

        {reply && <div className="reply-bubble" role="status">{reply}</div>}
        <p className="foot-note">实时网页（Live Web）离线体验：无需点名控制台或预配站点，对话中给出任意 HTTPS 网址即可自然渲染开放式数据绑定交互界面。</p>
      </div>
    </div>
  </main>
}

const style = document.createElement('style')
style.textContent = [...importedStyles, agentStyles].join('\n') + `
body{margin:0;font:14px/1.6 system-ui,-apple-system,sans-serif}
main{--accent:#3964fb;--muted:#5a6982;--paper:#f6f8fc;--dsw-alias-bg-base:#f6f8fc;--dsw-alias-bg-layer-1:#ffffff;--dsw-alias-bg-layer-2:#f8fafd;--dsw-alias-bg-layer-3:#eef2f8;--dsw-alias-border-l1:#0f172a12;--dsw-alias-border-l2:#0f172a1c;--dsw-alias-label-primary:#141e33;--dsw-alias-label-secondary:#334155;--dsw-alias-label-tertiary:#64748b;--dsw-alias-label-caption:#64748b;--dsw-static-deepseek-400:#4d6bfe;--dsw-static-deepseek-450:#3b56e5;--dsw-static-deepseek-300:#7c93ff;--dsw-static-blue-450:#2563eb;--dsw-static-green-400:#10b981;--dsw-static-amber-400:#f59e0b;--dsw-static-red-400:#ef4444;--dsw-static-neutral-bluish-400:#64748b;min-height:100vh;color:#141e33;background:radial-gradient(ellipse at 50% -10%,#4d6bfe14,transparent 55%),var(--paper);padding:0 clamp(14px,4vw,40px) 56px;box-sizing:border-box}
main[data-dark=true]{--background:#1c1f28;--foreground:#f3f6fd;--accent:#8daaff;--muted:#9fb0cc;--paper:#12151d;--dsw-alias-link:#88a6ff;--dsw-alias-bg-base:#161922;--dsw-alias-bg-layer-1:#1c1f28;--dsw-alias-bg-layer-2:#232734;--dsw-alias-bg-layer-3:#2c3140;--dsw-alias-border-l1:#ffffff16;--dsw-alias-border-l2:#ffffff24;--dsw-alias-label-primary:#f3f6fd;--dsw-alias-label-secondary:#cbd5e1;--dsw-alias-label-tertiary:#94a3b8;--dsw-alias-label-caption:#94a3b8;color:var(--foreground)}
.shell{max-width:920px;margin:auto}
.top{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap;padding:18px 0;border-bottom:1px solid #8591a429}
.brand{display:flex;align-items:center;gap:8px;color:var(--accent)}
.brand strong{color:inherit;font-size:14.5px;color:var(--foreground,#141e33)}
.brand span{font-size:12px;color:var(--muted);padding:2px 8px;border-radius:99px;background:#4d6bfe14;color:var(--accent);font-weight:550}
.scenarios{display:flex;align-items:center;gap:4px;flex-wrap:wrap;padding:3px;border-radius:11px;background:#8591a416}
.scenarios button{border:0;background:transparent;color:var(--muted);font:inherit;font-size:12.5px;font-weight:540;padding:6px 12px;border-radius:8px;cursor:pointer;transition:all .15s}
.scenarios button[aria-pressed=true]{background:var(--dsw-alias-bg-layer-3,#fff);color:var(--dsw-alias-label-primary,#141e33);box-shadow:0 1px 3px #0f172a18}
main:not([data-dark=true]) .scenarios button[aria-pressed=true]{background:#fff}
.theme-btn{background:transparent;border:1px solid #8591a43f;color:inherit;border-radius:8px;padding:5px 12px;font-size:12.5px;cursor:pointer}
.stream{max-width:820px;margin:28px auto 0;display:grid;gap:16px}
.user-msg{margin-inline-start:auto;max-width:min(640px,92%);background:color-mix(in srgb,var(--accent) 13%,transparent);border-radius:18px 18px 4px 18px;padding:11px 16px;font-size:14px;line-height:1.6}
.reply-bubble{background:color-mix(in srgb,#10b981 12%,transparent);border:1px solid color-mix(in srgb,#10b981 28%,transparent);border-radius:14px;padding:11px 15px;font-size:13px;line-height:1.6}
.foot-note{text-align:center;font-size:12px;color:var(--muted);margin:8px 0 0}
@media(max-width:640px){.top{padding:12px 0}.stream{margin-top:16px}.lw-chat{padding:14px}}
`
document.head.append(style)
createRoot(document.getElementById('root')!).render(<Preview />)
