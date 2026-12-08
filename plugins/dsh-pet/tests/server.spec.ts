import { EventEmitter } from 'node:events'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import { scanTarget } from '../src/packs.js'
import {
  ActivationChannel,
  registerPetRoutes,
  type PetConnectionAdmitter,
  type PetPeerAdmission,
} from '../src/server.js'
import {
  PET_ACTIVATE_PATH,
  PET_EVENTS_PATH,
  PET_PACKS_PATH,
  PET_SPRITE_PATH,
} from '../src/shared/picker.js'

const bundledPacksDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'pets')

interface RegisteredRoute {
  kind: 'exact' | 'prefix'
  path: string
  handler: (req: IncomingMessage, res: ServerResponse) => unknown
}

class MockResponse extends EventEmitter {
  statusCode = 0
  headers: Record<string, string> = {}
  chunks: Buffer[] = []
  writableEnded = false
  destroyed = false
  readonly socket = { setNoDelay: () => {} }

  writeHead(status: number, headers: Record<string, string> = {}): this {
    this.statusCode = status
    for (const [key, value] of Object.entries(headers)) {
      this.headers[key.toLowerCase()] = value
    }
    return this
  }

  flushHeaders(): void {}

  write(chunk: string | Buffer): boolean {
    if (this.writableEnded || this.destroyed) return false
    this.chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8'))
    return true
  }

  end(chunk?: string | Buffer): this {
    if (chunk !== undefined) this.write(chunk)
    this.writableEnded = true
    this.emit('finish')
    return this
  }

  get text(): string {
    return Buffer.concat(this.chunks).toString('utf8')
  }

  get body(): Buffer {
    return Buffer.concat(this.chunks)
  }
}

class MockRequest extends EventEmitter {
  constructor(
    readonly method: string,
    readonly url: string,
    readonly headers: Record<string, string> = { host: '127.0.0.1:8080' },
  ) {
    super()
  }

  disconnect(): void {
    this.emit('close')
  }
}

interface Harness {
  activation: ActivationChannel
  setAdmission: (fn: ((req: IncomingMessage) => PetPeerAdmission) | undefined) => void
  dispatch: (method: string, url: string) => Promise<{ req: MockRequest; res: MockResponse }>
  disposeRoutes: () => void
}

const activeHarnesses: Harness[] = []

afterEach(() => {
  for (const harness of activeHarnesses.splice(0)) {
    harness.disposeRoutes()
  }
})

async function createRouteHarness(initialAdmission?: (req: IncomingMessage) => PetPeerAdmission): Promise<Harness> {
  const packs = await scanTarget(bundledPacksDir)
  const routes: RegisteredRoute[] = []
  const disposers: Array<() => void> = []
  let admitFn = initialAdmission

  const connection = (): PetConnectionAdmitter | undefined => (
    admitFn === undefined ? undefined : { admit: req => admitFn!(req) }
  )

  const ctx = {
    get(name: string) {
      return name === 'connection' ? connection() : undefined
    },
    webServer: {
      register(route: RegisteredRoute) {
        routes.push(route)
        return () => {
          const index = routes.indexOf(route)
          if (index >= 0) routes.splice(index, 1)
        }
      },
    },
    effect(fn: () => () => void) {
      disposers.push(fn())
    },
  } as unknown as Context

  const activation = new ActivationChannel()
  registerPetRoutes(ctx, bundledPacksDir, () => packs, activation, { heartbeatMs: 0 })

  let disposed = false
  const disposeRoutes = (): void => {
    if (disposed) return
    disposed = true
    for (const dispose of disposers.splice(0)) dispose()
    activation.dispose()
  }

  const harness: Harness = {
    activation,
    setAdmission(fn) { admitFn = fn },
    async dispatch(method: string, url: string) {
      const req = new MockRequest(method, url)
      const res = new MockResponse()
      const pathname = new URL(url, 'http://127.0.0.1').pathname
      const matched = routes.find(route => (
        route.kind === 'exact'
          ? pathname === route.path
          : pathname === route.path || pathname.startsWith(`${route.path}/`)
      ))
      if (matched === undefined) {
        res.writeHead(404)
        res.end('not found')
        return { req, res }
      }
      await matched.handler(req as unknown as IncomingMessage, res as unknown as ServerResponse)
      return { req, res }
    },
    disposeRoutes,
  }
  activeHarnesses.push(harness)
  return harness
}

describe('desktop-pet host routes', () => {
  it('enforces owner authentication across every /desktop-pet/* endpoint', async () => {
    const harness = await createRouteHarness(undefined)
    const endpoints: Array<{ method: string; path: string }> = [
      { method: 'GET', path: PET_PACKS_PATH },
      { method: 'GET', path: `${PET_SPRITE_PATH}/maltese` },
      { method: 'POST', path: PET_ACTIVATE_PATH },
      { method: 'GET', path: PET_EVENTS_PATH },
    ]

    // Missing connection service fails closed with 401.
    for (const { method, path } of endpoints) {
      const { res } = await harness.dispatch(method, path)
      expect(res.statusCode, `missing connection on ${method} ${path}`).toBe(401)
    }

    // Unauthenticated request rejected with 401.
    harness.setAdmission(() => ({ rejection: 401 }))
    for (const { method, path } of endpoints) {
      const { res } = await harness.dispatch(method, path)
      expect(res.statusCode, `401 rejection on ${method} ${path}`).toBe(401)
    }

    // Untrusted host/origin rejected with 403.
    harness.setAdmission(() => ({ rejection: 403 }))
    for (const { method, path } of endpoints) {
      const { res } = await harness.dispatch(method, path)
      expect(res.statusCode, `403 rejection on ${method} ${path}`).toBe(403)
    }

    // Non-owner principal rejected with 403.
    harness.setAdmission(() => ({ peer: { principal: { kind: 'guest' } } }))
    for (const { method, path } of endpoints) {
      const { res } = await harness.dispatch(method, path)
      expect(res.statusCode, `non-owner on ${method} ${path}`).toBe(403)
    }

    // Owner principal is admitted.
    harness.setAdmission(() => ({ peer: { principal: { kind: 'owner' } } }))
    const { res: packsRes } = await harness.dispatch('GET', PET_PACKS_PATH)
    expect(packsRes.statusCode).toBe(200)
    const packs = JSON.parse(packsRes.text) as Array<{ id: string }>
    expect(packs.map(p => p.id)).toEqual(['maltese'])

    const { res: spriteRes } = await harness.dispatch('GET', `${PET_SPRITE_PATH}/maltese`)
    expect(spriteRes.statusCode).toBe(200)
    expect(spriteRes.headers['content-type']).toBe('image/webp')
    expect(spriteRes.body.byteLength).toBeGreaterThan(0)

    const { res: missingSprite } = await harness.dispatch('GET', `${PET_SPRITE_PATH}/unknown`)
    expect(missingSprite.statusCode).toBe(404)
  })

  it('requires POST for /desktop-pet/activate and refuses state-mutating GET', async () => {
    const harness = await createRouteHarness(() => ({ peer: { principal: { kind: 'owner' } } }))
    harness.activation.publish('session-99')

    // GET must fail with 405 and leave pending activation untouched.
    const { res: getRes } = await harness.dispatch('GET', PET_ACTIVATE_PATH)
    expect(getRes.statusCode).toBe(405)
    expect(getRes.headers.allow).toBe('POST')

    // POST consumes the pending activation once.
    const { res: post1 } = await harness.dispatch('POST', PET_ACTIVATE_PATH)
    expect(post1.statusCode).toBe(200)
    expect(JSON.parse(post1.text)).toEqual({ sessionId: 'session-99' })

    const { res: post2 } = await harness.dispatch('POST', PET_ACTIVATE_PATH)
    expect(post2.statusCode).toBe(204)
  })

  it('streams activation events over authenticated SSE to all connected tabs and tears down cleanly', async () => {
    const harness = await createRouteHarness(() => ({ peer: { principal: { kind: 'owner' } } }))

    // Non-GET is rejected on the SSE route.
    const { res: postEvents } = await harness.dispatch('POST', PET_EVENTS_PATH)
    expect(postEvents.statusCode).toBe(405)

    // Buffered activation queued before any tab connected is flushed immediately on connect.
    harness.activation.publish('session-buffered')

    const tab1 = await harness.dispatch('GET', PET_EVENTS_PATH)
    expect(tab1.res.statusCode).toBe(200)
    expect(tab1.res.headers['content-type']).toContain('text/event-stream')
    expect(tab1.res.writableEnded).toBe(false)
    expect(tab1.res.text).toContain('event: activate')
    expect(tab1.res.text).toContain('"sessionId":"session-buffered"')

    // Connect a second tab and push a live event: both tabs receive it (no multi-tab steal race).
    const tab2 = await harness.dispatch('GET', PET_EVENTS_PATH)
    expect(tab2.res.statusCode).toBe(200)
    expect(harness.activation.subscriberCount).toBe(2)

    harness.activation.publish('session-live')
    expect(tab1.res.text).toContain('"sessionId":"session-live"')
    expect(tab2.res.text).toContain('"sessionId":"session-live"')

    // Client disconnect removes its subscriber cleanly.
    tab1.req.disconnect()
    expect(harness.activation.subscriberCount).toBe(1)
    expect(tab1.res.writableEnded).toBe(true)

    // Disposing routes ends all remaining open SSE streams cleanly.
    harness.disposeRoutes()
    expect(harness.activation.subscriberCount).toBe(0)
    expect(tab2.res.writableEnded).toBe(true)
  })
})
