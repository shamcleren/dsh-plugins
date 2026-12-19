import { latestAgentState, type AgentRemote, type AgentState } from '../agent-contract.js'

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
      const next = await remote.state(sessionId, abort.signal)
      if (abort.signal.aborted) return
      const state = latestAgentState(snapshot.state, next)
      if (state !== snapshot.state || snapshot.connection !== 'connected') {
        const update = { ...snapshot, state, connection: 'connected' as const }
        // A portal may reuse r0 for an entirely different row in the next observation.
        if (state.generation !== snapshot.state?.generation || state.siteId !== snapshot.state?.siteId ||
            currentListing(state)?.id !== currentListing(snapshot.state)?.id) delete update.filters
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
