import { describe, expect, it, vi } from 'vitest'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { PetSettings } from '../src/config.js'
import { startActivateListener, type EventSourceLike } from '../src/client/activation.js'
import { DesktopPetCardController } from '../src/client/controller.js'
import { PET_ACTIVATE_PATH, PET_EVENTS_PATH, PET_PACKS_PATH } from '../src/shared/picker.js'

function createMockScope(initial: PetSettings = { enabled: true, petId: 'maltese', petSize: 112 }) {
  let value = { ...initial }
  const listeners = new Set<() => void>()
  const scope = {
    getSnapshot: () => ({
      status: 'ready' as const,
      writable: true,
      value,
    }),
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    set: vi.fn(async (field: keyof PetSettings, next: PetSettings[keyof PetSettings]) => {
      value = { ...value, [field]: next }
      for (const listener of listeners) listener()
      return true
    }),
  }
  return {
    scope: scope as unknown as ConfigForm<PetSettings>,
    listeners,
    emitChange(next: Partial<PetSettings>) {
      value = { ...value, ...next }
      for (const listener of listeners) listener()
    },
  }
}

describe('DesktopPetCardController', () => {
  it('unsubscribes from scope on dispose and prevents listener leaks across remounts', async () => {
    const { scope, listeners, emitChange } = createMockScope()
    const fetchFn = vi.fn(async () => new Response(JSON.stringify([{
      id: 'maltese',
      displayName: 'maltese',
      version: 2,
      spriteUrl: '/desktop-pet/sprite/maltese',
      spriteWidth: 1536,
      spriteHeight: 2288,
      cellWidth: 192,
      cellHeight: 208,
    }]), { status: 200 })) as unknown as typeof fetch

    const first = new DesktopPetCardController(scope, fetchFn)
    expect(listeners.size).toBe(1)

    const cardListener = vi.fn()
    first.inject().hooks.desktopPetCard.subscribe(cardListener)

    // Calling dispose detaches the scope listener and is idempotent.
    first.dispose()
    first.dispose()
    expect(listeners.size).toBe(0)

    emitChange({ petSize: 160 })
    expect(cardListener).not.toHaveBeenCalled()

    // Remounting attaches exactly one fresh listener and cleans up cleanly.
    const second = new DesktopPetCardController(scope, fetchFn)
    expect(listeners.size).toBe(1)
    second.dispose()
    expect(listeners.size).toBe(0)

    expect(fetchFn).toHaveBeenCalledWith(PET_PACKS_PATH, expect.objectContaining({
      credentials: 'same-origin',
    }))
  })

  it('aborts an in-flight pet-list fetch when disposed', () => {
    const { scope } = createMockScope()
    let capturedSignal: AbortSignal | undefined
    const fetchFn = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      capturedSignal = init?.signal ?? undefined
      return new Promise<Response>(() => {})
    }) as unknown as typeof fetch

    const controller = new DesktopPetCardController(scope, fetchFn)
    expect(capturedSignal?.aborted).toBe(false)

    controller.dispose()
    expect(capturedSignal?.aborted).toBe(true)
  })
})

describe('startActivateListener', () => {
  it('subscribes to SSE /desktop-pet/events and closes cleanly on dispose without polling', () => {
    const activated: string[] = []
    const handlers = new Map<string, Set<(event: { data: string }) => void>>()
    const closed = vi.fn()
    let connectedUrl = ''

    const fakeSource: EventSourceLike = {
      addEventListener(type, listener) {
        let set = handlers.get(type)
        if (set === undefined) {
          set = new Set()
          handlers.set(type, set)
        }
        set.add(listener)
      },
      removeEventListener(type, listener) {
        handlers.get(type)?.delete(listener)
      },
      close: closed,
    }
    const fetchFn = vi.fn() as unknown as typeof fetch

    const dispose = startActivateListener({
      onActivate: id => activated.push(id),
      eventSourceFactory: url => {
        connectedUrl = url
        return fakeSource
      },
      fetchFn,
    })

    expect(connectedUrl).toBe(PET_EVENTS_PATH)
    expect(fetchFn).not.toHaveBeenCalled()

    for (const handler of handlers.get('activate') ?? []) {
      handler({ data: JSON.stringify({ sessionId: 'sess-1' }) })
      handler({ data: 'not-json' })
      handler({ data: JSON.stringify({ sessionId: '' }) })
    }
    expect(activated).toEqual(['sess-1'])

    dispose()
    expect(closed).toHaveBeenCalledTimes(1)
    expect(handlers.get('activate')?.size ?? 0).toBe(0)

    // Further events after dispose are ignored.
    for (const handler of handlers.get('activate') ?? []) {
      handler({ data: JSON.stringify({ sessionId: 'sess-2' }) })
    }
    expect(activated).toEqual(['sess-1'])
  })

  it('falls back to authenticated POST /desktop-pet/activate when EventSource is unavailable', async () => {
    const activated: string[] = []
    const calls: Array<{ url: string; method?: string; credentials?: RequestCredentials }> = []
    let resolveActivated!: () => void
    const activatedPromise = new Promise<void>(resolve => { resolveActivated = resolve })

    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        ...(init?.method !== undefined ? { method: init.method } : {}),
        ...(init?.credentials !== undefined ? { credentials: init.credentials } : {}),
      })
      return new Response(JSON.stringify({ sessionId: 'sess-post' }), { status: 200 })
    }) as unknown as typeof fetch

    const dispose = startActivateListener({
      onActivate: id => {
        activated.push(id)
        resolveActivated()
      },
      eventSourceFactory: null,
      fetchFn,
      fallbackPollMs: 60_000,
    })

    await activatedPromise

    expect(calls[0]).toEqual({
      url: PET_ACTIVATE_PATH,
      method: 'POST',
      credentials: 'same-origin',
    })
    expect(activated).toEqual(['sess-post'])

    dispose()
  })
})
