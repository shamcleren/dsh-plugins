import { Context } from '@deepseek-ai/cordis'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { expect, it, vi } from 'vitest'
import { registerRpc } from '../src/web.js'

it('admits HTTP before dispatch, requires owner principal, validates envelopes and safely logs private failures', async () => {
  const ctx = new Context(), service = { request: vi.fn(async () => ({ value: 'fixture' })) }
  const warn = vi.spyOn(ctx.logger, 'warn').mockImplementation(() => {})
  let serve!: (request: IncomingMessage, response: ServerResponse) => Promise<void>, removed = false
  ctx.provide('connection', {
    admit: (request: IncomingMessage) => {
      if (request.headers['x-fixture-auth'] !== 'yes') return { rejection: 401 }
      if (request.headers['x-fixture-role'] === 'missing') return { peer: {} }
      return { peer: { principal: { kind: request.headers['x-fixture-role'] === 'guest' ? 'guest' : 'owner' } } }
    },
  } as never)
  ctx.provide('webServer', { register(route: { handler: typeof serve }) { serve = route.handler; return () => { removed = true } } } as never)
  await ctx.plugin({ apply(inner: Context) { registerRpc(inner, service) } })
  const server = createServer((req, res) => { void serve(req, res) })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('No server')
  const url = `http://127.0.0.1:${address.port}/github-workspace/state`
  const body = JSON.stringify({ type: 'client-request', rpcId: 'fixture', method: 'state', payload: {} })
  try {
    expect((await fetch(url, { method: 'POST', body, headers: { 'content-type': 'application/json' } })).status).toBe(401)
    const guestRes = await fetch(url, { method: 'POST', body, headers: { 'content-type': 'application/json', 'x-fixture-auth': 'yes', 'x-fixture-role': 'guest' } })
    expect(guestRes.status).toBe(403)
    expect(await guestRes.json()).toEqual({ error: 'forbidden' })
    const missingPrincipalRes = await fetch(url, { method: 'POST', body, headers: { 'content-type': 'application/json', 'x-fixture-auth': 'yes', 'x-fixture-role': 'missing' } })
    expect(missingPrincipalRes.status).toBe(403)
    expect(await missingPrincipalRes.json()).toEqual({ error: 'forbidden' })
    expect(service.request).not.toHaveBeenCalled()

    const headers = { 'content-type': 'application/json', 'x-fixture-auth': 'yes' }
    expect((await (await fetch(url, { method: 'POST', body, headers })).json()).result).toEqual({ ok: true, value: { value: 'fixture' } })
    const mismatch = JSON.stringify({ type: 'client-request', rpcId: 'fixture', method: 'push', payload: {} })
    expect((await (await fetch(url, { method: 'POST', body: mismatch, headers })).json()).result.error.code).toBe('invalidRequest')
    expect((await fetch(url, { method: 'POST', body: 'x'.repeat(70_000), headers })).status).toBe(413)

    const secretFailure = Object.assign(new Error('private-token-fixture ghp_secretvalue'), { code: 'EACCES', syscall: 'open' })
    service.request.mockRejectedValueOnce(secretFailure)
    const text = await (await fetch(url, { method: 'POST', body, headers })).text()
    expect(text).not.toContain('private-token-fixture')
    expect(text).not.toContain('ghp_secretvalue')
    expect(JSON.parse(text).result.error.code).toBe('commandFailed')
    expect(warn).toHaveBeenCalledTimes(1)
    const logged = warn.mock.calls[0]!.map(String).join(' ')
    expect(logged).toContain('state')
    expect(logged).toContain('code=EACCES')
    expect(logged).not.toContain('private-token-fixture')
    expect(logged).not.toContain('ghp_secretvalue')
  } finally { warn.mockRestore(); await new Promise<void>(resolve => server.close(() => resolve())); await ctx.fiber.dispose() }
  expect(removed).toBe(true)
})
