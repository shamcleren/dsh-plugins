import { Context } from '@deepseek-ai/cordis'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { expect, it } from 'vitest'
import { apply } from '../../src/index.js'

it('admits before reading management RPC and rejects malformed, oversized and foreign requests', async () => {
  const ctx = new Context()
  let serve!: (request: IncomingMessage, response: ServerResponse) => Promise<void>, removed = false
  ctx.provide('connection', { admit: (request: IncomingMessage) => request.headers.origin === 'https://foreign.invalid' ? { rejection: 403 } : request.headers['x-fixture-auth'] === 'yes' ? { peer: { principal: { kind: request.headers['x-fixture-guest'] ? 'fixture' : 'owner' } } } : { rejection: 401 } } as never)
  ctx.provide('webServer', { host: '127.0.0.1', register(route: { handler: typeof serve }) { serve = route.handler; return () => { removed = true } } } as never)
  await ctx.plugin({ apply })
  ctx.imHub.register({ id: 'fixture', capabilities: ['text'], state: () => ({ enabled: false, status: 'disabled', accounts: 0 }) })
  const server = createServer((request, response) => { void serve(request, response) })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('Missing test server')
  const url = `http://127.0.0.1:${address.port}/im/state`, headers = { 'content-type': 'application/json', 'x-fixture-auth': 'yes' }
  const body = JSON.stringify({ type: 'client-request', rpcId: 'fixture', method: 'state', payload: {} })
  try {
    expect((await fetch(url, { method: 'POST', body })).status).toBe(401)
    expect((await fetch(url, { method: 'POST', body, headers: { ...headers, origin: 'https://foreign.invalid' } })).status).toBe(403)
    expect((await fetch(url, { method: 'POST', body, headers: { ...headers, 'x-fixture-guest': '1' } })).status).toBe(403)
    expect((await (await fetch(url, { method: 'POST', body, headers })).json()).result.value[0].id).toBe('fixture')
    expect((await fetch(url, { method: 'POST', body: '{', headers })).status).toBe(400)
    expect((await fetch(url, { method: 'POST', body: body.replace('"state"', '"configure"'), headers })).status).toBe(400)
    expect((await fetch(url, { method: 'POST', body: 'x'.repeat(8193), headers })).status).toBe(413)
    const source = url.replace('/state', '/sessionSource')
    const query = (id: string) => JSON.stringify({ type: 'client-request', rpcId: 'test', method: 'sessionSource', payload: { sessionId: id } })
    expect((await fetch(source, { method: 'POST', body: query('../escape'), headers })).status).toBe(400)
    expect((await fetch(source, { method: 'POST', body: query('session-wecom-test'), headers: { ...headers, 'x-fixture-guest': '1' } })).status).toBe(403)
    expect((await fetch(url + '/unknown', { method: 'POST', body, headers })).status).toBe(404)
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); await ctx.fiber.dispose() }
  expect(removed).toBe(true)
})

it.each(['localhost', '::1', '0.0.0.0', '10.0.0.5'])('mounts management RPC cleanly on non-loopback host %s and enforces owner-only /im/state', async host => {
  const ctx = new Context()
  let serve!: (request: IncomingMessage, response: ServerResponse) => Promise<void>
  let removed = false
  ctx.provide('connection', {
    admit: (request: IncomingMessage) => request.headers['x-fixture-auth'] === 'yes'
      ? { peer: { principal: { kind: request.headers['x-fixture-guest'] ? 'guest' : 'owner' } } }
      : { rejection: 401 },
  } as never)
  ctx.provide('webServer', {
    host,
    register(route: { handler: typeof serve }) {
      serve = route.handler
      return () => { removed = true }
    },
  } as never)
  await ctx.plugin({ apply })
  ctx.imHub.register({ id: 'remote', capabilities: ['text'], state: () => ({ enabled: true, status: 'running', accounts: 1 }) })

  const invoke = async (headers: Record<string, string>, payload: string) => {
    const request = Object.assign(
      (async function* () { yield Buffer.from(payload, 'utf8') })(),
      { method: 'POST', url: '/im/state', headers },
    ) as unknown as IncomingMessage
    let statusCode = 0
    let body = ''
    const response = {
      writeHead(code: number) { statusCode = code },
      end(chunk?: string) { body = chunk ?? '' },
    } as unknown as ServerResponse
    await serve(request, response)
    return { statusCode, json: JSON.parse(body) as Record<string, unknown> }
  }

  try {
    const rpcBody = JSON.stringify({ type: 'client-request', rpcId: 'remote-1', method: 'state', payload: {} })
    const guest = await invoke({ 'content-type': 'application/json', 'x-fixture-auth': 'yes', 'x-fixture-guest': '1' }, rpcBody)
    expect(guest).toEqual({ statusCode: 403, json: { error: 'forbidden' } })

    const owner = await invoke({ 'content-type': 'application/json', 'x-fixture-auth': 'yes' }, rpcBody)
    expect(owner.statusCode).toBe(200)
    expect((owner.json as { result: { value: Array<{ id: string }> } }).result.value[0]?.id).toBe('remote')
  } finally {
    await ctx.fiber.dispose()
  }
  expect(removed).toBe(true)
})
