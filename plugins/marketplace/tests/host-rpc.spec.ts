import { EventEmitter } from 'node:events'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { registerHostRpc } from '../src/host-rpc.ts'
import { apply } from '../src/index.ts'

vi.mock('@deepseek-ai/cordis', async importOriginal => ({
  ...await importOriginal<object>(),
  Service: class { constructor(readonly ctx: unknown) {} },
}))

afterEach(() => { vi.restoreAllMocks() })

interface RegisteredPrefixRoute {
  kind: 'prefix' | 'exact'
  path: string
  handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>
}

function mockRequest(options: {
  method?: string
  url?: string
  contentType?: string
  body?: string
} = {}): IncomingMessage {
  const emitter = new EventEmitter() as EventEmitter & {
    method: string
    url: string
    headers: Record<string, string>
    [Symbol.asyncIterator]: () => AsyncGenerator<Buffer>
  }
  emitter.method = options.method ?? 'POST'
  emitter.url = options.url ?? '/trusted-marketplace/state'
  emitter.headers = options.contentType === undefined
    ? { 'content-type': 'application/json' }
    : { 'content-type': options.contentType }
  const payload = options.body ?? JSON.stringify({
    type: 'client-request',
    rpcId: 'rpc-1',
    method: 'state',
    payload: {},
  })
  emitter[Symbol.asyncIterator] = async function* () {
    yield Buffer.from(payload, 'utf8')
  }
  return emitter as unknown as IncomingMessage
}

function mockResponse() {
  let status = 0
  let headers: Record<string, string> = {}
  let body = ''
  const res = {
    writeHead: vi.fn((code: number, hdrs?: Record<string, string>) => {
      status = code
      headers = hdrs ?? {}
    }),
    end: vi.fn((chunk?: string) => {
      body = chunk ?? ''
    }),
  } as unknown as ServerResponse
  return {
    res,
    status: () => status,
    headers: () => headers,
    body: () => body,
  }
}

describe('registerHostRpc', () => {
  it('enforces owner principal and rejects non-owner principals with 403 { error: "forbidden" }', async () => {
    let route: RegisteredPrefixRoute | undefined
    const handler = vi.fn(async () => ({ ok: true as const, value: { ok: true } }))
    const admit = vi.fn(() => ({ peer: { principal: { kind: 'guest' } } }))
    const ctx = {
      effect: (cb: () => unknown) => { cb() },
      webServer: { register: (r: RegisteredPrefixRoute) => { route = r; return () => undefined } },
      connection: { admit },
      logger: vi.fn(() => ({ error: vi.fn() })),
    } as unknown as Context

    registerHostRpc(ctx, '/trusted-marketplace', handler)
    expect(route).toBeDefined()

    const response = mockResponse()
    await route!.handler(mockRequest(), response.res)
    expect(response.status()).toBe(403)
    expect(JSON.parse(response.body())).toEqual({ error: 'forbidden' })
    expect(handler).not.toHaveBeenCalled()
  })

  it('rejects unadmitted requests with admission status', async () => {
    let route: RegisteredPrefixRoute | undefined
    const handler = vi.fn()
    const ctx = {
      effect: (cb: () => unknown) => { cb() },
      webServer: { register: (r: RegisteredPrefixRoute) => { route = r; return () => undefined } },
      connection: { admit: vi.fn(() => ({ rejection: 401 as const })) },
      logger: vi.fn(() => ({ error: vi.fn() })),
    } as unknown as Context

    registerHostRpc(ctx, '/trusted-marketplace', handler)
    const response = mockResponse()
    await route!.handler(mockRequest(), response.res)
    expect(response.status()).toBe(401)
    expect(handler).not.toHaveBeenCalled()
  })

  it('allows owner principals and returns a valid server-response envelope', async () => {
    let route: RegisteredPrefixRoute | undefined
    const handler = vi.fn(async () => ({ ok: true as const, value: { host: 'github' } }))
    const ctx = {
      effect: (cb: () => unknown) => { cb() },
      webServer: { register: (r: RegisteredPrefixRoute) => { route = r; return () => undefined } },
      connection: { admit: vi.fn(() => ({ peer: { principal: { kind: 'owner' } } })) },
      logger: vi.fn(() => ({ error: vi.fn() })),
    } as unknown as Context

    registerHostRpc(ctx, '/trusted-marketplace', handler)
    const response = mockResponse()
    await route!.handler(mockRequest(), response.res)
    expect(response.status()).toBe(200)
    expect(JSON.parse(response.body())).toEqual({
      type: 'server-response',
      rpcId: 'rpc-1',
      result: { ok: true, value: { host: 'github' } },
    })
    expect(handler).toHaveBeenCalledOnce()
  })

  it('masks unexpected handler errors in HTTP 500 responses without leaking error details', async () => {
    let route: RegisteredPrefixRoute | undefined
    const logError = vi.fn()
    const handler = vi.fn(async () => { throw new Error('super-secret-db-token-999') })
    const ctx = {
      effect: (cb: () => unknown) => { cb() },
      webServer: { register: (r: RegisteredPrefixRoute) => { route = r; return () => undefined } },
      connection: { admit: vi.fn(() => ({ peer: { principal: { kind: 'owner' } } })) },
      logger: vi.fn(() => ({ error: logError })),
    } as unknown as Context

    registerHostRpc(ctx, '/trusted-marketplace', handler)
    const response = mockResponse()
    await route!.handler(mockRequest(), response.res)
    expect(response.status()).toBe(500)
    expect(response.body()).toBe('Internal server error')
    expect(response.body()).not.toContain('super-secret-db-token-999')
    expect(logError).toHaveBeenCalledOnce()
  })
})

describe('plugin apply host binding', () => {
  it.each(['127.0.0.1', 'localhost', '::1', '0.0.0.0', '10.0.0.5'])('starts cleanly when WebServer binds %s and enforces owner RPC admission', async host => {
    const routes: RegisteredPrefixRoute[] = []
    const ctx = {
      effect: (cb: () => unknown) => { cb() },
      inject: () => undefined,
      credentials: { describe: vi.fn() },
      profileContext: { name: 'web', dir: '/tmp/unused', installAnchor: '/tmp/unused/package.json' },
      pluginManager: {},
      webServer: {
        host,
        port: 3187,
        register: (r: RegisteredPrefixRoute) => { routes.push(r); return () => undefined },
      },
      connection: { admit: vi.fn(() => ({ peer: { principal: { kind: 'agent' } } })) },
      logger: vi.fn(() => ({ error: vi.fn() })),
    } as unknown as Context

    await expect(apply(ctx, {})).resolves.toBeUndefined()
    const rpcRoute = routes.find(r => r.kind === 'prefix' && r.path === '/trusted-marketplace')
    expect(rpcRoute).toBeDefined()
    const response = mockResponse()
    await rpcRoute!.handler(mockRequest(), response.res)
    expect(response.status()).toBe(403)
    expect(JSON.parse(response.body())).toEqual({ error: 'forbidden' })
  })
})
