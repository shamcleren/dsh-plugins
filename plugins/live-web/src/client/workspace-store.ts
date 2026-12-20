import { AgentState, latestAgentState, type AgentRemote } from '../agent-contract.js'

export function readWorkspaceState(call: AgentRemote['call']): AgentRemote['state'] {
  return async (sessionId, signal, previous) => {
    const value = await call('state', {
      sessionId, watch: !document.hidden,
      ...(previous?.generation ? { generation: previous.generation, revision: previous.revision } : {}),
    }, signal)
    return value === null && previous ? previous : AgentState.parse(value)
  }
}

export interface RecordFilters { query: string; type: string; tags: string[]; compare: string[] }
export interface WorkspaceSnapshot {
  state?: AgentState | undefined
  connection: 'connecting' | 'connected' | 'disconnected'
  filters?: RecordFilters
  busy?: boolean
  pendingLoginRef?: string | undefined
}

export function workspaceStatus({ state, connection, pendingLoginRef }: WorkspaceSnapshot) {
  if (connection === 'disconnected') return 'offline'
  if (!state) return 'loading'
  if (state.phase === 'human' && pendingLoginRef) return 'signingIn'
  if (state.phase === 'human' && state.operation === 'native-browser') return 'inBrowser'
  if (state.phase === 'working' && state.operation === 'login-action') return 'signingIn'
  if (state.phase === 'ready' && state.agentRunning) return 'thinking'
  return state.phase
}

export function currentListing(state?: AgentState) {
  return state?.listing ?? (state?.observation?.recordsState !== 'unavailable' ? state?.observation : undefined)
}
/** One request chain per remote/session, shared by the panel and the browser overlay. */
export function createWorkspaceStore(remote: AgentRemote, sessionId: string, interval = 750) {
  let snapshot: WorkspaceSnapshot = { connection: 'connecting' }
  const listeners = new Set<() => void>()
  let active: AbortController | undefined, timer: ReturnType<typeof setTimeout> | undefined
  function publish(next: WorkspaceSnapshot) {
    snapshot = next; listeners.forEach(listener => listener())
  }
  let nextStream = 0
  const hidden = () => typeof document !== 'undefined' && document.hidden
  function accept(next: AgentState) {
    const state = latestAgentState(snapshot.state, next)
    if (state !== snapshot.state || snapshot.connection !== 'connected') {
      const update = { ...snapshot, state, connection: 'connected' as const }
      const previous = snapshot.state
      const before = currentListing(previous), after = currentListing(state)
      if (state.generation !== previous?.generation || state.siteId !== previous?.siteId) delete update.filters
      else if (after?.id !== before?.id && update.filters) {
        if (!after || !before || !state.presentation || state.presentation.id !== previous?.presentation?.id ||
            after.id !== state.presentation.observationId || before.id !== previous.presentation.observationId) {
          delete update.filters
        } else {
          const compare = update.filters.compare.filter(id => {
            const old = before.records.find(row => row.id === id)
            return old && after.records.some(row => row.id === id && row.name === old.name && row.href === old.href)
          })
          update.filters = { ...update.filters, compare }
        }
      }
      publish(update)
    }
  }
  async function watch(abort: AbortController, base: AgentState) {
    try {
      await remote.updates!(base, abort.signal, next => {
        if (!abort.signal.aborted && snapshot.state?.generation === base.generation) accept(next)
      })
    } catch { /* Reconcile over RPC before reconnecting, including after a bad delta. */ }
    if (abort.signal.aborted) return
    nextStream = Date.now() + 5000
    await poll(abort, true)
  }
  async function poll(abort: AbortController, full = false): Promise<void> {
    try {
      const next = await remote.state(sessionId, abort.signal, full ? undefined : snapshot.state)
      if (abort.signal.aborted) return
      accept(next)
      const state = snapshot.state
      if (remote.updates && state?.generation && state.browserReady && !hidden() && Date.now() >= nextStream) {
        void watch(abort, state)
        return
      }
    } catch {
      if (!abort.signal.aborted && snapshot.connection !== 'disconnected') publish({ ...snapshot, connection: 'disconnected' })
    }
    if (!abort.signal.aborted && !hidden()) timer = setTimeout(() => { void poll(abort) }, interval)
  }
  function visibilityChanged() {
    stop()
    if (!hidden() && listeners.size) { nextStream = 0; void start() }
  }
  function start() { active = new AbortController(); return poll(active) }
  function stop() { active?.abort(); active = undefined; clearTimeout(timer) }
  function retry() { stop(); if (listeners.size) return start() }
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener)
      if (listeners.size === 1) {
        if (typeof document !== 'undefined') document.addEventListener('visibilitychange', visibilityChanged)
        if (!hidden()) void start()
      }
      return () => {
        listeners.delete(listener)
        if (!listeners.size) {
          stop()
          if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', visibilityChanged)
        }
      }
    },
    retry,
    setFilters(observationId: string, filters: RecordFilters) {
      if (currentListing(snapshot.state)?.id === observationId) publish({ ...snapshot, filters })
    },
    // A result can be visible in the conversation and sidebar at the same time.
    async perform(method: string, extra: Record<string, unknown>) {
      if (snapshot.busy || snapshot.connection !== 'connected') return
      const pendingLoginRef = method === 'loginAction' && typeof extra.ref === 'string' ? extra.ref : undefined
      publish({ ...snapshot, busy: true, pendingLoginRef })
      try {
        const result = AgentState.safeParse(await remote.call(method, { sessionId, ...extra }))
        if (result.success && result.data.sessionId === sessionId && result.data.generation === snapshot.state?.generation &&
          result.data.browserReady === snapshot.state?.browserReady) {
          accept(result.data)
        } else await retry()
      } catch (error) {
        // Retire a rejected button immediately without resending the action.
        if (pendingLoginRef) await retry()
        throw error
      } finally {
        publish({ ...snapshot, busy: false, pendingLoginRef: undefined })
      }
    },
  }
}
const stores = new WeakMap<AgentRemote, Map<string, ReturnType<typeof createWorkspaceStore>>>()
export function workspaceStore(remote: AgentRemote, sessionId: string) {
  let sessions = stores.get(remote)
  if (!sessions) { sessions = new Map(); stores.set(remote, sessions) }
  let store = sessions.get(sessionId)
  if (!store) { store = createWorkspaceStore(remote, sessionId); sessions.set(sessionId, store) }
  return store
}
