import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { apply } from '../src/agent-workspace.ts'
import { AgentBrowser } from '../src/agent-browser.ts'
import { registerRpc } from '../src/web.ts'

let directory, previousDshHome, disposers, tools, listeners, prompt, promptSections, rpcHandler, closeSpy

function makeContext() {
  tools = new Map()
  listeners = new Map()
  disposers = []
  promptSections = []
  prompt = vi.fn(async () => {})
  const service = { sessionState: () => undefined, read: vi.fn(async () => {}), closePage: vi.fn(async () => {}) }
  const ctx = {
    get: () => service,
    on: (event, fn) => { listeners.set(event, fn); return () => listeners.delete(event) },
    agents: { get: () => undefined },
    sessionController: { prompt },
    effect: fn => { disposers.push(fn()) },
    tools: { register: tool => tools.set(tool.name, tool) },
    connection: { admit: () => ({ peer: { principal: { kind: 'owner' } } }) },
    webServer: {
      register: route => {
        if (route.kind === 'prefix' && route.path === '/live-web') rpcHandler = route.handler
        return () => {}
      },
    },
    systemPrompt: { section: sec => promptSections.push(sec) },
  }
  return ctx
}

async function rpc(method, payload = {}) {
  let status = 200
  let body = ''
  const chunks = [Buffer.from(JSON.stringify({ type: 'client-request', rpcId: randomUUID(), method, payload }))]
  const request = {
    method: 'POST',
    url: '/live-web/' + method,
    headers: { 'content-type': 'application/json' },
    once: () => {},
    removeListener: () => {},
    [Symbol.asyncIterator]: async function* () { for (const c of chunks) yield c },
  }
  const response = {
    writeHead(code) { status = code; return this },
    end(data = '') { body += String(data); return this },
  }
  await rpcHandler(request, response)
  expect(status).toBe(200)
  return JSON.parse(body).result
}

const observed = (url = 'https://a.example.test/') => ({
  id: randomUUID(), url, title: 'Portal', text: 'content', controls: [], records: [],
  recordsState: 'unavailable', capturedAt: new Date().toISOString(), truncated: false,
})

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'live-web-lifecycle-'))
  previousDshHome = process.env.DSH_HOME
  process.env.DSH_HOME = join(directory, 'dsh-home')
  closeSpy = vi.spyOn(AgentBrowser.prototype, 'close').mockResolvedValue(undefined)
})

afterEach(async () => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  for (const dispose of (disposers ?? []).reverse()) if (typeof dispose === 'function') await dispose()
  if (previousDshHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousDshHome
  await rm(directory, { recursive: true, force: true })
})

it('reaps idle workspaces after 30 minutes, ignores passive state polling, protects active sessions, and cleans timer on dispose', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-01T00:00:00Z'))
  const ctx = makeContext()
  await apply(ctx, {
    sites: [{ id: 'portal-a', name: 'Portal A', url: 'https://a.example.test/', allowedOrigins: ['https://a.example.test'] }],
  })

  const idleState = (await rpc('state', { sessionId: 'session-idle' })).value
  const activeState = (await rpc('state', { sessionId: 'session-active' })).value
  listeners.get('agent/status')({ agent: { id: 'session-active' }, status: 'running' })

  // Passive state polling at 20 min must NOT extend idle timeout.
  await vi.advanceTimersByTimeAsync(20 * 60_000)
  expect((await rpc('state', { sessionId: 'session-idle' })).value.generation).toBe(idleState.generation)
  expect(closeSpy).not.toHaveBeenCalled()

  // At 30 min, idle workspace is reaped while active running workspace stays alive.
  await vi.advanceTimersByTimeAsync(11 * 60_000)
  expect(closeSpy).toHaveBeenCalledTimes(1)
  expect((await rpc('state', { sessionId: 'session-active' })).value.generation).toBe(activeState.generation)
  // Re-accessing the reaped session allocates a fresh generation.
  expect((await rpc('state', { sessionId: 'session-idle' })).value.generation).not.toBe(idleState.generation)

  // Plugin disposal stops the reaper cleanly and closes remaining workspaces.
  const countBeforeDispose = closeSpy.mock.calls.length
  for (const dispose of disposers.splice(0).reverse()) if (typeof dispose === 'function') await dispose()
  expect(closeSpy.mock.calls.length).toBeGreaterThan(countBeforeDispose)
  const countAfterDispose = closeSpy.mock.calls.length
  await vi.advanceTimersByTimeAsync(60 * 60_000)
  expect(closeSpy.mock.calls.length).toBe(countAfterDispose)
})

it('evicts the oldest idle workspace (LRU) when the 20-session cap is reached instead of rejecting permanently', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-01T00:00:00Z'))
  const ctx = makeContext()
  await apply(ctx, {
    sites: [{ id: 'portal-a', name: 'Portal A', url: 'https://a.example.test/', allowedOrigins: ['https://a.example.test'] }],
  })

  const generations = new Map()
  for (let i = 0; i < 20; i++) {
    vi.setSystemTime(new Date(Date.now() + 1000))
    const res = await rpc('state', { sessionId: 'sess-' + i })
    expect(res.ok).toBe(true)
    generations.set('sess-' + i, res.value.generation)
  }

  // Touch sess-0 with an interactive view change so sess-1 becomes the oldest idle session.
  vi.setSystemTime(new Date(Date.now() + 1000))
  expect((await rpc('view', { sessionId: 'sess-0', view: 'details' })).ok).toBe(true)
  // Mark sess-1 as actively running so eviction must skip it and evict sess-2!
  listeners.get('agent/status')({ agent: { id: 'sess-1' }, status: 'running' })

  vi.setSystemTime(new Date(Date.now() + 1000))
  const extra = await rpc('state', { sessionId: 'sess-20' })
  expect(extra.ok).toBe(true)
  expect(closeSpy).toHaveBeenCalledTimes(1)

  // sess-0 and sess-1 retained their generations; sess-2 was evicted (gets a new generation when queried).
  expect((await rpc('state', { sessionId: 'sess-0' })).value.generation).toBe(generations.get('sess-0'))
  expect((await rpc('state', { sessionId: 'sess-1' })).value.generation).toBe(generations.get('sess-1'))
  expect((await rpc('state', { sessionId: 'sess-2' })).value.generation).not.toBe(generations.get('sess-2'))

  // If ALL 20 sessions are actively running, the 21st returns session-limit.
  const ctxBusy = makeContext()
  await apply(ctxBusy, {
    maxSessions: 2,
    sites: [{ id: 'portal-a', name: 'Portal A', url: 'https://a.example.test/', allowedOrigins: ['https://a.example.test'] }],
  })
  await rpc('state', { sessionId: 'busy-1' })
  await rpc('state', { sessionId: 'busy-2' })
  listeners.get('agent/status')({ agent: { id: 'busy-1' }, status: 'running' })
  listeners.get('agent/status')({ agent: { id: 'busy-2' }, status: 'running' })
  const rejected = await rpc('state', { sessionId: 'busy-3' })
  expect(rejected.ok).toBe(false)
  expect(rejected.error.code).toBe('session-limit')
})

it('supports site CRUD RPCs, active site selection by id/name, and neutral dynamic system prompt with promptHint', async () => {
  const ctx = makeContext()
  const configSiteFile = join(directory, 'config-site.json')
  await writeFile(configSiteFile, JSON.stringify({
    id: 'ops-portal',
    name: 'Ops Portal',
    url: 'https://ops.example.test/',
    allowedOrigins: ['https://ops.example.test'],
    promptHint: 'Always inspect incident severity first.',
  }))
  await apply(ctx, { siteFile: configSiteFile })

  // Check generalized system prompt (neutral, includes site & promptHint, no hardcoded Chinese marketplace terms).
  const initialPrompt = promptSections.at(-1).text()
  expect(initialPrompt).toContain('Live Web')
  expect(initialPrompt).not.toMatch(/\bSaaS\b/i)
  expect(initialPrompt).toContain('Ops Portal')
  expect(initialPrompt).toContain('Always inspect incident severity first.')
  expect(initialPrompt).not.toContain('去使用')
  expect(initialPrompt).not.toContain('智能体')

  // Save a second site via RPC without YAML.
  const saved = await rpc('saveSite', {
    sessionId: 'multi-1',
    site: {
      id: 'billing-console',
      name: 'Billing Console',
      url: 'https://billing.example.test/invoices',
      allowedOrigins: ['https://billing.example.test'],
      readOnlyLabels: ['View Invoice'],
      promptHint: 'Confirm currency before summarizing totals.',
    },
  })
  expect(saved.ok).toBe(true)
  expect(saved.value.sites).toHaveLength(2)

  // System prompt updates dynamically with both sites and natural session activation guidance.
  const section = promptSections.at(-1)
  expect(section.name).toBe('live-web')
  expect(section.order).toBe(3200)
  const updatedPrompt = section.text()
  expect(updatedPrompt).toContain('Billing Console')
  expect(updatedPrompt).toContain('Confirm currency before summarizing totals.')
  expect(updatedPrompt).toContain('optional `site`')
  expect(updatedPrompt).toContain('Activate Live Web naturally')
  expect(updatedPrompt).not.toMatch(/\bSaaS\b/i)

  // Invalid site payload is rejected with invalid-site error code.
  const invalid = await rpc('saveSite', {
    site: { name: 'Bad', url: 'http://insecure.example.test/', allowedOrigins: ['http://insecure.example.test'] },
  })
  expect(invalid.ok).toBe(false)
  expect(invalid.error.code).toBe('invalid-site')

  // Config-sourced site cannot be deleted via RPC.
  const deniedDelete = await rpc('deleteSite', { siteId: 'ops-portal' })
  expect(deniedDelete.ok).toBe(false)
  expect(deniedDelete.error.code).toBe('config-site-readonly')

  // Select Billing Console for session via RPC.
  const switched = await rpc('selectSite', { sessionId: 'multi-1', siteId: 'billing-console' })
  expect(switched.ok).toBe(true)
  expect(switched.value).toMatchObject({ siteId: 'billing-console', siteName: 'Billing Console' })

  // Tool can switch back to Ops Portal by siteName on open.
  const actSpy = vi.spyOn(AgentBrowser.prototype, 'act').mockResolvedValue(observed('https://ops.example.test/'))
  const toolResult = await tools.get('web_browse').execute(
    { action: 'open', site: 'Ops Portal' },
    { agent: { session: { id: 'multi-1' } }, signal: new AbortController().signal, concludeTurn: vi.fn() },
  )
  expect(JSON.parse(toolResult.result)).toMatchObject({ siteId: 'ops-portal', siteName: 'Ops Portal' })
  expect(actSpy).toHaveBeenCalledTimes(1)

  // Delete user site succeeds when idle.
  const deleted = await rpc('deleteSite', { siteId: 'billing-console' })
  expect(deleted.ok).toBe(true)
  expect(deleted.value.sites).toHaveLength(1)
})

it('enforces owner-only authentication on site CRUD RPC HTTP routes', async () => {
  let principalKind = 'guest'
  let rejectStatus = null
  let routeHandler
  const mockCtx = {
    effect: fn => { disposers.push(fn()) },
    connection: {
      admit: () => rejectStatus ? { rejection: rejectStatus } : { peer: { principal: { kind: principalKind } } },
    },
    webServer: {
      register: route => { routeHandler = route.handler; return () => {} },
    },
  }
  const inner = vi.fn(async () => ({ ok: true, value: { sites: [] } }))
  registerRpc(mockCtx, '/live-web', inner)

  async function callHttp(method) {
    let status = 0
    let body = ''
    const payload = Buffer.from(JSON.stringify({ type: 'client-request', rpcId: randomUUID(), method, payload: {} }))
    await routeHandler(
      {
        method: 'POST',
        url: '/live-web/' + method,
        headers: { 'content-type': 'application/json' },
        once: () => {},
        removeListener: () => {},
        [Symbol.asyncIterator]: async function* () { yield payload },
      },
      { writeHead(code) { status = code; return this }, end(data = '') { body += String(data); return this } },
    )
    return { status, body }
  }

  for (const method of ['listSites', 'saveSite', 'deleteSite', 'selectSite']) {
    rejectStatus = 401
    expect((await callHttp(method)).status).toBe(401)
    rejectStatus = null
    principalKind = 'guest'
    expect((await callHttp(method)).status).toBe(403)
    principalKind = 'owner'
    const ok = await callHttp(method)
    expect(ok.status).toBe(200)
    expect(JSON.parse(ok.body).result.ok).toBe(true)
  }
  expect(inner).toHaveBeenCalledTimes(4)
})
