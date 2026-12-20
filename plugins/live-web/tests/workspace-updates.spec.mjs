import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import { AgentState } from '../src/agent-contract.ts'
import { BrowserStream } from '../src/browser-stream.ts'
import { WorkspaceFeed } from '../src/workspace-feed.ts'
import { decodeUpdate, encodeUpdate, UPDATES_TYPE } from '../src/workspace-protocol.ts'
import { readWorkspaceUpdates } from '../src/client/workspace-updates.ts'
import { createWorkspaceStore } from '../src/client/workspace-store.ts'

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })
const state = () => AgentState.parse({
  sessionId: 'owner', generation: randomUUID(), revision: 1, phase: 'ready', browserReady: true,
  siteName: 'Local', operation: 'open', view: 'table', title: 'Inbox', configured: true, executionEnabled: false,
  presentation: {
    id: randomUUID(), sessionId: 'owner', siteName: 'Local', title: 'Inbox', pageTitle: 'Inbox',
    view: 'table', url: 'https://example.test/', capturedAt: new Date().toISOString(),
    records: Array.from({ length: 50 }, (_, i) => ({ id: 'r' + i, name: '工单' + i, tags: [], type: '', version: '', actions: [], description: '待处理' })),
  },
})
const change = before => {
  const next = structuredClone(before)
  next.revision++
  next.presentation.records[23].description = '已解决'
  return next
}
const viewer = () => Object.assign(new EventEmitter(), {
  writeHead: vi.fn().mockReturnThis(), flushHeaders() {}, writableNeedDrain: false, end: vi.fn(),
  write: vi.fn(), messages() { return this.write.mock.calls.flatMap(([data]) => data.trim() ? [JSON.parse(data)] : []) },
})

it('patches only changed fields, replaces changed shapes and rejects wrong bases, paths and invalid states', () => {
  const base = state(), next = change(base)
  const patch = JSON.parse(encodeUpdate(base, next))
  expect(patch.changes).toHaveLength(2)
  expect(JSON.stringify(patch).length).toBeLessThan(JSON.stringify(next).length / 10)
  expect(decodeUpdate(base, patch)).toEqual(next)
  expect(base.presentation.records[23].description).toBe('待处理')
  expect(() => decodeUpdate(next, patch)).toThrow('stale-update')
  expect(() => decodeUpdate(base, { ...patch, generation: randomUUID() })).toThrow('stale-update')
  for (const path of [['__proto__', 'x'], ['presentation','records','length'], ['missing'], ['phase']]) {
    expect(() => decodeUpdate(base, { ...patch, changes: [[['revision'], 2], [path, 1]] })).toThrow()
  }
  const status = { ...base, revision: 2, agentRunning: true }
  expect(decodeUpdate(base, JSON.parse(encodeUpdate(base, status))).presentation).toBe(base.presentation)
  next.phase = 'working'
  const working = JSON.parse(encodeUpdate(base, next))
  expect(working.changes).toBeDefined()
  expect(decodeUpdate(base, working)).toEqual(next)
  next.phase = 'ready'
  next.presentation.records.splice(0, 1)
  expect(decodeUpdate(base, JSON.parse(encodeUpdate(base, next)))).toEqual(next)
  next.phase = 'human'
  expect(JSON.parse(encodeUpdate(base, next)).state).toEqual(next)
  expect(() => decodeUpdate(base, { state: { ...next, sessionId: 'another' } })).toThrow('stale-update')
})

it('coalesces bursts, preserves a change during an active read, resyncs slow viewers and stops when detached', async () => {
  vi.useFakeTimers()
  const current = state(), first = viewer(), slow = viewer(), gate = Promise.withResolvers()
  const refresh = vi.fn().mockReturnValueOnce(gate.promise).mockResolvedValue()
  const feed = new WorkspaceFeed(current, refresh)
  feed.connect(first, 1); feed.connect(slow, 1)
  for (let i = 0; i < 100; i++) feed.invalidate()
  await vi.advanceTimersByTimeAsync(30)
  expect(refresh).toHaveBeenCalledOnce()
  feed.invalidate()
  await vi.advanceTimersByTimeAsync(60)
  expect(refresh).toHaveBeenCalledOnce()
  gate.resolve()
  await vi.advanceTimersByTimeAsync(40)
  expect(refresh).toHaveBeenCalledTimes(2)
  slow.writableNeedDrain = true
  Object.assign(current, change(current)); feed.publish()
  current.revision++; feed.publish()
  expect(first.messages().map(m => m.base)).toEqual([1, 2])
  expect(slow.messages()).toHaveLength(0)
  slow.writableNeedDrain = false; slow.emit('drain')
  expect(slow.messages()[0].state).toEqual(current)
  first.emit('close'); slow.emit('close')
  feed.invalidate()
  expect(vi.getTimerCount()).toBe(0)
  feed.connect(first, 1)
  feed.close()
  expect(first.end).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})

it('reads split UTF-8 updates and detects a missed revision', async () => {
  const base = state(), next = change(base)
  const line = encodeUpdate(base, next)
  const bytes = new TextEncoder().encode('\n' + line + '\n' + line + '\n')
  const split = bytes.indexOf(0xe5) + 1
  const body = new ReadableStream({ start(c) { c.enqueue(bytes.slice(0, split)); c.enqueue(bytes.slice(split)); c.close() } })
  vi.stubGlobal('fetch', async () => new Response(body, { headers: { 'content-type': UPDATES_TYPE } }))
  const receive = vi.fn()
  await expect(readWorkspaceUpdates(base, new AbortController().signal, receive)).rejects.toThrow('stale-update')
  expect(receive).toHaveBeenCalledOnce()
  expect(receive).toHaveBeenCalledWith(next)
})

it('shares a visible stream, merges action results without polling and falls back on disconnect', async () => {
  vi.useFakeTimers()
  const base = state(), next = change(base), gate = Promise.withResolvers()
  const remote = { state: vi.fn().mockResolvedValueOnce(base).mockResolvedValue(next),
    updates: vi.fn(() => gate.promise), call: vi.fn().mockResolvedValue(next) }
  const store = createWorkspaceStore(remote, 'owner')
  const stop = store.subscribe(() => {}), stopOther = store.subscribe(() => {})
  await vi.advanceTimersByTimeAsync(1600)
  expect(remote.updates).toHaveBeenCalledOnce()
  await store.perform('refreshPresentation', {})
  const [, signal, receive] = remote.updates.mock.calls[0]
  receive(base)
  expect(store.getSnapshot().state.revision).toBe(2)
  expect(remote.state).toHaveBeenCalledOnce()
  gate.reject(new Error('disconnected'))
  await vi.advanceTimersByTimeAsync(751)
  expect(remote.state).toHaveBeenCalledTimes(3)
  expect(remote.state.mock.calls[1][2]).toBeUndefined()
  stop(); expect(signal.aborted).toBe(false)
  stopOther(); expect(signal.aborted).toBe(true)
  receive({ ...next, revision: 3 })
  expect(store.getSnapshot().state.revision).toBe(2)
})

it('disconnects hidden tabs and reconciles once on return, ignoring the retired generation', async () => {
  vi.useFakeTimers()
  const document = Object.assign(new EventTarget(), { hidden: true })
  vi.stubGlobal('document', document)
  const old = state(), current = state()
  const remote = { state: vi.fn().mockResolvedValueOnce(old).mockResolvedValue(current),
    updates: vi.fn((_, signal) => new Promise(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))) }
  const store = createWorkspaceStore(remote, 'owner')
  const stop = store.subscribe(() => {})
  const hide = async hidden => {
    document.hidden = hidden
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(5000)
  }
  expect(remote.state).not.toHaveBeenCalled()
  await hide(false)
  const [, signal, late] = remote.updates.mock.calls[0]
  await hide(true)
  expect(signal.aborted).toBe(true)
  expect(remote.state).toHaveBeenCalledOnce()
  await hide(false)
  expect(remote.state).toHaveBeenCalledTimes(2)
  expect(remote.updates).toHaveBeenCalledTimes(2)
  late(change(old))
  expect(store.getSnapshot().state.generation).toBe(current.generation)
  stop()
  expect(remote.updates.mock.calls[1][1].aborted).toBe(true)
  await hide(false)
  expect(remote.state).toHaveBeenCalledTimes(2)
})

it('fits the initial Chrome compositor before casting and rejects frames with window insets', async () => {
  vi.useFakeTimers()
  const stream = new BrowserStream()
  const cdp = Object.assign(new EventEmitter(), {
    send: vi.fn(async method => method === 'Browser.getWindowForTarget' ? { windowId: 9 } : {}),
  })
  const client = viewer()
  const frames = () => client.write.mock.calls.map(([b]) => b.subarray(16).toString()).filter(Boolean)
  stream.setPage({ viewportSize: () => ({ width: 1280, height: 900 }) }, cdp)
  stream.connect(client)
  await vi.advanceTimersByTimeAsync(1)
  expect(cdp.send.mock.calls.map(([method]) => method)).toEqual(['Browser.getWindowForTarget', 'Browser.setContentsSize', 'Page.startScreencast'])
  expect(cdp.send).toHaveBeenCalledWith('Browser.setContentsSize', { windowId: 9, width: 1280, height: 900 })
  const push = height => cdp.emit('Page.screencastFrame', {
    sessionId: 1, metadata: { deviceWidth: 1280, deviceHeight: height }, data: Buffer.from(String(height)).toString('base64'),
  })
  push(813)
  await vi.advanceTimersByTimeAsync(60)
  expect(frames()).toEqual([])
  push(900)
  await vi.advanceTimersByTimeAsync(60)
  expect(frames()).toEqual(['900'])
  client.emit('close')
  await stream.close()
  expect(vi.getTimerCount()).toBe(0)
})
