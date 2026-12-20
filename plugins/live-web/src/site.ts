import { createHash, randomUUID } from 'node:crypto'
import { chmod, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import { z } from 'zod'

const Selector = z.string().min(1).max(300)
const Label = z.string().trim().min(1).max(100)
export const SiteId = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/)

export const ExecutionRule = z.object({
  mode: z.enum(['debug', 'use']),
  origin: z.string().url(),
  paths: z.array(z.string().regex(/^\/(?!\/)[^?#]*$/)).min(1).max(10),
  scope: Selector,
  input: Selector,
  submit: Selector,
  output: Selector,
  busy: Selector,
  error: Selector,
  labels: z.array(Label).max(10).default([]),
}).strict()
export type ExecutionRule = z.infer<typeof ExecutionRule>

export const Site = z.object({
  id: SiteId.optional(),
  name: z.string().trim().min(1).max(100),
  url: z.string().url().max(2000),
  allowedOrigins: z.array(z.string().url()).min(1).max(20),
  blockedHosts: z.array(z.string().regex(/^[a-z0-9.-]+$/)).max(50).default([]),
  loginPaths: z.array(z.string().regex(/^\/(?!\/)[^?#]*$/).max(300)).max(20).default([]),
  navigationPaths: z.array(z.string().regex(/^\/(?!\/)[^?#]*$/).max(300)).max(20).default([]),
  navigationQueryKeys: z.array(z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,50}$/)).max(20).default([]),
  approvalPaths: z.array(z.string().regex(/^\/(?!\/)[^?#]*$/).max(300)).max(20).default([]),
  readOnlyLabels: z.array(Label).max(50).default([]),
  promptHint: z.string().trim().max(2000).optional(),
  execution: z.array(ExecutionRule).max(2).default([]),
  selectors: z.object({
    search: Selector, results: Selector, card: Selector, name: Selector, type: Selector,
    version: Selector, tags: Selector, description: Selector,
  }).strict().default({ search: ':not(*)', results: ':not(*)', card: ':not(*)', name: ':not(*)', type: ':not(*)', version: ':not(*)', tags: ':not(*)', description: ':not(*)' }),
  emptyText: z.string().min(1).max(100).default('No results'),
  screenshotMasks: z.array(Selector).max(20).default([]),
}).strict().superRefine((site, ctx) => {
  const url = new URL(site.url)
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) ctx.addIssue({ code: 'custom', message: 'Use a credential-free entry URL without query or fragment' })
  if (url.protocol === 'http:' && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) ctx.addIssue({ code: 'custom', message: 'HTTP is restricted to local fixtures' })
  for (const origin of site.allowedOrigins) {
    const parsed = new URL(origin)
    if (parsed.origin !== origin || !['https:', 'http:'].includes(parsed.protocol) || parsed.username || parsed.password) ctx.addIssue({ code: 'custom', message: 'Expected an exact HTTP(S) origin' })
  }
  if (!isAllowed(site, site.url)) ctx.addIssue({ code: 'custom', message: 'Entry URL is not allowed' })
  if (new Set(site.execution.map(rule => rule.mode)).size !== site.execution.length) ctx.addIssue({ code: 'custom', message: 'Execution modes must be unique' })
  for (const rule of site.execution) if (new URL(rule.origin).origin !== rule.origin || !isAllowed(site, rule.origin)) ctx.addIssue({ code: 'custom', message: 'Execution origin must be explicitly allowed' })
})
export type Site = z.infer<typeof Site>

export const SitesDocument = z.object({
  version: z.literal(1).default(1),
  defaultSiteId: SiteId.optional(),
  sites: z.array(Site).max(50),
}).strict()
export type SitesDocument = z.infer<typeof SitesDocument>

export interface ManagedSite {
  id: string
  source: 'config' | 'user' | 'session'
  site: Site
  entryUrl?: string
}

const BLOCKED_METADATA_HOSTS = new Set(['169.254.169.254', 'metadata.google.internal', '100.100.100.200'])
export function isLocalHost(hostname: string): boolean {
  return ['127.0.0.1', 'localhost', '[::1]', '::1'].includes(hostname.toLowerCase())
}
export function isBlockedMetadataHost(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/\.$/, '')
  return BLOCKED_METADATA_HOSTS.has(normalized) || normalized.endsWith('.metadata.google.internal')
}
function isBlockedHost(hostname: string, blockedHosts: readonly string[]): boolean {
  const normalized = hostname.toLowerCase().replace(/\.$/, '')
  return isBlockedMetadataHost(normalized)
    || blockedHosts.some(host => normalized === host || normalized.endsWith(`.${host}`))
}

export function createSessionSite(rawUrl: string, name?: string): ManagedSite {
  if (!rawUrl || rawUrl.length > 2000) throw new Error('invalid-site')
  let parsed: URL
  try { parsed = new URL(rawUrl) } catch { throw new Error('invalid-site') }
  if (!['https:', 'http:'].includes(parsed.protocol) || parsed.username || parsed.password) throw new Error('invalid-site')
  if (parsed.protocol === 'http:' && !isLocalHost(parsed.hostname)) throw new Error('invalid-site')
  if (isBlockedMetadataHost(parsed.hostname)) throw new Error('navigation-not-allowed')
  // Preserve SPA hash routes (e.g. #/event-center) in entryUrl while stripping bare fragment anchors.
  if (parsed.hash && !parsed.hash.startsWith('#/')) parsed.hash = ''
  const baseUrl = `${parsed.origin}${parsed.pathname}`
  const label = (name?.trim() || parsed.host).slice(0, 100)
  const id = `session-${createHash('sha256').update(parsed.origin).digest('hex').slice(0, 10)}`
  const site = Site.parse({
    id,
    name: label,
    url: baseUrl,
    allowedOrigins: [parsed.origin],
  })
  return { id, source: 'session', site, entryUrl: parsed.href }
}

export function deriveSiteId(site: Pick<Site, 'id' | 'name' | 'url'>): string {
  if (site.id) return site.id
  const slug = site.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
  const hash = createHash('sha256').update(site.url + '\0' + site.name).digest('hex').slice(0, 8)
  return slug ? `${slug}-${hash}` : `site-${hash}`
}

export function defaultSitesPath(): string {
  return dshHomePath('live-web', 'sites.json')
}

export function legacySitesPath(): string {
  return dshHomePath('saas-browser-workspace', 'sites.json')
}

export function createRequestPolicy(site: Pick<Site, 'allowedOrigins' | 'blockedHosts'>) {
  const permits = (value: string): boolean => {
    try {
      const url = new URL(value)
      return !url.username && !url.password && site.allowedOrigins.includes(url.origin)
        && !site.blockedHosts.some(host => url.hostname === host || url.hostname.endsWith(`.${host}`))
    } catch { return false }
  }
  const upgrade = (value: string): string | undefined => {
    try {
      const url = new URL(value)
      if (url.protocol !== 'http:' || permits(value)) return
      url.protocol = 'https:'
      if (permits(url.href)) return url.href
    } catch { /* Invalid URLs are denied by permits(). */ }
  }
  return { permits, upgrade }
}
export function createSessionRequestPolicy(site: Pick<Site, 'allowedOrigins' | 'blockedHosts'>) {
  const permitsHttp = site.allowedOrigins.some(origin => {
    try { const parsed = new URL(origin); return parsed.protocol === 'http:' && isLocalHost(parsed.hostname) } catch { return false }
  })
  const permits = (value: string): boolean => {
    try {
      const url = new URL(value)
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return false
      if (isBlockedHost(url.hostname, site.blockedHosts)) return false
      if (url.protocol === 'http:') return isLocalHost(url.hostname) && (permitsHttp || site.allowedOrigins.includes(url.origin))
      return true
    } catch { return false }
  }
  const upgrade = (value: string): string | undefined => {
    try {
      const url = new URL(value)
      if (url.protocol !== 'http:' || permits(value) || url.username || url.password) return
      if (isLocalHost(url.hostname) || isBlockedHost(url.hostname, site.blockedHosts)) return
      url.protocol = 'https:'
      if (permits(url.href)) return url.href
    } catch { /* Invalid URLs are denied by permits(). */ }
  }
  return { permitsDocument: permits, permitsSubresource: permits, upgrade }
}
export function isAllowed(site: Pick<Site, 'allowedOrigins' | 'blockedHosts'>, value: string): boolean {
  return createRequestPolicy(site).permits(value)
}
export function navigationUrl(site: Site, value?: string, options?: { sessionMode?: boolean; entryUrl?: string }): string {
  if (!value) return options?.entryUrl ?? site.url
  const url = new URL(value)
  if (options?.sessionMode) {
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('navigation-not-allowed')
    if (url.hash && !url.hash.startsWith('#/')) throw new Error('navigation-not-allowed')
    if (url.protocol === 'http:' && !isLocalHost(url.hostname)) throw new Error('navigation-not-allowed')
    if (isBlockedHost(url.hostname, site.blockedHosts)) throw new Error('navigation-not-allowed')
    if (url.origin !== new URL(site.url).origin) throw new Error('navigation-not-allowed')
    return url.href
  }
  if (!isAllowed(site, value) || url.origin !== new URL(site.url).origin || url.hash
    || ![new URL(site.url).pathname, ...site.navigationPaths].includes(url.pathname)
    || [...url.searchParams.keys()].some(key => !site.navigationQueryKeys.includes(key))) throw new Error('navigation-not-allowed')
  return url.href
}
export function allowsApproval(site: Site, value: string): boolean {
  const url = new URL(value)
  return url.origin === new URL(site.url).origin && site.approvalPaths.includes(url.pathname) && isAllowed(site, value)
}

export async function loadSite(path: string): Promise<Site> {
  const bytes = await readFile(path)
  if (bytes.length > 32_768) throw new Error('Site configuration exceeds 32 KiB')
  return Site.parse(JSON.parse(bytes.toString('utf8')))
}

export async function loadSitesFile(path: string, optional = false): Promise<SitesDocument> {
  let bytes: Buffer
  try { bytes = await readFile(path) } catch (error) {
    if (optional && (error as NodeJS.ErrnoException).code === 'ENOENT') return { version: 1, sites: [] }
    throw error
  }
  if (bytes.length > 262_144) throw new Error('Sites configuration exceeds 256 KiB')
  const raw = JSON.parse(bytes.toString('utf8')) as unknown
  const doc = Array.isArray(raw) ? SitesDocument.parse({ version: 1, sites: raw }) : SitesDocument.parse(raw)
  const seen = new Set<string>()
  for (const site of doc.sites) {
    const id = deriveSiteId(site)
    if (seen.has(id)) throw new Error('duplicate-site-id')
    seen.add(id)
  }
  return doc
}

export async function saveSitesFile(path: string, doc: SitesDocument): Promise<void> {
  const validated = SitesDocument.parse(doc)
  const seen = new Set<string>()
  for (const site of validated.sites) {
    const id = deriveSiteId(site)
    if (seen.has(id)) throw new Error('duplicate-site-id')
    seen.add(id)
  }
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const temporary = path + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temporary, JSON.stringify(validated, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
    await chmod(temporary, 0o600)
    await rename(temporary, path)
  } finally {
    await unlink(temporary).catch(error => { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error })
  }
}

export interface SiteRegistryOptions {
  siteFile?: string | undefined
  sitesFile?: string | undefined
  sites?: unknown[] | undefined
  userSitesFile?: string | undefined
}

/** Merges read-only configured sites with user-managed persisted sites under DSH_HOME. */
export class SiteRegistry {
  private lane: Promise<unknown> = Promise.resolve()
  private constructor(
    private readonly configSites: ManagedSite[],
    private readonly configDefaultSiteId: string | undefined,
    private userDoc: SitesDocument,
    readonly userSitesPath: string,
  ) {}

  static async open(options: SiteRegistryOptions = {}): Promise<SiteRegistry> {
    const userSitesPath = resolve(options.userSitesFile ?? defaultSitesPath())
    const configSites: ManagedSite[] = []
    const configIds = new Set<string>()
    let configDefaultSiteId: string | undefined
    const pushConfig = (site: Site) => {
      const id = deriveSiteId(site)
      if (configIds.has(id)) throw new Error('duplicate-site-id')
      configIds.add(id)
      configSites.push({ id, source: 'config', site: { ...site, id } })
    }
    if (options.siteFile) pushConfig(await loadSite(options.siteFile))
    if (options.sitesFile && resolve(options.sitesFile) !== userSitesPath) {
      const doc = await loadSitesFile(options.sitesFile)
      for (const site of doc.sites) pushConfig(site)
      if (doc.defaultSiteId) configDefaultSiteId = doc.defaultSiteId
    }
    if (options.sites) {
      for (const raw of options.sites) pushConfig(Site.parse(raw))
    }
    let userDoc: SitesDocument
    try {
      userDoc = await loadSitesFile(userSitesPath, false)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      if (!options.userSitesFile) {
        userDoc = await loadSitesFile(legacySitesPath(), true)
      } else {
        userDoc = { version: 1, sites: [] }
      }
    }
    return new SiteRegistry(configSites, configDefaultSiteId, userDoc, userSitesPath)
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.lane.then(fn)
    this.lane = next.catch(() => {})
    return next
  }

  private userEntries(): ManagedSite[] {
    const configIds = new Set(this.configSites.map(entry => entry.id))
    return this.userDoc.sites
      .map(site => ({ id: deriveSiteId(site), source: 'user' as const, site: { ...site, id: deriveSiteId(site) } }))
      .filter(entry => !configIds.has(entry.id))
  }

  list(): ManagedSite[] {
    return structuredClone([...this.configSites, ...this.userEntries()])
  }

  get(id: string): ManagedSite | undefined {
    return this.list().find(entry => entry.id === id)
  }

  defaultSite(): ManagedSite | undefined {
    const all = this.list()
    if (!all.length) return undefined
    if (this.userDoc.defaultSiteId) {
      const preferred = all.find(entry => entry.id === this.userDoc.defaultSiteId)
      if (preferred) return preferred
    }
    if (this.configDefaultSiteId) {
      const preferred = all.find(entry => entry.id === this.configDefaultSiteId)
      if (preferred) return preferred
    }
    return all[0]
  }

  resolve(ref?: string): ManagedSite | undefined {
    if (!ref) return this.defaultSite()
    const all = this.list()
    const byId = all.find(entry => entry.id === ref)
    if (byId) return byId
    const byName = all.find(entry => entry.site.name === ref)
    if (byName) return byName
    const lower = ref.toLowerCase()
    const ci = all.filter(entry => entry.site.name.toLowerCase() === lower)
    return ci.length === 1 ? ci[0] : undefined
  }

  saveUserSite(raw: unknown, options: { previousId?: string; setDefault?: boolean } = {}): Promise<ManagedSite> {
    return this.serial(async () => {
      const parsed = Site.parse(raw)
      const id = deriveSiteId(parsed)
      const stored: Site = { ...parsed, id }
      if (this.configSites.some(entry => entry.id === id)) throw new Error('config-site-readonly')
      const sites = structuredClone(this.userDoc.sites)
      let defaultSiteId = this.userDoc.defaultSiteId
      if (options.previousId) {
        if (this.configSites.some(entry => entry.id === options.previousId)) throw new Error('config-site-readonly')
        const index = sites.findIndex(site => deriveSiteId(site) === options.previousId)
        if (index === -1) throw new Error('unknown-site')
        if (id !== options.previousId && sites.some(site => deriveSiteId(site) === id)) throw new Error('duplicate-site-id')
        sites[index] = stored
        if (defaultSiteId === options.previousId) defaultSiteId = id
      } else {
        if (sites.some(site => deriveSiteId(site) === id)) throw new Error('duplicate-site-id')
        if (sites.length >= 50) throw new Error('site-limit')
        sites.push(stored)
      }
      if (options.setDefault) defaultSiteId = id
      const nextDoc: SitesDocument = { version: 1, sites, ...(defaultSiteId ? { defaultSiteId } : {}) }
      await saveSitesFile(this.userSitesPath, nextDoc)
      this.userDoc = nextDoc
      return { id, source: 'user', site: structuredClone(stored) }
    })
  }

  deleteUserSite(id: string): Promise<void> {
    return this.serial(async () => {
      if (this.configSites.some(entry => entry.id === id)) throw new Error('config-site-readonly')
      const index = this.userDoc.sites.findIndex(site => deriveSiteId(site) === id)
      if (index === -1) throw new Error('unknown-site')
      const sites = structuredClone(this.userDoc.sites)
      sites.splice(index, 1)
      const defaultSiteId = this.userDoc.defaultSiteId === id ? undefined : this.userDoc.defaultSiteId
      const nextDoc: SitesDocument = { version: 1, sites, ...(defaultSiteId ? { defaultSiteId } : {}) }
      await saveSitesFile(this.userSitesPath, nextDoc)
      this.userDoc = nextDoc
    })
  }

  setDefaultSite(id: string): Promise<ManagedSite> {
    return this.serial(async () => {
      const target = this.get(id)
      if (!target) throw new Error('unknown-site')
      const nextDoc: SitesDocument = { version: 1, sites: structuredClone(this.userDoc.sites), defaultSiteId: target.id }
      await saveSitesFile(this.userSitesPath, nextDoc)
      this.userDoc = nextDoc
      return target
    })
  }
}
