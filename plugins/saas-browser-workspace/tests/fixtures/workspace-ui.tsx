import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { apply } from '../../src/client/index.js'
import { AgentPanel, BrowserOverlay } from '../../src/client/AgentPanel.js'
import { agentStyles } from '../../src/client/agent-styles.js'
import { importedStyles } from '../../src/client/styles.js'
import { ToolCard } from '../../src/client/ToolCard.js'
import { agentZh, agentEn, type AgentTranslate } from '../../src/agent-locales.js'
import type { AgentState, AgentRemote, ManagedSiteInfo } from '../../src/agent-contract.js'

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
    if (method === 'view') patch({ view: input.view })
    if (method === 'answer') { patch({ phase: 'queued', question: undefined }); return }
    if (method === 'select') patch({ selected: value.listing!.records.find(row => row.id === input.recordId), selectedId: input.recordId, phase: 'queued' })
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
createRoot(document.getElementById('root')!).render(<>
  {query.has('chat') && <ToolCard {...props} result={toolResult} openPanel={openPanel} />}
  <AgentPanel {...props} openBrowser={openBrowser} />
  <BrowserOverlay {...props} requests={requests} openPanel={openPanel} />
</>)
