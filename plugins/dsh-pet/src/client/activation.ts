/**
 * Browser-side activation listener: subscribes to the host's authenticated SSE
 * stream (`GET /desktop-pet/events`) for zero-polling instant task navigation,
 * falling back to authenticated `POST /desktop-pet/activate` only when
 * `EventSource` is unavailable.
 */

import { PET_ACTIVATE_PATH, PET_EVENTS_PATH } from '../shared/picker.js'

const FALLBACK_POLL_MS = 2_000

export interface EventSourceLike {
  readonly readyState?: number
  addEventListener(type: string, listener: (event: { data: string }) => void): void
  removeEventListener?(type: string, listener: (event: { data: string }) => void): void
  close(): void
}

export interface ActivateListenerOptions {
  onActivate: (sessionId: string) => void
  /** Optional factory override for tests or custom EventSource runtimes. */
  eventSourceFactory?: ((url: string) => EventSourceLike) | null
  /** Optional fetch override for tests in fallback mode. */
  fetchFn?: typeof fetch
  /** Interval used only in non-SSE fallback mode. */
  fallbackPollMs?: number
}

function extractSessionId(value: unknown): string | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const sessionId = (value as { sessionId?: unknown }).sessionId
  return typeof sessionId === 'string' && sessionId !== '' ? sessionId : null
}

/**
 * Connect to host activation events and invoke `onActivate(sessionId)` whenever
 * the user clicks a task row in the native pet window. Returns a disposer that
 * closes the stream or cancels fallback polling.
 */
export function startActivateListener(options: ActivateListenerOptions): () => void {
  let disposed = false

  const factory = options.eventSourceFactory === null
    ? undefined
    : options.eventSourceFactory ?? (
      typeof globalThis.EventSource === 'function'
        ? (url: string) => new globalThis.EventSource(url) as unknown as EventSourceLike
        : undefined
    )

  if (factory !== undefined) {
    const source = factory(PET_EVENTS_PATH)
    const handleActivate = (event: { data: string }): void => {
      if (disposed) return
      try {
        const sessionId = extractSessionId(JSON.parse(event.data))
        if (sessionId !== null) options.onActivate(sessionId)
      } catch {
        // Ignore malformed event payloads.
      }
    }
    source.addEventListener('activate', handleActivate)
    return () => {
      if (disposed) return
      disposed = true
      source.removeEventListener?.('activate', handleActivate)
      source.close()
    }
  }

  // Fallback when EventSource is unavailable: authenticated POST (never GET).
  const fetchFn = options.fetchFn ?? ((input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init))
  const pollMs = options.fallbackPollMs ?? FALLBACK_POLL_MS
  const abortController = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined

  const tick = async (): Promise<void> => {
    if (disposed) return
    try {
      const response = await fetchFn(PET_ACTIVATE_PATH, {
        method: 'POST',
        credentials: 'same-origin',
        signal: abortController.signal,
      })
      if (response.status === 401 || response.status === 403) {
        return
      }
      if (response.status === 200) {
        const sessionId = extractSessionId(await response.json())
        if (sessionId !== null && !disposed) {
          options.onActivate(sessionId)
        }
      }
    } catch {
      // Network/timing/abort errors are benign; retry unless disposed.
    }
    if (!disposed) {
      timer = setTimeout(() => { void tick() }, pollMs)
    }
  }

  void tick()
  return () => {
    if (disposed) return
    disposed = true
    abortController.abort()
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
  }
}
