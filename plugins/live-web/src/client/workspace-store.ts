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
  async function poll(abort: AbortController): Promise<void> {
    try {
      const next = await remote.state(sessionId, abort.signal, snapshot.state)
      if (abort.signal.aborted) return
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
    } catch {
      if (!abort.signal.aborted && snapshot.connection !== 'disconnected') publish({ ...snapshot, connection: 'disconnected' })
    }
    if (!abort.signal.aborted) timer = setTimeout(() => { void poll(abort) }, interval)
  }
  function start() { active = new AbortController(); return poll(active) }
  function stop() { active?.abort(); active = undefined; clearTimeout(timer) }
  function retry() { stop(); if (listeners.size) return start() }
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener)
      if (listeners.size === 1) start()
      return () => { listeners.delete(listener); if (!listeners.size) stop() }
    },
    retry,
    setFilters(observationId: string, filters: RecordFilters) {
      if (currentListing(snapshot.state)?.id === observationId) publish({ ...snapshot, filters })
    },
    // A result can be visible in the conversation and sidebar at the same time.
    async perform(method: string, extra: Record<string, unknown>) {
      if (snapshot.busy || snapshot.connection !== 'connected') return
      publish({ ...snapshot, busy: true })
      try {
        await remote.call(method, { sessionId, ...extra })
        await retry()
      } finally {
        publish({ ...snapshot, busy: false })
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
