import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { Site, SiteRegistry, defaultSitesPath, deriveSiteId, legacySitesPath, loadSitesFile } from '../src/site.ts'

let directory, previousDshHome

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'live-web-site-registry-'))
  previousDshHome = process.env.DSH_HOME
  process.env.DSH_HOME = join(directory, 'dsh-home')
})

afterEach(async () => {
  if (previousDshHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousDshHome
  await rm(directory, { recursive: true, force: true })
})

const portalA = {
  id: 'jira-ops',
  name: 'Jira Ops',
  url: 'https://jira.example.test/projects',
  allowedOrigins: ['https://jira.example.test', 'https://sso.example.test'],
  loginPaths: ['/login'],
  readOnlyLabels: ['View Issue', 'Board'],
  promptHint: 'Filter open P1 issues first.',
}

const portalB = {
  id: 'gitlab-ci',
  name: 'GitLab CI',
  url: 'https://gitlab.example.test/pipelines',
  allowedOrigins: ['https://gitlab.example.test'],
  readOnlyLabels: ['Inspect Pipeline'],
  promptHint: 'Check failed stages before re-running.',
}

it('validates readOnlyLabels, promptHint, execution labels, and preserves single-site backwards compatibility', () => {
  const minimal = Site.parse({
    name: 'Minimal Portal',
    url: 'https://portal.example.test/',
    allowedOrigins: ['https://portal.example.test'],
  })
  expect(minimal.readOnlyLabels).toEqual([])
  expect(minimal.promptHint).toBeUndefined()
  expect(minimal.selectors.search).toBe(':not(*)')

  const withExecution = Site.parse({
    ...portalA,
    execution: [{
      mode: 'use',
      origin: 'https://jira.example.test',
      paths: ['/console'],
      scope: '.console',
      input: 'textarea',
      submit: 'button.send',
      output: '.output',
      busy: '.busy',
      error: '.error',
      labels: ['Launch Console'],
    }],
  })
  expect(withExecution.readOnlyLabels).toEqual(['View Issue', 'Board'])
  expect(withExecution.promptHint).toBe('Filter open P1 issues first.')
  expect(withExecution.execution[0].labels).toEqual(['Launch Console'])

  expect(() => Site.parse({ name: 'Bad', url: 'http://remote.example.test/', allowedOrigins: ['http://remote.example.test'] })).toThrow()
  expect(() => Site.parse({ id: 'Invalid ID!', name: 'Bad', url: 'https://a.example.test/', allowedOrigins: ['https://a.example.test'] })).toThrow()
  expect(() => Site.parse({ name: 'Bad', url: 'https://a.example.test/', allowedOrigins: ['https://a.example.test'], readOnlyLabels: ['   '] })).toThrow()
})

it('loads multi-site configs from siteFile, sitesFile (array or document), and inline sites', async () => {
  const siteFile = join(directory, 'single.json')
  const sitesFile = join(directory, 'multi.json')
  await writeFile(siteFile, JSON.stringify(portalA))
  await writeFile(sitesFile, JSON.stringify({ version: 1, defaultSiteId: 'gitlab-ci', sites: [portalB] }))

  const registry = await SiteRegistry.open({
    siteFile,
    sitesFile,
    sites: [{ name: 'Status Page', url: 'https://status.example.test/', allowedOrigins: ['https://status.example.test'] }],
  })
  const list = registry.list()
  expect(list).toHaveLength(3)
  expect(list.map(entry => entry.site.name)).toEqual(['Jira Ops', 'GitLab CI', 'Status Page'])
  expect(list.every(entry => entry.source === 'config')).toBe(true)
  expect(registry.defaultSite().id).toBe('gitlab-ci')
  expect(registry.resolve('jira-ops').site.name).toBe('Jira Ops')
  expect(registry.resolve('Jira Ops').id).toBe('jira-ops')
  expect(registry.resolve('gitlab ci').id).toBe('gitlab-ci')
  expect(registry.resolve('nonexistent')).toBeUndefined()

  const arrayFile = join(directory, 'array.json')
  await writeFile(arrayFile, JSON.stringify([portalA, portalB]))
  const arrayDoc = await loadSitesFile(arrayFile)
  expect(arrayDoc.sites).toHaveLength(2)
})

it('persists user-managed sites under DSH_HOME/live-web/sites.json with 0600 permissions and atomic writes', async () => {
  const expectedPath = defaultSitesPath()
  expect(expectedPath).toBe(join(directory, 'dsh-home', 'live-web', 'sites.json'))

  const registry = await SiteRegistry.open()
  expect(registry.list()).toEqual([])
  expect(registry.defaultSite()).toBeUndefined()

  const createdA = await registry.saveUserSite(portalA, { setDefault: true })
  const createdB = await registry.saveUserSite({
    name: 'CRM Portal',
    url: 'https://crm.example.test/',
    allowedOrigins: ['https://crm.example.test'],
  })
  expect(createdA).toMatchObject({ id: 'jira-ops', source: 'user' })
  expect(createdB.id).toBe(deriveSiteId({ name: 'CRM Portal', url: 'https://crm.example.test/' }))

  const info = await stat(expectedPath)
  expect(info.mode & 0o777).toBe(0o600)
  const dirEntries = await readdir(join(directory, 'dsh-home', 'live-web'))
  expect(dirEntries).toEqual(['sites.json'])

  // Reload from disk and verify persistence + default selection.
  const reloaded = await SiteRegistry.open()
  expect(reloaded.list().map(entry => entry.id)).toEqual([createdA.id, createdB.id])
  expect(reloaded.defaultSite().id).toBe(createdA.id)

  // Update an existing user site and switch default.
  const updatedA = await reloaded.saveUserSite({ ...portalA, name: 'Jira Ops v2', promptHint: 'Updated hint.' }, { previousId: createdA.id })
  expect(updatedA.site.name).toBe('Jira Ops v2')
  await reloaded.setDefaultSite(createdB.id)
  expect(reloaded.defaultSite().id).toBe(createdB.id)

  // Reject duplicate site IDs.
  await expect(reloaded.saveUserSite(portalA)).rejects.toThrow('duplicate-site-id')

  // Delete a user site and verify default falls back cleanly.
  await reloaded.deleteUserSite(createdB.id)
  expect(reloaded.list().map(entry => entry.id)).toEqual([createdA.id])
  expect(reloaded.defaultSite().id).toBe(createdA.id)
})

it('protects config-sourced sites from mutation or deletion via user CRUD', async () => {
  const siteFile = join(directory, 'config-site.json')
  await writeFile(siteFile, JSON.stringify(portalA))
  const registry = await SiteRegistry.open({ siteFile })

  await expect(registry.saveUserSite(portalA)).rejects.toThrow('config-site-readonly')
  await expect(registry.saveUserSite(portalB, { previousId: 'jira-ops' })).rejects.toThrow('config-site-readonly')
  await expect(registry.deleteUserSite('jira-ops')).rejects.toThrow('config-site-readonly')

  // User can still add a separate site alongside the config site and make it default.
  const userSite = await registry.saveUserSite(portalB, { setDefault: true })
  expect(registry.list()).toHaveLength(2)
  expect(registry.defaultSite().id).toBe(userSite.id)
})

it('reads legacy DSH_HOME/saas-browser-workspace/sites.json on upgrade and writes subsequent edits to live-web', async () => {
  const legacyPath = legacySitesPath()
  await mkdir(join(directory, 'dsh-home', 'saas-browser-workspace'), { recursive: true })
  await writeFile(legacyPath, JSON.stringify({ version: 1, defaultSiteId: 'jira-ops', sites: [portalA] }))

  const registry = await SiteRegistry.open()
  expect(registry.list().map(entry => entry.id)).toEqual(['jira-ops'])
  expect(registry.defaultSite()?.id).toBe('jira-ops')

  await registry.saveUserSite(portalB)
  const migrated = await loadSitesFile(defaultSitesPath())
  expect(migrated.sites).toHaveLength(2)
  // Legacy file stays untouched for safe rollback.
  expect((await loadSitesFile(legacyPath)).sites).toHaveLength(1)
})
