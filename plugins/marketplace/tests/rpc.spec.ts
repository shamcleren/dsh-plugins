import { describe, expect, it, vi } from 'vitest'
import { createMarketplaceRpcHandler } from '../src/rpc.ts'
import { MarketplaceError } from '../src/errors.ts'

describe('Marketplace RPC', () => {
  it('returns safe source and OAuth diagnostics while keeping unrecognized failures private', async () => {
    const state = vi.fn(async () => { throw new MarketplaceError('github-not-public', 'GitHub repository or file is not publicly readable') })
    const beginOAuth = vi.fn(async () => { throw new MarketplaceError('oauth-unconfigured', 'Configure oauthClientId first') })
    const handler = createMarketplaceRpcHandler({ state, beginOAuth } as never, vi.fn())
    const signal = new AbortController().signal
    expect(await handler('state', {}, signal)).toMatchObject({ ok: false, error: { code: 'github-not-public' } })
    expect(await handler('beginOAuth', { repositoryUrl: 'https://git.company.example/team/plugins' }, signal))
      .toMatchObject({ ok: false, error: { code: 'oauth-unconfigured' } })
    state.mockRejectedValueOnce(new Error('fixture-private-secret'))
    expect(JSON.stringify(await handler('state', {}, signal))).not.toContain('fixture-private-secret')
  })

  it('returns an actionable upgrade status for an already installed plugin', async () => {
    const report = vi.fn()
    const handler = createMarketplaceRpcHandler({ add: vi.fn(async () => { throw new Error('marketplace-update-offline') }) } as never, report)
    expect(await handler('add', { packageName: 'demo' }, new AbortController().signal)).toEqual({
      ok: false, error: { code: 'update-offline', message: 'marketplace-update-offline', details: {} },
    })
    expect(report).not.toHaveBeenCalled()
  })
  it('accepts one repository address and rejects token, application, and repository-list requests', async () => {
    const configure = vi.fn(), beginOAuth = vi.fn()
    const handler = createMarketplaceRpcHandler({ configure, beginOAuth } as never, vi.fn())
    const signal = new AbortController().signal
    const request = { repositoryUrl: 'https://git.company.example/team/plugins' }
    expect(await handler('configure', request, signal)).toMatchObject({ ok: true })
    expect(await handler('beginOAuth', request, signal)).toMatchObject({ ok: true })
    for (const extra of [{ token: 'private-token' }, { clientId: 'custom-app' }, { ref: 'main' }]) {
      expect(await handler('configure', { ...request, ...extra }, signal)).toMatchObject({ ok: false, error: { code: 'bad-request' } })
    }
    expect(await handler('repositories', {}, signal)).toMatchObject({ ok: false, error: { code: 'bad-request' } })
    expect(configure).toHaveBeenCalledTimes(1)
  })
  it('rejects unknown methods and malformed installation requests before mutation', async () => {
    const add = vi.fn()
    const handler = createMarketplaceRpcHandler({ add } as never, vi.fn())
    const signal = new AbortController().signal
    expect(await handler('constructor', {}, signal)).toMatchObject({ ok: false, error: { code: 'bad-request', details: { issues: [] } } })
    expect(await handler('add', { packageName: 'ok', command: 'extra' }, signal)).toMatchObject({
      ok: false, error: { code: 'bad-request', details: { issues: [expect.objectContaining({ code: 'unrecognized_keys' })] } },
    })
    expect(add).not.toHaveBeenCalled()
  })
  it('calls the package installer using the catalog package identity', async () => {
    const add = vi.fn(async () => ({ packageName: 'demo', restartRequired: true }))
    const handler = createMarketplaceRpcHandler({ add } as never, vi.fn())
    expect(await handler('add', { packageName: 'demo' }, new AbortController().signal))
      .toMatchObject({ ok: true, value: { restartRequired: true } })
    expect(add).toHaveBeenCalledExactlyOnceWith('demo')
  })
})
