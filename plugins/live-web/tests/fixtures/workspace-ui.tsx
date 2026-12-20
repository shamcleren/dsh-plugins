import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { apply } from '../../src/client/index.js'
import { AgentPanel, BrowserOverlay } from '../../src/client/AgentPanel.js'
import { ComposerWebTrigger, SessionWebDock } from '../../src/client/SessionDock.js'
import { agentStyles } from '../../src/client/agent-styles.js'
import { importedStyles } from '../../src/client/styles.js'
import { readWorkspaceUpdates } from '../../src/client/workspace-updates.js'
import { readWorkspaceState } from '../../src/client/workspace-store.js'
import { ToolCard } from '../../src/client/ToolCard.js'
import { agentZh, agentEn, type AgentTranslate } from '../../src/agent-locales.js'
import { AgentState, type AgentRemote, type ManagedSiteInfo } from '../../src/agent-contract.js'
import { buildPresentationSnapshot } from '../../src/presentation.js'

// Synthetic UI fixture. No model, account or external website is used here.
let managedSites: ManagedSiteInfo[] = [{
  id: 'portal-main',
  source: 'config',
  site: {
    id: 'portal-main',
    name: '服务市场 · 交互验收',
    url: 'https://portal.example.test/agents',
    allowedOrigins: ['https://portal.example.test'],
    readOnlyLabels: ['Details'],
  },
}]
let defaultSiteId: string | undefined = 'portal-main'
const summaries = () => managedSites.map(entry => ({
  id: entry.id, name: entry.site.name, url: entry.site.url, source: entry.source,
  executionModes: (entry.site.execution ?? []).map(r => r.mode), approvalEnabled: !!(entry.site.approvalPaths?.length),
}))

let value: AgentState = {
  sessionId: 'ui-review', configured: true, siteId: 'portal-main', siteName: '服务市场 · 交互验收', defaultSiteId,
  sites: summaries(), phase: 'ready', agentRunning: false,
  operation: '', view: 'table', title: '查询结果', browserReady: true, revision: 1, generation: '00000000-0000-4000-8000-000000000001',
  executionEnabled: true, executionModes: ['debug', 'use'], executions: [],
  listing: { id: '00000000-0000-4000-8000-000000000002', url: 'https://portal.example.test/agents', title: 'Agents', text: '', controls: [], capturedAt: '2026-11-23T08:00:00Z', truncated: false, recordsState: 'ready', records: [
    { id: 'r0', name: '初始化助手', type: '单智能体', version: 'v1.2', description: '检查项目初始化参数。此列表来自本地合成数据，用于交互验证。', tags: ['运维'], actions: [] },
    { id: 'r1', name: '长名称与复杂输入验证助手', type: '工作流', version: 'v2.0', description: '支持多行任务描述，查询结果在读取配置后仍可切回查看。', tags: ['流程'], actions: [] },
  ] },
}
let offline = false, frameOffline = false
let epoch = 1, width = 1280, height = 900
function jpeg() {
  const canvas = document.createElement('canvas')
  canvas.width = width; canvas.height = height
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#f1f5fb'; ctx.fillRect(0, 0, width, height)
  ctx.fillStyle = '#253e6a'; ctx.font = '24px system-ui'; ctx.fillText('智能体配置 · 原网页演示', 24, 46)
  ctx.fillStyle = '#fff'; ctx.fillRect(24, 76, width - 48, 165)
  ctx.fillStyle = '#26334b'; ctx.font = '16px system-ui'
  ctx.fillText('关联配置', 42, 113); ctx.fillText('知识库（1）  ▾', 42, 153); ctx.fillText('检索数量  5', 42, 194)
  return Uint8Array.from(atob(canvas.toDataURL('image/jpeg').split(',')[1]!), character => character.charCodeAt(0))
}
const calls: { method: string; payload: any }[] = []
const requests = new EventTarget()
const patch = (next: Partial<AgentState>) => { value = { ...value, ...next, revision: value.revision + 1 } }
const remote: AgentRemote = {
  state: async () => { if (offline) throw new Error('offline'); return structuredClone(value) },
  call: async (method, payload) => {
    calls.push({ method, payload }); const input = payload as Record<string, any>
    if (method === 'listSites') return { sites: structuredClone(managedSites), defaultSiteId }
    if (method === 'saveSite') {
      const site = input.site
      const id = site.id || site.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'site-' + (managedSites.length + 1)
      const entry: ManagedSiteInfo = { id, source: 'user', site: { ...site, id } }
      if (input.previousId) {
        const idx = managedSites.findIndex(item => item.id === input.previousId)
        if (idx >= 0) managedSites[idx] = entry
      } else {
        managedSites.push(entry)
      }
      if (input.setDefault) defaultSiteId = id
      patch({ configured: true, defaultSiteId, sites: summaries(), ...(input.activate ? { siteId: id, siteName: entry.site.name } : {}) })
      return { site: entry, sites: structuredClone(managedSites), defaultSiteId }
    }
    if (method === 'deleteSite') {
      managedSites = managedSites.filter(item => item.id !== input.siteId)
      if (defaultSiteId === input.siteId) defaultSiteId = managedSites[0]?.id
      patch({ configured: managedSites.length > 0, defaultSiteId, sites: summaries() })
      return { sites: structuredClone(managedSites), defaultSiteId }
    }
    if (method === 'selectSite') {
      const found = managedSites.find(item => item.id === input.siteId)
      if (!found) throw new Error('unknown-site')
      if (input.setDefault) defaultSiteId = found.id
      if (input.switchSession === false) {
        patch({ defaultSiteId, sites: summaries() })
        return { defaultSiteId, sites: structuredClone(managedSites) }
      }
      patch({ configured: true, siteId: found.id, siteName: found.site.name, defaultSiteId, sites: summaries(), generation: crypto.randomUUID(), listing: undefined, browserReady: false })
      return structuredClone(value)
    }
    if (method === 'approve' || method === 'cancelApproval') patch({ phase: 'ready', review: undefined })
    if (method === 'openUrl') {
      const parsed = new URL(input.url)
      patch({ configured: true, siteId: 'session-live', siteName: parsed.host, siteSource: 'session', currentUrl: parsed.href, approvalEnabled: true, browserReady: true, phase: 'ready' })
      return structuredClone(value)
    }
    if (method === 'triggerControl') {
      patch({ phase: 'ready', operation: input.action ?? 'click' })
      return structuredClone(value)
    }
    if (method === 'searchSite' || method === 'followup') {
      patch({ phase: 'queued' })
      return structuredClone(value)
    }
    if (method === 'view') patch({ view: input.view })
    if (method === 'answer') { patch({ phase: 'queued', question: undefined }); return }
    if (method === 'select') patch({ selected: value.listing!.records.find(row => row.id === input.recordId), selectedId: input.recordId, phase: 'queued' })
    if (method === 'focusBrowser') {
      patch({ phase: 'human', humanReason: 'requested', operation: 'native-browser' })
      return structuredClone(value)
    }
    if (method === 'takeover') patch({ phase: 'human', humanReason: 'requested', view: 'details' })
    if (method === 'resizeBrowser' && (width !== input.width || height !== input.height)) {
      width = input.width; height = input.height; epoch++
    }
    if (method === 'resume') patch({ phase: 'ready', humanReason: undefined })
  },
  live: async (_session, signal, receive) => {
    await new Promise<void>((resolve, reject) => {
      let sent = 0
      const tick = () => {
        if (frameOffline) { clearInterval(timer); reject(new Error('offline')); return }
        if (sent !== epoch) { sent = epoch; receive({ epoch, width, height, jpeg: jpeg() }) }
      }
      const timer = setInterval(tick, 50)
      signal.addEventListener('abort', () => { clearInterval(timer); resolve() }, { once: true })
      tick()
    })
  },
  frame: async (_sessionId, _signal, approvalId) => {
    if (frameOffline) throw new Error('offline')
    const content = approvalId
      ? '<text x="115" y="86" font-size="30">检索数量</text><rect x="116" y="108" width="384" height="72" rx="8" fill="#fff" stroke="#8796ad"/><text x="140" y="154" font-size="30">5</text>'
      : '<text x="60" y="100" font-size="32">Original page · synthetic UI fixture</text>'
    return new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="900"><rect width="1280" height="900" fill="#f3f6fc"/><g fill="#25334b">' + content + '</g></svg>'], { type: 'image/svg+xml' })
  },
}
Object.assign(window, { reviewUI: {
  patch, calls, disconnect: (flag: boolean) => { offline = flag }, disconnectFrame: (flag: boolean) => { frameOffline = flag },
  apply, createElement, createRoot, state: () => structuredClone(value),
} })
const style = document.createElement('style'); style.textContent = [...importedStyles, agentStyles].join('\n'); document.head.append(style)
const query = new URLSearchParams(location.search)
const t: AgentTranslate = key => query.has('en') ? agentEn[key] : agentZh[key]
const props = { sessionId: value.sessionId, remote, t }
const openBrowser = () => requests.dispatchEvent(new CustomEvent('open', { detail: value.sessionId }))
const openPanel = () => { calls.push({ method: 'openPanel', payload: {} }) }
const toolResult = JSON.stringify({ ...value, listing: undefined, observation: value.listing })
const dashboardSnapshot = buildPresentationSnapshot({
  id: '00000000-0000-4000-8000-000000000088',
  sessionId: value.sessionId,
  generation: value.generation,
  siteName: 'issues.example.test',
  siteSource: 'session',
  view: 'dashboard',
  title: '工单看板 · Data-Bound GenUI',
  subtitle: '实时 DOM 数据绑定',
  summary: '共读取 2 条候选记录，含 [恶意链接](https://evil.test) 与 $x^2$ 与 **粗体** 文本测试。',
  observation: {
    ...value.listing!,
    recordSource: 'table',
    columns: ['名称', '类型', '版本'],
    controls: [
      { ref: 'e9', label: '下一页', role: 'link', value: '', canFill: false, canClick: true, sensitive: false, purpose: 'navigation' },
      { ref: 'e10', label: '批量关闭', role: 'button', value: '', canFill: false, canClick: false, sensitive: false, purpose: 'readonly', approval: ['click'] },
    ],
    records: value.listing!.records.map(r => ({
      ...r,
      meta: { 名称: r.name, 类型: r.type, 版本: r.version },
    })),
  },
  listing: value.listing,
})
const detailsSnapshot = buildPresentationSnapshot({
  id: '00000000-0000-4000-8000-000000000089',
  sessionId: value.sessionId,
  generation: value.generation,
  siteName: 'portal.example.test',
  siteSource: 'session',
  view: 'details',
  title: '配置详情快照',
  observation: {
    id: '00000000-0000-4000-8000-000000000090',
    url: 'https://portal.example.test/config',
    title: 'Config',
    text: '',
    controls: [{ ref: 'e20', label: '返回列表', role: 'link', value: '', canFill: false, canClick: true, sensitive: false, purpose: 'navigation' }],
    records: [],
    recordsState: 'unavailable',
    capturedAt: '2026-12-19T08:00:00Z',
    truncated: false,
    document: {
      blocks: [
        { kind: 'fields', title: '基础配置', fields: [
          { label: '模型', kind: 'text', state: 'value', value: 'gpt-safe · $100' },
          { label: '密钥', kind: 'text', state: 'redacted', value: '' },
          { label: '自动重试', kind: 'toggle', state: 'value', value: '', checked: 'on' },
        ] },
        { kind: 'table', title: '节点状态', columns: ['区域', '延迟'], rows: [['ap-east', '42ms'], ['us-west', '128ms']] },
      ],
      gaps: [{ kind: 'graphic', label: '监控折线图' }],
      truncated: false,
    },
  },
})
const openSpecSnapshot = buildPresentationSnapshot({
  id: '00000000-0000-4000-8000-000000000091',
  sessionId: value.sessionId,
  generation: value.generation,
  siteName: 'cloud.example.test',
  siteSource: 'session',
  view: 'genui',
  title: '开放式交互模拟面板',
  observation: {
    ...value.listing!,
    controls: [
      { ref: 'c1', label: '节点数', role: 'input', value: '8', canFill: false, canClick: false, sensitive: false, purpose: 'readonly', approval: ['fill'] },
    ],
  },
  listing: value.listing,
  spec: {
    computed: [{ id: 'cost', expr: 'nodes * 100' }],
    items: [
      { type: 'hero', label: '月度预估', value: '{{cost}} 元', title: '拖拽滑块实时计算' },
      { type: 'slider', id: 'nodes', label: '节点数', min: 2, max: 20, step: 2, value: 6 },
      { type: 'segmented-control', id: 'panel_tab', options: ['决策选择', '卡片漫游'], value: '决策选择' },
      { $bind: 'records_choices', mode: 'single', when: { field: 'panel_tab', op: 'eq', value: '决策选择' } },
      { $bind: 'records_cards', layout: 'carousel', when: { field: 'panel_tab', op: 'eq', value: '卡片漫游' } },
      { type: 'keyvalue', items: [{ label: '配额模式', value: '实时推演' }] },
      { type: 'keyvalue' },
      { type: 'submit', label: '填入控制台（需确认）', action: 'fill:c1', groups: ['nodes'] },
    ],
  },
})
const liveTest = (window as Window & { liveTest?: { result?: string; call: AgentRemote['call'] } }).liveTest
if (liveTest) {
  remote.call = (method, payload) => liveTest.call(method, payload)
  remote.state = readWorkspaceState(remote.call)
  if (query.has('updates')) remote.updates = readWorkspaceUpdates
}
const snapshotToolResult = JSON.stringify({ ...value, presentation: dashboardSnapshot })
const detailsToolResult = JSON.stringify({ ...value, presentation: detailsSnapshot })
const openSpecToolResult = JSON.stringify({ ...value, presentation: openSpecSnapshot })
createRoot(document.getElementById('root')!).render(<>
  {liveTest?.result && <ToolCard {...props} result={liveTest.result} openPanel={openPanel} openBrowser={openBrowser} />}
  {query.has('chat') && <ToolCard {...props} result={toolResult} openPanel={openPanel} openBrowser={openBrowser} />}
  {query.has('snapshot') && <ToolCard {...props} result={snapshotToolResult} openPanel={openPanel} openBrowser={openBrowser} />}
  {query.has('details-snap') && <ToolCard {...props} result={detailsToolResult} openPanel={openPanel} openBrowser={openBrowser} />}
  {query.has('open-spec') && <ToolCard {...props} result={openSpecToolResult} openPanel={openPanel} openBrowser={openBrowser} />}
  {query.has('dock') && <>
    <SessionWebDock {...props} openPanel={openPanel} openBrowser={openBrowser} />
    <ComposerWebTrigger {...props} openPanel={openPanel} />
  </>}
  {!liveTest?.result && !query.has('dock') && <AgentPanel {...props} openBrowser={openBrowser} />}
  <BrowserOverlay {...props} requests={requests} openPanel={openPanel} />
</>)
