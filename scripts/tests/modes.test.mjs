import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { runDhp } from '../dhp.mjs'
import { readModes } from '../modes.mjs'

const repository = fileURLToPath(new URL('../../', import.meta.url))

test('workbench compositions reference only published catalog plugins and can be listed without an installation', async () => {
  const modes = await readModes()
  assert.deepEqual(modes.map(mode => mode.id), [
    'remote-development',
    'devsecops-workbench',
    'research-briefing',
    'enterprise-ops',
  ])
  const lines = []
  assert.equal(await runDhp(['mode', 'list'], { log: line => lines.push(line) }), 0)
  assert.match(lines.join('\n'), /远程开发工作台/)
  assert.match(lines.join('\n'), /安全审计闭环工作台/)
  assert.match(lines.join('\n'), /资料简报工作台/)
  assert.match(lines.join('\n'), /企业协同与 SaaS 代理工作台/)
})

test('mode plans describe preparation and never initialize the requested directory', async () => {
  const lines = []
  assert.equal(await runDhp(['--dir', '/nonexistent/dhp-mode-fixture', 'mode', 'plan', 'research-briefing'], { log: line => lines.push(line) }), 0)
  assert.match(lines.join('\n'), /dhp plugin install web-search/)
  assert.match(lines.join('\n'), /Plan only/)
  await assert.rejects(runDhp(['mode', 'plan', 'unknown'], { log() {} }), /Unknown workbench mode/)
})

test('mode apply supports --dry-run and installs only missing plugins', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'dhp-mode-apply-'))
  t.after(() => rm(scratch, { recursive: true, force: true }))
  const directory = join(scratch, 'inst'), dshHome = join(scratch, 'home'), profile = join(dshHome, 'profiles/web')
  const catalog = JSON.parse(await readFile(join(repository, 'marketplace.json'), 'utf8'))
  const webSearch = catalog.plugins.find(p => p.id === 'web-search')
  const im = catalog.plugins.find(p => p.id === 'im')
  await mkdir(join(directory, 'bin'), { recursive: true })
  await mkdir(join(directory, 'runtime/node_modules/@deepseek-ai/dsh'), { recursive: true })
  await mkdir(profile, { recursive: true })
  await writeFile(join(directory, 'bootstrap-state.json'), JSON.stringify({
    owner: 'shamcleren/dsh-plugin/bootstrap-v1', schemaVersion: 2, status: 'ready', dshHome,
  }))
  await writeFile(join(directory, 'runtime/node_modules/@deepseek-ai/dsh/package.json'), JSON.stringify({ version: webSearch.dshVersion }))
  await writeFile(join(directory, 'bin/dsh'), '#!/bin/sh\nexit 0\n', { mode: 0o700 })
  await writeFile(join(profile, 'package.json'), JSON.stringify({
    dependencies: { [im.package]: im.version },
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', im.package, '@deepseek-ai/dsh-web-app'] } },
  }))
  const calls = [], logs = []
  const execute = async (command, args) => {
    calls.push({ command, args })
    if (args.includes('add')) {
      const manifest = JSON.parse(await readFile(join(profile, 'package.json'), 'utf8'))
      manifest.dependencies[webSearch.package] = webSearch.version
      manifest.dsh.profile.bundles.push(webSearch.package)
      await writeFile(join(profile, 'package.json'), JSON.stringify(manifest))
    }
  }
  assert.equal(await runDhp(['--dir=' + directory, 'mode', 'apply', 'research-briefing', '--dry-run'], {
    repo: repository, execute, log: line => logs.push(line),
  }), 0)
  assert.equal(calls.length, 0)
  assert.match(logs.join('\n'), /\[ok\] im/)
  assert.match(logs.join('\n'), /\[plan\] web-search/)

  logs.length = 0
  assert.equal(await runDhp(['--dir=' + directory, 'mode', 'apply', 'research-briefing'], {
    repo: repository, execute, log: line => logs.push(line),
  }), 0)
  assert.equal(calls.length, 1)
  assert.ok(calls[0].args.includes('add'))
  assert.match(logs.join('\n'), /Installed mode plugins: web-search/)
  const manifest = JSON.parse(await readFile(join(profile, 'package.json'), 'utf8'))
  assert.ok(manifest.dependencies[webSearch.package])
})
