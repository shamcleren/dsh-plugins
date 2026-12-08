import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, expect, it, vi } from 'vitest'
import * as plugin from '../src/index.js'
import type { GitHubWorkspaceService } from '../src/index.js'

const disposals: Array<() => Promise<void>> = []
const originalDshHome = process.env.DSH_HOME

afterEach(async () => {
  for (const dispose of disposals.splice(0).reverse()) await dispose()
  if (originalDshHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = originalDshHome
})

async function mountPlugin(host: string) {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'github-plugin-test-')))
  disposals.push(() => rm(home, { recursive: true, force: true }))
  process.env.DSH_HOME = home
  const ctx = new Context()
  disposals.push(() => ctx.fiber.dispose())
  const register = vi.fn(() => () => {})
  ctx.provide('connection', { admit: () => ({ rejection: 401 }) } as never)
  ctx.provide('webServer', { host, register } as never)
  ctx.provide('workspaceRegistry', { create: vi.fn(async () => ({ id: 'ws-1' })) } as never)
  await ctx.plugin(plugin)
  return { home, ctx, register }
}

it.each(['localhost', '::1', '0.0.0.0', '10.0.0.5'])('starts cleanly on non-127.0.0.1 host %s', async host => {
  const { ctx, register } = await mountPlugin(host)
  expect(register).toHaveBeenCalledTimes(1)
  expect(ctx.get('githubWorkspace')).toBeDefined()
  expect(await ctx.githubWorkspace.listManagedRepositories()).toEqual([])
})

it('provides ctx.githubWorkspace.listManagedRepositories() to other Cordis plugins and cleans up on unload', async () => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'github-plugin-test-')))
  disposals.push(() => rm(home, { recursive: true, force: true }))
  const root = join(home, 'github-workspace'), projectsDir = join(root, 'projects')
  const key = (name: string) => createHash('sha256').update(name.toLowerCase()).digest('hex').slice(0, 32)
  const repoA = join(projectsDir, key('org/repo-a'))
  const repoB = join(projectsDir, key('org/repo-b'))
  await mkdir(join(repoA, '.git'), { recursive: true })
  await mkdir(join(repoB, '.git'), { recursive: true })
  await writeFile(join(repoA, '.git', 'HEAD'), 'ref: refs/heads/main\n')
  await writeFile(join(repoB, '.git', 'HEAD'), 'ref: refs/heads/feature/scan\n')
  await writeFile(join(root, 'state.json'), JSON.stringify({
    owner: 'dsh-github-workspace/v1',
    projects: [
      { fullName: 'org/repo-a', path: repoA, workspaceId: 'ws-a', account: 'alice' },
      { fullName: 'org/repo-b', path: repoB, workspaceId: '', account: 'alice' },
      { fullName: 'legacy/repo', path: join(projectsDir, 'legacy'), workspaceId: 'ws-old', account: '', remoteUrl: 'https://git.example.invalid/legacy/repo.git' },
    ],
  }), { mode: 0o600 })

  process.env.DSH_HOME = home
  const ctx = new Context()
  disposals.push(() => ctx.fiber.dispose())
  ctx.provide('connection', { admit: () => ({ rejection: 401 }) } as never)
  ctx.provide('webServer', { host: '0.0.0.0', register: vi.fn(() => () => {}) } as never)
  ctx.provide('workspaceRegistry', { create: vi.fn(async () => ({ id: 'ws-1' })) } as never)
  await ctx.plugin(plugin)

  let injected: GitHubWorkspaceService | undefined
  await ctx.inject(['githubWorkspace'], scope => { injected = scope.githubWorkspace })
  expect(injected).toBeDefined()

  const list = await injected!.listManagedRepositories()
  expect(list).toEqual([
    { fullName: 'org/repo-a', localPath: repoA, workspaceId: 'ws-a', branch: 'main' },
    { fullName: 'org/repo-b', localPath: repoB, branch: 'feature/scan' },
  ])

  const handle = injected!
  await ctx.fiber.dispose()
  expect(ctx.get('githubWorkspace')).toBeUndefined()
  await expect(handle.listManagedRepositories()).rejects.toMatchObject({ code: 'stopped' })
})
