import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import test from 'node:test'
import { captureLegacyLiveWeb, applyLegacyLiveWeb } from '../live-web-migration.mjs'

const repo = fileURLToPath(new URL('../../', import.meta.url)), runtime = join(repo, 'runtime')
const yaml = createRequire(join(runtime, 'package.json'))('yaml')
const legacyPkg = '@shamcleren/dsh-saas-browser-workspace'
async function fixture(t) { const path = await mkdtemp(join(tmpdir(), 'dhp-live-web-migration-')); t.after(() => rm(path, { recursive: true, force: true })); return path }

test('Live Web replacement migrates saas-browser-workspace and saas-browser-runtime overrides cleanly', async t => {
  const profile = await fixture(t), patch = join(profile, 'cordis.patch.yml')
  await writeFile(patch, `- id: saas-browser-runtime
  config:
    enabled: true
    channel: chrome
    headless: true
- id: saas-browser-workspace
  name: '@shamcleren/dsh-saas-browser-workspace'
  config:
    sitesFile: /private/sites.json
    executionStateDir: /private/state
- id: unrelated
  config:
    keep: true
`)
  const captured = await captureLegacyLiveWeb(profile, { dependencies: { [legacyPkg]: '0.8.1' } }, runtime)
  assert.equal(captured.length, 2)
  await applyLegacyLiveWeb(profile, captured, runtime)
  const result = yaml.parse(await readFile(patch, 'utf8'))
  assert.equal(result.some(row => row.id === 'saas-browser-workspace' || row.id === 'saas-browser-runtime'), false)
  assert.deepEqual(result.find(row => row.id === 'unrelated'), { id: 'unrelated', config: { keep: true } })
  assert.deepEqual(result.find(row => row.id === 'live-web'), { id: 'live-web', config: { sitesFile: '/private/sites.json', executionStateDir: '/private/state' } })
  assert.deepEqual(result.find(row => row.id === 'live-web-browser'), { id: 'live-web-browser', config: { enabled: true, channel: 'chrome', headless: true } })
  const once = await readFile(patch, 'utf8')
  await applyLegacyLiveWeb(profile, captured, runtime)
  assert.equal(await readFile(patch, 'utf8'), once)
})

test('Live Web migration skips profiles without legacy package and rejects ambiguous or symlink patches', async t => {
  const profile = await fixture(t), patch = join(profile, 'cordis.patch.yml')
  assert.deepEqual(await captureLegacyLiveWeb(profile, { dependencies: {} }, runtime), [])
  await writeFile(patch, '- id: saas-browser-workspace\n- id: saas-browser-workspace\n')
  await assert.rejects(captureLegacyLiveWeb(profile, { dependencies: { [legacyPkg]: '0.8.1' } }, runtime), /Ambiguous/)
  await rm(patch); await writeFile(join(profile, 'unknown.yml'), '[]\n'); await symlink('unknown.yml', patch)
  await assert.rejects(captureLegacyLiveWeb(profile, { dependencies: { [legacyPkg]: '0.8.1' } }, runtime), /regular profile patch/)
})
