import { randomUUID } from 'node:crypto'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { apply } from '../src/agent-workspace.ts'
import { AgentBrowser } from '../src/agent-browser.ts'
import { Question } from '../src/agent-contract.ts'

const transport = vi.hoisted(() => ({ handler: undefined }))
vi.mock('../src/web.ts', () => ({ registerRpc: (_ctx, _channel, handler) => { transport.handler = handler } }))
let directory, tools, listeners, disposers, prompt, ctx, signal, previousDshHome
const sessionId = 'review-fixture'
const exec = () => ({ agent: { session: { id: sessionId } }, signal, concludeTurn: vi.fn() })
const call = (method, payload = {}) => transport.handler(method, { sessionId, ...payload }, signal)
const state = async () => structuredClone((await call('state')).value)
const ask = (name = 'message') => tools.get('web_ask').execute({ title: 'Input', fields: [{ name, label: name }] }, exec())
const idle = () => listeners.get('agent/status')({ agent: { id: sessionId }, status: 'idle' })
const observed = (records = [], text = '') => ({ id: randomUUID(), url: 'https://portal.example.test/agents', title: 'Fixture', text, controls: [], records, recordsState: records.length ? 'ready' : 'unavailable', capturedAt: new Date().toISOString(), truncated: false })
const row = (name, id = 'r0') => ({ name, id, version: '1', type: 'chat', description: '', tags: [], actions: [] })
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b }); return { promise, resolve, reject } }
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'live-web-state-')); tools = new Map(); listeners = new Map(); disposers = []; prompt = vi.fn(async () => {}); signal = new AbortController().signal
  previousDshHome = process.env.DSH_HOME; process.env.DSH_HOME = join(directory, 'dsh-home')
  const service = { sessionState: () => undefined }
  ctx = { get: () => service, on: (event, fn) => listeners.set(event, fn), agents: { get: () => undefined }, sessionController: { prompt }, effect: fn => disposers.push(fn()), tools: { register: tool => tools.set(tool.name, tool) }, webServer: { register: () => () => {} }, systemPrompt: { section: () => {} } }
  const siteFile = join(directory, 'site.json')
  await writeFile(siteFile, JSON.stringify({ name: 'Fixture', url: 'https://portal.example.test/agents', allowedOrigins: ['https://portal.example.test'], emptyText: 'Empty', selectors: Object.fromEntries(['search', 'results', 'card', 'name', 'type', 'version', 'tags', 'description'].map(key => [key, '.' + key])) }))
  await apply(ctx, { siteFile })
})
afterEach(async () => { vi.restoreAllMocks(); for (const dispose of disposers.reverse()) if (typeof dispose === 'function') await dispose(); if (previousDshHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = previousDshHome; await rm(directory, { recursive: true, force: true }) })

it('allows only one simultaneous form submission and releases queued state when a prose-only turn ends', async () => {
  await ask(); const question = (await state()).question
  const gate = deferred(); prompt.mockReturnValue(gate.promise)
  const first = call('answer', { questionId: question.id, answers: { message: 'hello' } })
  const duplicate = call('answer', { questionId: question.id, answers: { message: 'hello' } })
  const deliveries = prompt.mock.calls.length
  gate.resolve(); const replies = await Promise.all([first, duplicate])
  expect(deliveries).toBe(1); expect(replies[0].ok).toBe(true); expect(replies[1].ok).toBe(false)
  expect((await state()).phase).toBe('queued')
  idle(); expect((await state()).phase).toBe('ready')
  expect((await state()).question).toBeUndefined()
})

it('preserves a form when delivery fails and does not clear a new form created during delivery', async () => {
  await ask(); const question = (await state()).question
  prompt.mockRejectedValueOnce(new Error('queue-unavailable'))
  expect((await call('answer', { questionId: question.id, answers: { message: 'hello' } })).ok).toBe(false)
  expect((await state())).toMatchObject({ phase: 'awaiting_input', question })
  prompt.mockImplementationOnce(async () => { await ask('next_message') })
  expect((await call('answer', { questionId: question.id, answers: { message: 'hello' } })).ok).toBe(true)
  expect((await state()).question.fields[0].name).toBe('next_message')
  idle(); expect((await state()).phase).toBe('awaiting_input')
  const requestIds = prompt.mock.calls.map(([request]) => request.requestId)
  expect(requestIds[0]).toBe(requestIds[1])
})

it('returns to the pending form after human takeover without enqueuing a duplicate task', async () => {
  vi.spyOn(AgentBrowser.prototype, 'ready', 'get').mockReturnValue(true)
  vi.spyOn(AgentBrowser.prototype, 'login', 'get').mockReturnValue(false)
  await ask(); const question = (await state()).question
  expect((await call('takeover')).ok).toBe(true)
  const human = await state(); expect(human.phase).toBe('human')
  expect((await call('resume', { revision: human.revision })).ok).toBe(true)
  expect(await state()).toMatchObject({ phase: 'awaiting_input', question })
  expect(prompt).not.toHaveBeenCalled()
})

it.each([
  [undefined, '请只读查看原列表第 2 条记录 "Alpha $&" 的详情。'],
  ['en', 'Inspect item 2 from the original list, "Alpha $&", in read-only mode.'],
])('keeps the original position and a quoted title in the read-only request (%s)', async (locale, expected) => {
  const listing = observed([row('Alpha $&'), { ...row('Alpha $&', 'r1'), description: 'untrusted website text' }])
  vi.spyOn(AgentBrowser.prototype, 'act').mockResolvedValueOnce(listing)
  await tools.get('web_browse').execute({ action: 'observe' }, exec())
  const selection = { observationId: listing.id, recordId: 'r1' }
  expect((await call('select', { ...selection, locale: 'invalid' })).ok).toBe(false)
  expect((await call('select', { ...selection, locale })).ok).toBe(true)
  expect(prompt).toHaveBeenCalledTimes(1)
  expect(prompt.mock.calls[0][0].content).toEqual([{ type: 'text', text: expected }])
  expect((await state()).selectedId).toBe('r1')
})

it('retains list and details across navigation and does not select a different row with a reused id', async () => {
  const listing = observed([row('First')]), detail = observed([], 'Configuration of First'), other = observed([row('Second')])
  const browser = vi.spyOn(AgentBrowser.prototype, 'act').mockResolvedValueOnce(listing).mockResolvedValueOnce(detail).mockResolvedValueOnce(other)
  await tools.get('web_browse').execute({ action: 'observe' }, exec())
  expect((await call('select', { observationId: listing.id, recordId: 'r0' })).ok).toBe(true)
  await tools.get('web_browse').execute({ action: 'observe' }, exec())
  await tools.get('web_present').execute({ view: 'details' }, exec())
  expect(await state()).toMatchObject({ listing, details: detail, selected: row('First') })
  expect((await call('view', { view: 'table' })).ok).toBe(true)
  expect((await call('view', { view: 'details' })).ok).toBe(true)
  await tools.get('web_browse').execute({ action: 'observe' }, exec())
  expect((await state()).selectedId).toBeUndefined()
  expect((await state()).selected.name).toBe('First')
  expect(browser).toHaveBeenCalledTimes(3)
})

it('does not allow selecting while the agent is still planning between browser actions', async () => {
  const listing = observed([row('First')]); vi.spyOn(AgentBrowser.prototype, 'act').mockResolvedValue(listing)
  await tools.get('web_browse').execute({ action: 'observe' }, exec())
  listeners.get('agent/status')({ agent: { id: sessionId }, status: 'running' })
  expect((await call('select', { observationId: listing.id, recordId: 'r0' })).ok).toBe(false)
  expect(prompt).not.toHaveBeenCalled()
  idle(); expect((await call('select', { observationId: listing.id, recordId: 'r0' })).ok).toBe(true)
})

it('provides a usable unconfigured state and rejects duplicate form field names', async () => {
  await apply(ctx, {})
  expect(await state()).toMatchObject({ configured: false, phase: 'ready', executions: [] })
  expect(Question.safeParse({ id: randomUUID(), title: 'Form', fields: [{ name: 'same', label: 'One' }, { name: 'same', label: 'Two' }] }).success).toBe(false)
})

it('retires an old form when the user continues through the native conversation', async () => {
  await ask(); expect((await state()).question).toBeDefined()
  vi.spyOn(AgentBrowser.prototype, 'act').mockResolvedValue(observed([row('First')]))
  await tools.get('web_browse').execute({ action: 'observe' }, exec())
  expect(await state()).toMatchObject({ phase: 'ready' })
  expect((await state()).question).toBeUndefined()
})

it('reports model authentication errors without dropping results or misreporting idle as success', async () => {
  const listing = observed([row('First')]); vi.spyOn(AgentBrowser.prototype, 'act').mockResolvedValue(listing)
  await tools.get('web_browse').execute({ action: 'observe' }, exec())
  listeners.get('session/event')({ id: sessionId }, { type: 'turn/end', data: { reason: { kind: 'error', error: { code: 'AUTH', message: 'sensitive-provider-error' } } } })
  idle()
  const current = await state()
  expect(current).toMatchObject({ phase: 'failed', error: 'model-auth-required', listing })
  expect(JSON.stringify(current)).not.toContain('sensitive-provider-error')
  listeners.get('agent/status')({ agent: { id: sessionId }, status: 'running' })
  expect(await state()).toMatchObject({ phase: 'queued', agentRunning: true })
  expect((await state()).error).toBeUndefined()
})

it('finds a model failure that finished before the workbench was opened', async () => {
  ctx.agents.get = () => ({ status: 'idle', session: { seq: 4, snapshotEvents: () => [{ type: 'turn/end', data: { reason: { kind: 'error', error: { code: 'AUTH', message: 'expired' } } } }] } })
  expect(await state()).toMatchObject({ phase: 'failed', error: 'model-auth-required' })
})

it.each([{ kind: 'error', error: { code: 'UNKNOWN', message: 'private' } }, { kind: 'aborted', reason: { kind: 'legacy' } }, { kind: 'blocked' }, { kind: 'max-tokens' }])('surfaces a stopped turn without discarding a pending form: $kind', async reason => {
  await ask(); const question = (await state()).question
  listeners.get('session/event')({ id: sessionId }, { type: 'turn/end', data: { reason } })
  expect(await state()).toMatchObject({ phase: 'awaiting_input', question, error: reason.kind === 'error' ? 'agent-turn-failed' : 'agent-turn-interrupted' })
})

it('ends the current turn, accepts only the matching approval and resumes after one dispatch', async () => {
  const id = randomUUID()
  const pending = { id, action: 'click', label: '保存' }
  let review
  vi.spyOn(AgentBrowser.prototype, 'act').mockImplementation(async function () {
    Object.defineProperty(this.approvals, 'review', { get: () => review })
    review = pending
    return observed()
  })
  const apply = vi.spyOn(AgentBrowser.prototype, 'approve').mockImplementation(async () => {
    review = undefined
    return observed([], 'Configuration')
  })
  const execContext = exec()
  const output = await tools.get('web_browse').execute({ action: 'observe' }, execContext)
  expect(JSON.parse(output.result)).toMatchObject({ phase: 'awaiting_approval', review: { id } })
  expect(execContext.concludeTurn).toHaveBeenCalledOnce()
  expect((await call('takeover')).ok).toBe(false)
  expect((await call('approve', { approvalId: randomUUID() })).ok).toBe(false)
  const decisions = await Promise.all([call('approve', { approvalId: id }), call('approve', { approvalId: id })])
  expect(decisions.filter(result => result.ok)).toHaveLength(1)
  expect(apply).toHaveBeenCalledOnce()
  expect(prompt).toHaveBeenCalledOnce()
  expect(await state()).toMatchObject({ phase: 'queued', operation: 'approval-dispatched', view: 'details' })
})

it('opens any arbitrary HTTPS website at session scope without pre-configured sites or MCP and returns Data-Bound GenUI snapshots', async () => {
  await apply(ctx, {})
  const obs = {
    ...observed([row('Alpha', 'r0'), { ...row('Beta', 'r1'), type: 'workflow' }]),
    url: 'https://any-web.example.test/issues?state=open',
    title: 'Any Web Issues',
    recordSource: 'table',
    columns: ['Name', 'Type'],
    controls: [
      { ref: 'e1', label: 'Next', role: 'link', value: '', canFill: false, canClick: true, sensitive: false, purpose: 'navigation' },
      { ref: 'e2', label: 'Create', role: 'button', value: '', canFill: false, canClick: false, sensitive: false, purpose: 'readonly', approval: ['click'] },
    ],
  }
  const actSpy = vi.spyOn(AgentBrowser.prototype, 'act').mockResolvedValueOnce(obs)
  await tools.get('web_browse').execute({ action: 'open', url: 'https://any-web.example.test/issues?state=open' }, exec())
  expect(actSpy).toHaveBeenCalledTimes(1)
  expect(await state()).toMatchObject({
    configured: true,
    siteSource: 'session',
    siteName: 'any-web.example.test',
    approvalEnabled: true,
  })

  const presented = await tools.get('web_present').execute({
    view: 'dashboard',
    title: 'Issues Dashboard',
    blueprint: {
      summary: 'Two captured issues',
      sections: [
        { kind: 'stats', items: [{ label: 'Total', bind: { kind: 'records_count' } }] },
        { kind: 'actions', refs: ['e1', 'e2', 'not-real'] },
      ],
    },
  }, exec())
  const parsed = JSON.parse(presented.result)
  expect(parsed.presentation).toMatchObject({
    view: 'dashboard',
    title: 'Issues Dashboard',
    siteSource: 'session',
    observationId: obs.id,
  })
  expect(parsed.presentation.blueprint.sections[1].refs).toEqual(['e1', 'e2'])

  // openUrl RPC opens any site directly and auto-synthesizes a Data-Bound GenUI snapshot.
  const nextObs = { ...observed([row('Gamma', 'r0')]), url: 'https://second.example.test/board', title: 'Second Board' }
  vi.spyOn(AgentBrowser.prototype, 'act').mockResolvedValueOnce(nextObs)
  const opened = await call('openUrl', { url: 'https://second.example.test/board' })
  expect(opened.ok).toBe(true)
  expect(opened.value).toMatchObject({
    siteSource: 'session',
    siteName: 'second.example.test',
    presentation: { observationId: nextObs.id, title: 'Second Board' },
  })
})

it('preserves strict registered site rules for registered origins and validates triggerControl refs', async () => {
  const obs = {
    ...observed([row('First', 'r0')]),
    controls: [{ ref: 'e1', label: 'Details', role: 'button', value: '', canFill: false, canClick: true, sensitive: false, purpose: 'navigation' }],
  }
  const nextObs = observed([], 'Details page')
  vi.spyOn(AgentBrowser.prototype, 'resolve').mockImplementation((obsId, ref) => {
    if (obsId !== obs.id || ref !== 'e1') throw new Error('stale-observation')
    return { ref: 'e1', selector: 'button', label: 'Details', role: 'button', value: '', canFill: false, canClick: true, sensitive: false, purpose: 'navigation' }
  })
  vi.spyOn(AgentBrowser.prototype, 'act').mockResolvedValueOnce(obs).mockResolvedValueOnce(nextObs)
  await tools.get('web_browse').execute({ action: 'observe' }, exec())
  expect((await call('triggerControl', { observationId: randomUUID(), ref: 'e1', action: 'click' })).ok).toBe(false)
  const triggered = await call('triggerControl', { observationId: obs.id, ref: 'e1', action: 'click' })
  expect(triggered.ok).toBe(true)
  expect(triggered.value.presentation).toMatchObject({ observationId: nextObs.id })

  // Opening a disallowed path on an explicitly registered origin keeps the registered site (does not downgrade to session mode).
  await tools.get('web_browse').execute({ action: 'open', url: 'https://portal.example.test/not-allowed-path' }, exec())
  expect(await state()).toMatchObject({ siteSource: 'config' })
})

it('supports open GenUI spec in web_present, live searchSite RPC, and structured followup actions', async () => {
  const obs = {
    ...observed([row('Alpha', 'r0'), { ...row('Beta', 'r1'), type: 'workflow' }]),
    controls: [
      { ref: 's1', label: 'Search', role: 'searchbox', value: '', canFill: true, canClick: false, sensitive: false, purpose: 'search' },
    ],
  }
  const searchedObs = observed([row('Alpha', 'r0')], 'Filtered results')
  vi.spyOn(AgentBrowser.prototype, 'resolve').mockImplementation((obsId, ref) => {
    if (obsId !== obs.id || ref !== 's1') throw new Error('stale-observation')
    return { ref: 's1', selector: 'input', label: 'Search', role: 'searchbox', value: '', canFill: true, canClick: false, sensitive: false, purpose: 'search' }
  })
  vi.spyOn(AgentBrowser.prototype, 'act')
    .mockResolvedValueOnce(obs)
    .mockResolvedValueOnce({ ...obs, id: randomUUID() })
    .mockResolvedValueOnce(searchedObs)

  await tools.get('web_browse').execute({ action: 'observe' }, exec())
  const presented = await tools.get('web_present').execute({
    title: 'Open Cockpit',
    spec: {
      computed: [{ id: 'est', expr: 'n * 10' }],
      items: [
        { type: 'slider', id: 'n', min: 1, max: 10, value: 5 },
        { $bind: 'records_choices', mode: 'multi' },
        { type: 'button', label: 'Apply', action: 'followup:apply-plan' },
      ],
    },
  }, exec())
  const parsed = JSON.parse(presented.result)
  expect(parsed.presentation.view).toBe('genui')
  expect(parsed.presentation.spec.computed).toEqual([{ id: 'est', expr: 'n * 10' }])

  // Multi-select followup via choices queues clean read-only comparison prompt.
  const multi = await call('followup', { observationId: obs.id, action: 'select-records', selected: ['Alpha', 'Beta'], locale: 'zh' })
  expect(multi.ok).toBe(true)
  expect(prompt.mock.calls.at(-1)[0].content[0].text).toContain('1. "Alpha"')
  expect(prompt.mock.calls.at(-1)[0].content[0].text).toContain('2. "Beta"')
  idle()

  // Structured followup action with form fields queues bounded continuation prompt.
  const follow = await call('followup', { observationId: obs.id, action: 'followup:apply-plan', label: '扩容方案', fields: { nodes: '14' }, locale: 'zh' })
  expect(follow.ok).toBe(true)
  expect(prompt.mock.calls.at(-1)[0].content[0].text).toContain('nodes: 14')
  idle()

  // Live searchSite fills search control + presses Enter + updates presentation.
  const searched = await call('searchSite', { observationId: obs.id, ref: 's1', query: 'Alpha' })
  expect(searched.ok).toBe(true)
  expect(searched.value.presentation.observationId).toBe(searchedObs.id)
})

it('provides natural session tool presentations and activates without SaaS gatekeeping', () => {
  const browseTool = tools.get('web_browse')
  const presentTool = tools.get('web_present')
  const askTool = tools.get('web_ask')
  expect(browseTool.presentCall({ action: 'open', url: 'https://github.com/org/repo/issues' })).toEqual({
    card: 'generic',
    title: 'Open github.com/org/repo/issues',
    kind: 'fetch',
  })
  expect(presentTool.presentCall({ title: '工单看板' })).toEqual({
    card: 'generic',
    title: 'Render live view · 工单看板',
    kind: 'other',
  })
  expect(askTool.presentCall({ title: '补充检索范围', fields: [{ name: 'query', label: '关键词' }] })).toEqual({
    card: 'generic',
    title: 'Ask parameters · 补充检索范围',
    kind: 'other',
  })
})
