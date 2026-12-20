import { Context } from '@deepseek-ai/cordis'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { chromium } from 'playwright'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import provider, { isolatedConfig, openSession } from '../src/browser-provider.ts'
import { AgentBrowser } from '../src/agent-browser.ts'
import { startFixture } from '../scripts/fixture.mjs'

let ctx, home, fixture
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'live-web-provider-'))
  vi.stubEnv('DSH_HOME', home)
  ctx = new Context()
  ctx.provide('tools', { register() {} })
})
afterEach(async () => {
  await ctx.fiber.dispose()
  await fixture?.close()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  await rm(home, { recursive: true, force: true })
})

const legacy = { channel: 'chrome', executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' }
function mount(config) {
  provider.apply(ctx, provider.Config({ ...legacy, ...config }))
  return ctx.get('browser')
}

it.each([true, false])('never falls back to system Chrome on a cache miss (autoInstall=%s)', async autoInstall => {
  const service = mount({ autoInstall })
  const expected = chromium.executablePath()
  const exists = fs.existsSync
  vi.spyOn(fs, 'existsSync').mockImplementation(file => file === expected ? false : file === legacy.executablePath || exists(file))
  const { browser, chromiumInstalled } = await service.status()
  expect(chromiumInstalled).toBe(false)
  expect(browser).toMatchObject({
    source: autoInstall ? 'playwright-chromium' : 'custom-executable', path: expected, ready: autoInstall,
  })
})

it('drains a pending read before unloading and refuses new launches', async () => {
  const service = mount({})
  const gate = Promise.withResolvers()
  const read = vi.spyOn(service, 'read').mockReturnValue(gate.promise)
  const opening = openSession(service, 'session:pending')
  const closing = ctx.fiber.dispose()
  const closed = vi.fn()
  void closing.then(closed)
  await vi.waitFor(() => expect(ctx.get('browser')).toBeUndefined())
  expect(closed).not.toHaveBeenCalled()
  gate.resolve({})
  await expect(opening).rejects.toThrow('stopped')
  await closing
  await expect(openSession(service, 'session:late')).rejects.toThrow('stopped')
  expect(read).toHaveBeenCalledOnce()
})

it('never passes legacy browser selection through, including offline and headed profiles', async () => {
  expect(isolatedConfig({ ...legacy, autoInstall: true, headless: false })).toEqual({
    channel: 'chromium', autoInstall: true, headless: false,
  })
  const service = mount({ headless: false, autoInstall: false })
  expect(await service.status()).toMatchObject({
    headless: false, channel: 'chromium',
    browser: { source: 'custom-executable', path: chromium.executablePath() },
  })
})

it.runIf(process.platform === 'darwin')('rejects an external provider targeting a system browser before opening a page', async () => {
  const service = { status: async () => ({ browser: { source: 'system-browser' } }), read: vi.fn(), sessionState: () => undefined }
  const session = new AgentBrowser(service, 'unsafe', { url: 'https://example.test' })
  await expect(session.initialize()).rejects.toThrow('browser-provider-incompatible')
  expect(service.read).not.toHaveBeenCalled()
})

it.each(['--user-data-dir=/tmp/profile', '--browser-subprocess-path=/tmp/path'])('blocks profile and subprocess overrides (%s)', arg => {
  expect(() => mount({ args: [arg] })).toThrow('managed by Playwright')
})

it('releases an incomplete page if installing the navigation policy fails', async () => {
  const page = { isClosed: () => false, close: vi.fn(), context: () => ({ browser: () => null }), setViewportSize: async () => { throw Error('init-failed') } }
  const service = {
    status: async () => ({ browser: { source: 'playwright-chromium' } }),
    read: async () => {}, sessionState: () => ({ page }), closePage: vi.fn(),
  }
  const session = new AgentBrowser(service, 'failed', { url: 'https://example.test' })
  await expect(session.initialize()).rejects.toThrow('init-failed')
  expect(session.ready).toBe(false)
  expect(service.closePage).toHaveBeenCalledOnce()
})

it('uses the managed channel, preserves session state and releases only the last idle context', async () => {
  fixture = await startFixture()
  const storageStatePath = join(home, 'state.json')
  await writeFile(storageStatePath, JSON.stringify({ cookies: [], origins: [
    { origin: new URL(fixture.site.url).origin, localStorage: [{ name: 'fixture', value: 'saved' }] },
  ] }))
  const service = mount({ storageStatePath })
  const status = await service.status()
  expect(status.browser).toMatchObject({ source: 'playwright-chromium', path: chromium.executablePath() })
  expect(status.chromiumInstalled).toBe(true)
  if (process.platform === 'darwin') {
    const plist = join(dirname(status.browser.path), '../Info.plist')
    expect(execFileSync('/usr/bin/plutil', ['-extract', 'CFBundleIdentifier', 'raw', plist], { encoding: 'utf8' }).trim()).toBe('com.google.chrome.for.testing')
  }
  const first = new AgentBrowser(service, 'first', fixture.site)
  const other = new AgentBrowser(service, 'other', fixture.site)
  const page = id => service.sessionState({ id: 'live-web:' + id })?.page
  expect(page('first')).toBeUndefined()
  await Promise.all([first.initialize(), other.initialize()])
  const original = page('first'), browser = original.context().browser()
  await original.goto(fixture.site.url)
  expect(await original.evaluate(() => localStorage.getItem('fixture'))).toBe('saved')
  await original.evaluate(() => localStorage.setItem('fixture', 'live'))
  await first.initialize()
  expect(await page('first').evaluate(() => localStorage.getItem('fixture'))).toBe('live')
  expect(page('other').context()).not.toBe(original.context())
  await first.close(true)
  expect(browser.isConnected()).toBe(true)
  expect(page('other').isClosed()).toBe(false)
  await other.close(true)
  expect(browser.isConnected()).toBe(false)
  const next = new AgentBrowser(service, 'next', fixture.site)
  await next.initialize()
  const replacement = page('next').context().browser()
  await ctx.fiber.dispose()
  expect(replacement.isConnected()).toBe(false)
}, 30_000)
