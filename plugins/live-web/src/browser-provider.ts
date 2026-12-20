import provider, { type BrowserConfig, type BrowserService } from '@anweat/dsh-browser'
import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import type { Browser } from 'playwright'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { watchBrowserLaunch } from './browser-guard.js'

// A profile patch replaces the entry's config. Set defaults in our own
// schema so an old override containing just "headless" still installs on demand.
const Config = Schema(provider.Config)
Config.dict = {
  ...provider.Config.dict,
  channel: Schema.string().hidden(),
  executablePath: Schema.string().hidden(),
  autoInstall: Schema.boolean().default(true).volatile(),
}

// Cordis supplies volatile settings as handles. Keep the original handles for
// everything the provider owns, including live prompts and auth profiles.
function value(setting: unknown): unknown {
  return setting && typeof setting === 'object' && 'get' in setting && typeof setting.get === 'function'
    ? setting.get() : setting
}

export function isolatedConfig(config: BrowserConfig): BrowserConfig {
  const { executablePath: _path, ...rest } = config
  const args = value(config.args)
  if (Array.isArray(args) && args.some(arg => /^--(?:user-data-dir|browser-subprocess-path)(?:=|$)/.test(arg))) {
    throw new Error('live-web-browser: profile and subprocess paths are managed by Playwright')
  }
  const autoInstall = value(config.autoInstall) !== false
  // In dsh-browser 0.2.3 "chromium" alone falls back to system Chrome/Edge
  // on a cache miss. Auto-install selects the managed channel even when empty.
  // Offline mode must instead pin the executable even if it does not exist.
  const isolated = { ...rest, channel: 'chromium', autoInstall }
  if (autoInstall) return isolated
  const { chromium } = createRequire(import.meta.url)('playwright') as typeof import('playwright')
  return { ...isolated, executablePath: chromium.executablePath() }
}

export function apply(ctx: Context, config: BrowserConfig): void {
  const isolated = isolatedConfig(config)
  let stopGuard: (() => Promise<void>) | undefined
  if (process.platform === 'darwin') {
    const marker = '--dsh-live-web-owner=' + randomUUID()
    const args = value(isolated.args)
    isolated.args = [...(Array.isArray(args) ? args.map(String) : []), marker]
    stopGuard = watchBrowserLaunch(marker, () => ctx.logger('live-web').warn('Browser exit guard unavailable'))
  }
  try { provider.apply(ctx, isolated) } catch (error) { void stopGuard?.(); throw error }
  // The upstream disposer starts an asynchronous close without awaiting it.
  // A launch in progress may finish after that close has already returned.
  const service: BrowserService = ctx.get('browser', false)
  const owner = new BrowserOwner(service)
  owners.set(service, owner)
  ctx.effect(() => async () => {
    try { await owner.stop() } finally { await stopGuard?.() }
  }, 'live-web: drain browser launches')
}
export default { ...provider, Config, apply }

const owners = new WeakMap<BrowserService, BrowserOwner>()

class BrowserOwner {
  private stopping = false
  private launches = new Set<Promise<unknown>>()
  private closing?: Promise<void>

  constructor(private service: BrowserService) {}

  async open(session: string): Promise<void> {
    if (this.closing) await this.closing
    if (this.stopping) throw new Error('stopped')
    const launch = this.service.read({ session })
    this.launches.add(launch)
    try {
      await launch
      if (this.stopping) throw new Error('stopped')
    } catch (error) {
      if (error instanceof Error && /Executable doesn't exist|executablePath does not exist|playwright install/i.test(error.message)) {
        throw new Error('browser-install-required', { cause: error })
      }
      throw error
    } finally { this.launches.delete(launch) }
  }

  async release(browser: Browser): Promise<void> {
    // Other tools and concurrent sessions share the provider. Only reclaim
    // the exact Playwright instance after its last context has gone away.
    if (this.closing) return this.closing
    if (this.stopping || this.launches.size || !browser.isConnected() || browser.contexts().length) return
    this.closing = browser.close()
    try { await this.closing } finally { delete this.closing }
  }

  async stop(): Promise<void> {
    this.stopping = true
    await Promise.allSettled([...this.launches, this.closing])
    await this.service.close()
  }
}

export async function openSession(service: BrowserService, session: string): Promise<void> {
  const owner = owners.get(service)
  if (owner) return owner.open(session)
  // A profile may disable our provider and inject an independently configured one.
  if (process.platform === 'darwin' && service.status) {
    const { browser } = await service.status()
    if (browser.source !== 'playwright-chromium') throw new Error('browser-provider-incompatible')
  }
  await service.read({ session })
}

export async function releaseIdleBrowser(service: BrowserService, browser: Browser | null): Promise<void> {
  if (browser) await owners.get(service)?.release(browser)
}
