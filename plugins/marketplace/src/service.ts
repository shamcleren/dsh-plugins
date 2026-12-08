/** Trusted single-source plugin Marketplace and profile mutation service. */

import { Service, type Volatile, type Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { readProfilePlugins, readProfileManifest, writeProfileBundles } from '@deepseek-ai/dsh-app-boot'
import type { ChangeResult } from '@deepseek-ai/dsh-plugin-manager'
import { withFileLock } from '@deepseek-ai/dsh-atomic-write'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import type { SettingsForms } from '@deepseek-ai/dsh-settings'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z as wire } from 'zod'
import {
  readMarketplaceCatalogCache,
  writeMarketplaceCatalogCache,
  type MarketplaceCatalogCacheRequest,
} from './catalog-cache.ts'
import { runCommand } from './command.ts'
import { GongfengOAuthController, type GongfengOAuthConfig } from './oauth.ts'
import { OAuthCallbackListener, OAUTH_REDIRECT_URI } from './oauth-callback.ts'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { githubFile, githubReleaseAsset, githubRepository } from './github.ts'
import { MarketplaceError } from './errors.ts'
import { GITHUB_ORIGIN, gitlabOrigin, parseRepositoryUrl } from './source.ts'
import { parseRepositoryFilePointer } from './repository-file.ts'
import type {
  InstalledMarketplacePlugin,
  MarketplaceCatalogView,
  MarketplaceConfigureRequest,
  MarketplaceMutationResult,
  MarketplaceOAuthRequest,
  MarketplaceOAuthStart,
  MarketplaceOAuthStatus,
  MarketplacePlugin,
  MarketplaceState,
} from './types.ts'

export type * from './types.ts'
export { parseMarketplaceCatalog } from './catalog.ts'

/** Stable Cordis service name. */
export const name = 'trusted-marketplace'

const DEFAULT_BASE_URL = 'https://github.com/'
const DEFAULT_REPOSITORY = 'shamcleren/dsh-plugins'
const DEFAULT_REF = 'main'
const DEFAULT_CATALOG_PATH = 'marketplace.json'
const DEFAULT_OAUTH_ACCESS_TOKEN_REF = 'GONGFENG_OAUTH_ACCESS_TOKEN'
const DEFAULT_OAUTH_REFRESH_TOKEN_REF = 'GONGFENG_OAUTH_REFRESH_TOKEN'
const DEFAULT_MAX_ARTIFACT_BYTES = 50 * 1024 * 1024
const MAX_CATALOG_BYTES = 2 * 1024 * 1024
const OAUTH_CLIENT_ID_PATTERN = /^[A-Za-z0-9_-]{8,128}$/
const CALLBACK_TARGET = new URL(OAUTH_REDIRECT_URI)
const LOOPBACK_V4 = new Set(['127.0.0.1', '::ffff:127.0.0.1'])

/** Marketplace source and installer policy. */
export interface Config {
  /** Repository host base URL (defaults to public GitHub). */
  baseUrl?: string
  /** Optional explicit self-hosted GitLab / enterprise Git OAuth origin. */
  gitlabBaseUrl?: string
  /** Legacy alias for gitlabBaseUrl retained for backwards-compatible configuration reading. */
  gongfengBaseUrl?: string
  /** Single trusted namespace/repository source. */
  repository?: string
  /** Branch, tag, or commit used for the catalog and artifacts. */
  ref?: string
  /** Catalog path inside the repository. */
  catalogPath?: string
  /** Public OAuth application id used for PKCE on a configured self-hosted GitLab origin. */
  oauthClientId?: string
  /** Credential reference containing the OAuth access token. */
  oauthAccessTokenRef?: string
  /** Credential reference containing the OAuth refresh token. */
  oauthRefreshTokenRef?: string
  /** Epoch milliseconds when the current OAuth access token expires. */
  oauthExpiresAt?: number
  /** Legacy setting retained for config import only; the active Host owns the target. */
  profile?: string
  /** Maximum decoded tarball bytes. */
  maxArtifactBytes?: number
}

interface ResolvedConfig {
  baseUrl: string
  gitlabBaseUrl?: string
  repository: string
  ref: string
  catalogPath: string
  oauthClientId?: string
  oauthAccessTokenRef: string
  oauthRefreshTokenRef: string
  oauthExpiresAt?: number
  maxArtifactBytes: number
}

const packageManifestSchema = wire.looseObject({
  name: wire.string(),
  version: wire.string(),
  dsh: wire.looseObject({
    bundle: wire.looseObject({ patch: wire.string().min(1) }),
  }),
})

function packageVersion(): string {
  const manifest = JSON.parse(readFileSync(createRequire(import.meta.url).resolve('@deepseek-ai/dsh/package.json'), 'utf8')) as { version?: unknown }
  if (typeof manifest.version !== 'string') throw new Error('marketplace package manifest has no version')
  return manifest.version
}

function nonEmpty(value: string | undefined): string | undefined {
  const trimmed = value?.trim()
  return trimmed === undefined || trimmed === '' ? undefined : trimmed
}

function resolveConfig(config: Config): ResolvedConfig {
  const maxArtifactBytes = config.maxArtifactBytes ?? DEFAULT_MAX_ARTIFACT_BYTES
  if (!Number.isSafeInteger(maxArtifactBytes) || maxArtifactBytes <= 0) {
    throw new TypeError('marketplace: maxArtifactBytes must be a positive safe integer')
  }
  const baseUrl = nonEmpty(config.baseUrl) ?? DEFAULT_BASE_URL
  const isGithubBase = new URL(baseUrl).origin === new URL(GITHUB_ORIGIN).origin
  const configuredGitlabOrigin = nonEmpty(config.gitlabBaseUrl)
    ?? nonEmpty(config.gongfengBaseUrl)
    ?? (isGithubBase ? undefined : baseUrl)
  const gitlabBaseUrl = configuredGitlabOrigin === undefined ? undefined : gitlabOrigin(configuredGitlabOrigin)
  const oauthClientId = nonEmpty(config.oauthClientId)
  return {
    baseUrl,
    ...(gitlabBaseUrl === undefined ? {} : { gitlabBaseUrl }),
    repository: config.repository ?? DEFAULT_REPOSITORY,
    ref: config.ref ?? DEFAULT_REF,
    catalogPath: config.catalogPath ?? DEFAULT_CATALOG_PATH,
    ...(oauthClientId === undefined ? {} : { oauthClientId }),
    oauthAccessTokenRef: config.oauthAccessTokenRef ?? DEFAULT_OAUTH_ACCESS_TOKEN_REF,
    oauthRefreshTokenRef: config.oauthRefreshTokenRef ?? DEFAULT_OAUTH_REFRESH_TOKEN_REF,
    ...(config.oauthExpiresAt === undefined ? {} : { oauthExpiresAt: config.oauthExpiresAt }),
    maxArtifactBytes,
  }
}

function validateSource(baseUrl: string, repository: string, ref: string, trustedOrigin: string | undefined): void {
  parseRepositoryUrl(new URL(repository, baseUrl).href, trustedOrigin)
  if (ref.trim() === '' || /[\u0000-\u001f]/u.test(ref)) throw new Error('marketplace ref is invalid')
}

async function optionalFile(path: string): Promise<Buffer | undefined> {
  try {
    return await readFile(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

/** Remote Marketplace service backed by public GitHub or a configured self-hosted GitLab origin. */
export class MarketplaceService extends Service {
  static inject = ['credentials', 'webServer', 'profileContext', 'pluginManager']
  static Config = z.object({
    baseUrl: z.string().default(DEFAULT_BASE_URL),
    gitlabBaseUrl: z.string(),
    gongfengBaseUrl: z.string(),
    repository: z.string().default(DEFAULT_REPOSITORY),
    ref: z.string().default(DEFAULT_REF),
    catalogPath: z.string().default(DEFAULT_CATALOG_PATH),
    oauthClientId: z.string(),
    oauthAccessTokenRef: z.string().default(DEFAULT_OAUTH_ACCESS_TOKEN_REF),
    oauthRefreshTokenRef: z.string().default(DEFAULT_OAUTH_REFRESH_TOKEN_REF),
    oauthExpiresAt: z.number().step(1).min(0),
    profile: z.string(),
    maxArtifactBytes: z.number().step(1).min(1).default(DEFAULT_MAX_ARTIFACT_BYTES),
  }).volatile()

  private readonly entry: Config | Volatile<Config>
  private current: () => ResolvedConfig
  private settings: SettingsForms | undefined
  private mutationTail: Promise<void> = Promise.resolve()
  private readonly oauth: GongfengOAuthController
  private readonly callbackListener: OAuthCallbackListener

  constructor(ctx: Context, config: Config | Volatile<Config> = {}) {
    super(ctx, 'trustedMarketplace')
    this.entry = config
    this.current = () => resolveConfig(('get' in this.entry) ? structuredClone(this.entry.get()) : this.entry)
    this.oauth = new GongfengOAuthController(ctx.credentials, async (oauthExpiresAt) => {
      const scope = this.settings
      if (scope === undefined) throw new Error('marketplace settings are unavailable')
      await scope.update(name, { oauthExpiresAt })
    })
    this.callbackListener = new OAuthCallbackListener((req, res) => this.handleOAuthCallback(req, res))
    ctx.effect(() => async () => { this.oauth.dispose(); await this.callbackListener.dispose() }, 'marketplace: OAuth lifetime')
    ctx.inject(['settings'], (settingsCtx) => {
      this.settings = settingsCtx.settings
      settingsCtx.effect(() => () => { this.settings = undefined })
    })
    ctx.effect(() => ctx.webServer.register({
      kind: 'exact',
      path: CALLBACK_TARGET.pathname,
      handler: async (req, res) => {
        if (req.headers.host !== CALLBACK_TARGET.host || !LOOPBACK_V4.has(req.socket?.remoteAddress ?? '')) {
          res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' })
          res.end('forbidden')
          return
        }
        await this.handleOAuthCallback(req, res)
      },
    }), 'marketplace: OAuth callback')
  }

  private async handleOAuthCallback(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    if (req.method !== 'GET') {
      res.writeHead(405, { 'content-type': 'text/plain; charset=utf-8' })
      res.end('method not allowed')
      return false
    }
    try {
      await this.oauth.callback(new URL(req.url ?? '/', OAUTH_REDIRECT_URI))
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' })
      res.end('<!doctype html><meta charset="utf-8"><title>DeepSeek Harness</title><p>Authorization complete. You can close this page and return to DeepSeek Harness.</p><p>授权已完成，可以关闭此页面并返回 DeepSeek Harness。</p>')
      return true
    } catch {
      res.writeHead(400, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' })
      res.end('<!doctype html><meta charset="utf-8"><title>DeepSeek Harness</title><p>Authorization failed. Close this page and try again in DeepSeek Harness.</p><p>授权失败。请关闭此页面并在 DeepSeek Harness 中重试。</p>')
      return false
    }
  }

  /**
   * Read safe source, credential, native bridge, and installed-package state.
   * @returns Browser-safe Marketplace state without credential values.
   */
  async state(): Promise<MarketplaceState> {
    const config = this.current()
    const oauthCredential = await this.ctx.credentials.describe(credentialRef(config.oauthAccessTokenRef))
    const repositoryUrl = new URL(config.repository, config.baseUrl).href
    return {
      baseUrl: config.baseUrl,
      ...(config.gitlabBaseUrl === undefined ? {} : {
        gitlabBaseUrl: config.gitlabBaseUrl,
        gongfengBaseUrl: config.gitlabBaseUrl,
      }),
      repository: config.repository,
      ref: config.ref,
      repositoryUrl,
      host: parseRepositoryUrl(repositoryUrl, config.gitlabBaseUrl).host,
      oauthConfigured: oauthCredential.configured,
      oauthClientConfigured: config.oauthClientId !== undefined && OAUTH_CLIENT_ID_PATTERN.test(config.oauthClientId),
      nativeRestartAvailable: process.env.DSH_NATIVE_APP === '1',
      installed: await this.installed(),
    }
  }

  /**
   * Start a self-hosted GitLab OAuth authorization using PKCE and the 127.0.0.1 loopback callback.
   * @param request Repository address selected by the user.
   * @returns Authorization URL and polling identity.
   */
  async beginOAuth(request: MarketplaceOAuthRequest): Promise<MarketplaceOAuthStart> {
    const current = this.current()
    const source = parseRepositoryUrl(request.repositoryUrl, current.gitlabBaseUrl)
    if (source.host !== 'gongfeng') throw new Error('A public GitHub repository connects without OAuth')
    const oauth = this.oauthConfig({ ...current, baseUrl: source.baseUrl })
    const webServerOwnsLoopbackCallback =
      this.ctx.webServer.port === Number(CALLBACK_TARGET.port)
      && (this.ctx.webServer.host === '127.0.0.1' || this.ctx.webServer.host === '0.0.0.0')
    if (!webServerOwnsLoopbackCallback) await this.callbackListener.start()
    return this.oauth.begin(oauth)
  }

  /**
   * Poll one self-hosted GitLab OAuth authorization.
   * @param flowId Identity returned from {@link beginOAuth}.
   * @returns Current flow status without authorization secrets.
   */
  oauthStatus(flowId: string): Promise<MarketplaceOAuthStatus> {
    return Promise.resolve(this.oauth.status(flowId))
  }

  /** Save one authorized repository, resolving its default branch without listing unrelated projects. */
  async configure(request: MarketplaceConfigureRequest): Promise<MarketplaceState> {
    const current = this.current()
    const source = parseRepositoryUrl(request.repositoryUrl, current.gitlabBaseUrl)
    const scope = this.settings
    if (scope === undefined) throw new Error('marketplace settings are unavailable')
    if (source.host === 'github') {
      const project = await githubRepository(source.repository, current.catalogPath)
      await scope.update(name, {
        baseUrl: source.baseUrl,
        ...(current.gitlabBaseUrl === undefined ? {} : { gitlabBaseUrl: current.gitlabBaseUrl }),
        repository: source.repository,
        ref: project.defaultBranch,
      })
      return await this.state()
    }
    const project = await this.oauth.repository(this.oauthConfig({ ...current, baseUrl: source.baseUrl }), source.repository)
    if (!project.defaultBranch) throw new Error('The repository has no default branch')
    await scope.update(name, { baseUrl: source.baseUrl, repository: source.repository, ref: project.defaultBranch })
    return await this.state()
  }

  /**
   * Read the validated local Catalog cache, fetching it only on a cache miss.
   * @returns Compatible and incompatible entries from the current cached or remote Catalog.
   */
  async catalog(): Promise<MarketplaceCatalogView> {
    const config = this.current()
    validateSource(config.baseUrl, config.repository, config.ref, config.gitlabBaseUrl)
    const cacheRequest = await this.catalogCacheRequest(config)
    return await readMarketplaceCatalogCache(cacheRequest)
      ?? await this.fetchCatalog(config, cacheRequest)
  }

  /**
   * Fetch the configured Catalog from its trusted source and atomically refresh the local cache.
   * @returns Compatible and incompatible entries from the refreshed Catalog.
   */
  async refreshCatalog(): Promise<MarketplaceCatalogView> {
    const config = this.current()
    validateSource(config.baseUrl, config.repository, config.ref, config.gitlabBaseUrl)
    return await this.fetchCatalog(config, await this.catalogCacheRequest(config))
  }

  /**
   * Install one compatible Catalog package into the configured profile.
   * @param packageName Exact package identity present in the current Catalog.
   * @returns Mutation identity and restart requirement.
   */
  async add(packageName: string): Promise<MarketplaceMutationResult> {
    return await this.serializeMutation(async () => {
      const catalog = await this.catalog()
      const plugin = catalog.plugins.find(entry => entry.packageName === packageName)
      if (plugin === undefined) throw new Error(`marketplace package "${packageName}" is not in the catalog`)
      if (!plugin.compatible) throw new Error(`marketplace package "${packageName}" is incompatible with this DSH version`)
      // The public Host manager refuses replacement with HMR. Keep installed
      // packages intact; the offline dhp transaction owns their upgrades.
      if (Object.hasOwn(readProfileManifest('dsh', this.ctx.profileContext.dir).dependencies ?? {}, packageName)) {
        throw new Error('marketplace-update-offline')
      }
      const artifact = await this.cacheArtifact(this.current(), plugin)
      const installed = await this.ctx.pluginManager.installBundle(packageName + '@file:' + artifact)
      this.requireApplied(installed)
      let restartRequired = installed.application === 'restart-required'
      if (plugin.placement === 'before-web-app' && await this.placeBeforeWebApp(packageName)) {
        const activated = await this.ctx.pluginManager.setBundleEnabled(packageName, true)
        this.requireApplied(activated)
        restartRequired ||= activated.application === 'restart-required'
      }
      return { packageName, restartRequired }
    })
  }

  /**
   * Remove a direct dependency owned by the active profile, including delisted packages.
   * @param packageName Exact installed package identity.
   * @returns Mutation identity and restart requirement.
   */
  async deletePackage(packageName: string): Promise<MarketplaceMutationResult> {
    return await this.serializeMutation(async () => {
      if (!(await this.installed()).some(entry => entry.packageName === packageName)) {
        throw new Error('Package is not installed in the active profile')
      }
      const result = await this.ctx.pluginManager.removeBundle(packageName)
      this.requireApplied(result)
      return { packageName, restartRequired: result.application === 'restart-required' }
    })
  }

  private async repositoryFile(config: ResolvedConfig, path: string, maxBytes: number): Promise<Buffer> {
    const source = parseRepositoryUrl(new URL(config.repository, config.baseUrl).href, config.gitlabBaseUrl)
    if (source.host === 'github') return githubFile(source.repository, path, config.ref, maxBytes)
    const oauth = this.oauthConfig(config)
    const pointer = parseRepositoryFilePointer(await this.oauth.repositoryFile({
      config: oauth, repository: config.repository, path, ref: config.ref,
      maxBytes: Math.ceil(maxBytes * 1.5) + 1024 * 1024,
    }), maxBytes)
    const bytes = await this.oauth.repositoryRawFile({
      config: oauth, repository: config.repository, commitId: pointer.commitId, path, maxBytes,
    })
    if (pointer.size !== undefined && pointer.size !== bytes.length) {
      throw new Error('marketplace raw blob size does not match repository metadata')
    }
    return bytes
  }

  private async catalogCacheRequest(config: ResolvedConfig): Promise<MarketplaceCatalogCacheRequest> {
    const installed = (await this.installed()).sort((a, b) => a.packageName.localeCompare(b.packageName))
    return {
      home: resolveDshHome(),
      baseUrl: config.baseUrl,
      repository: config.repository,
      ref: config.ref,
      catalogPath: config.catalogPath,
      dshVersion: packageVersion(),
      profileState: JSON.stringify([this.ctx.profileContext.dir, installed]),
      maxArtifactBytes: config.maxArtifactBytes,
      maxCatalogBytes: MAX_CATALOG_BYTES,
    }
  }

  private async fetchCatalog(
    config: ResolvedConfig,
    cacheRequest: MarketplaceCatalogCacheRequest,
  ): Promise<MarketplaceCatalogView> {
    const bytes = await this.repositoryFile(config, config.catalogPath, MAX_CATALOG_BYTES)
    return await writeMarketplaceCatalogCache(cacheRequest, bytes.toString('utf8'))
  }

  private oauthConfig(config: ResolvedConfig): GongfengOAuthConfig {
    if (config.gitlabBaseUrl === undefined) {
      throw new MarketplaceError('source-untrusted', 'Configure gitlabBaseUrl before connecting to a self-hosted GitLab origin')
    }
    if (config.oauthClientId === undefined || !OAUTH_CLIENT_ID_PATTERN.test(config.oauthClientId)) {
      throw new MarketplaceError('oauth-unconfigured', 'Configure oauthClientId for the self-hosted GitLab origin before connecting')
    }
    return {
      baseUrl: config.baseUrl,
      trustedOrigin: config.gitlabBaseUrl,
      clientId: config.oauthClientId,
      redirectUri: OAUTH_REDIRECT_URI,
      accessTokenRef: config.oauthAccessTokenRef,
      refreshTokenRef: config.oauthRefreshTokenRef,
      ...(config.oauthExpiresAt === undefined ? {} : { expiresAt: config.oauthExpiresAt }),
    }
  }

  private async cacheArtifact(config: ResolvedConfig, plugin: MarketplacePlugin): Promise<string> {
    const cache = join(resolveDshHome(), 'plugin-cache')
    const destination = join(cache, `${plugin.artifact.sha256}.tgz`)
    const existing = await optionalFile(destination)
    if (existing !== undefined && this.matchesArtifact(existing, plugin)) return destination
    const source = parseRepositoryUrl(new URL(config.repository, config.baseUrl).href, config.gitlabBaseUrl)
    const bytes = source.host === 'github' && plugin.artifact.url !== undefined
      ? await githubReleaseAsset(source.repository, plugin.artifact.url, config.maxArtifactBytes)
      : plugin.artifact.path !== undefined
        ? await this.repositoryFile(config, plugin.artifact.path, config.maxArtifactBytes)
        : (() => { throw new Error(`marketplace artifact for "${plugin.id}" is unavailable for this source`) })()
    if (!this.matchesArtifact(bytes, plugin)) throw new Error(`marketplace artifact verification failed for "${plugin.id}"`)
    await this.verifyPackageManifest(bytes, plugin, cache)
    await mkdir(cache, { recursive: true, mode: 0o700 })
    const pending = `${destination}.${String(process.pid)}.pending`
    await writeFile(pending, bytes, { mode: 0o600 })
    await rename(pending, destination)
    return destination
  }

  private matchesArtifact(bytes: Buffer, plugin: MarketplacePlugin): boolean {
    return bytes.length === plugin.artifact.size
      && createHash('sha256').update(bytes).digest('hex') === plugin.artifact.sha256
  }

  private async verifyPackageManifest(bytes: Buffer, plugin: MarketplacePlugin, cache: string): Promise<void> {
    await mkdir(cache, { recursive: true, mode: 0o700 })
    const temporary = join(cache, `.inspect-${String(process.pid)}-${plugin.id}.tgz`)
    await writeFile(temporary, bytes, { mode: 0o600 })
    try {
      const result = await runCommand('/usr/bin/tar', ['-xOf', temporary, 'package/package.json'], process.env, 1024 * 1024)
      const manifest = packageManifestSchema.parse(JSON.parse(result.stdout.toString('utf8')))
      if (manifest.name !== plugin.packageName || manifest.version !== plugin.version) {
        throw new Error(`marketplace artifact manifest does not match catalog entry "${plugin.id}"`)
      }
    } finally {
      await rm(temporary, { force: true })
    }
  }

  private async installed(): Promise<InstalledMarketplacePlugin[]> {
    const profile = this.ctx.profileContext
    const inventory = readProfilePlugins({ binName: 'dsh', profileDir: profile.dir, installAnchor: profile.installAnchor })
    return inventory.dependencies.map(item => ({
      packageName: item.name,
      specifier: inventory.manifest.dependencies?.[item.name] ?? item.version,
      version: item.version,
    }))
  }

  private requireApplied(result: ChangeResult): void {
    if (result.error || !['applied', 'restart-required'].includes(result.application)) {
      throw new Error('Plugin operation ' + result.application + ': ' + (result.error?.diagnostic ?? result.error?.code ?? result.stage))
    }
  }

  /** The public manifest writer preserves other metadata; use the manager's same file lock. */
  private async placeBeforeWebApp(packageName: string): Promise<boolean> {
    const dir = this.ctx.profileContext.dir
    return await withFileLock(join(dir, 'package.json'), async () => {
      const manifest = readProfileManifest('dsh', dir)
      const bundles = [...(manifest.dsh?.profile?.bundles ?? [])]
      const current = bundles.indexOf(packageName), anchor = bundles.indexOf('@deepseek-ai/dsh-web-app')
      if (current < 0 || anchor < 0) throw new Error('Installed bundle or Web application layer is missing from the active profile')
      if (current < anchor) return false
      bundles.splice(current, 1)
      bundles.splice(anchor, 0, packageName)
      writeProfileBundles(dir, manifest, bundles)
      return true
    }, { waitMs: 30000 })
  }

  private async serializeMutation<T>(operation: () => Promise<T>): Promise<T> {
    const previous = this.mutationTail
    let release: () => void = () => undefined
    this.mutationTail = new Promise<void>((resolve) => { release = resolve })
    await previous
    try {
      return await operation()
    } finally {
      release()
    }
  }
}

export default MarketplaceService
