import assert from 'node:assert/strict'
import { lstat, mkdir, mkdtemp, readFile, readdir, readlink, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { backupLegacySettings, legacyPresetPatch, checkCredentials, verifyProfilePeers, homeProfileNeedsUpdate, homeProfileUpdates, lockDshHome, prepareHomeProfile, publishHomeProfile, recoverHomeProfile, discardHomeProfile, stabilizeProfileLock } from '../home-compatibility.mjs'
import { releaseInfo } from '../bootstrap.mjs'
import { fakeInstall } from './installer-fixture.mjs'
const repo = fileURLToPath(new URL('../../', import.meta.url)), runtime = join(repo, 'runtime')

test('legacy settings backup is private, repeatable and preserves the previous imported document', async t => {
  const { home } = await fixture(t)
  const current = 'desktop-pet:\n  petSize: 120\n', previous = 'desktop-pet:\n  petSize: 112\n'
  await writeFile(join(home, 'settings.yaml'), current)
  await writeFile(join(home, 'settings.yaml.imported'), previous)
  const options = { home, runtime, log() {} }
  await backupLegacySettings(options)
  const folder = join(home, '.dhp-backups'), files = await readdir(folder)
  assert.equal(files.length, 2)
  const snapshots = await Promise.all(files.map(async file => {
    const path = join(folder, file), info = await stat(path)
    if (process.platform !== 'win32') assert.equal(info.mode & 0o777, 0o600)
    return [await readFile(path, 'utf8'), info.mtimeMs]
  }))
  assert.deepEqual(snapshots.map(value => value[0]).sort(), [current, previous].sort())
  await backupLegacySettings(options)
  assert.deepEqual(await readdir(folder), files)
  for (const [index, file] of files.entries()) assert.equal((await stat(join(folder, file))).mtimeMs, snapshots[index][1])
  assert.equal(await readFile(join(home, 'settings.yaml'), 'utf8'), current)
  assert.equal(await readFile(join(home, 'settings.yaml.imported'), 'utf8'), previous)
})

test('invalid legacy settings stop the upgrade without moving or changing the file', async t => {
  const { home } = await fixture(t), path = join(home, 'settings.yaml'), text = 'invalid: [\n'
  await writeFile(path, text)
  await assert.rejects(backupLegacySettings({ home, runtime }), /settings.yaml is invalid/)
  assert.equal(await readFile(path, 'utf8'), text)
})

test('preset namespace migration stages the selection, preserves JS tags and respects an existing new selection', async t => {
  const { home } = await fixture(t), profile = join(home, 'profiles/web')
  await mkdir(profile, { recursive: true })
  const settings = 'agent-presets:\n  default: dsh-security-audit\n'
  const patch = '- id: fixture\n  disabled: !!js "!process.env.FIXTURE"\n'
  await writeFile(join(home, 'settings.yaml'), settings)
  await writeFile(join(profile, 'cordis.patch.yml'), patch)
  const next = await legacyPresetPatch({ home, profile, runtime })
  assert.match(next, /selectedDefault: dsh-security-audit/)
  assert.match(next, /default: dsh-security-audit/)
  assert.match(next, /!!js/)
  assert.equal(await readFile(join(profile, 'cordis.patch.yml'), 'utf8'), patch)
  assert.equal(await readFile(join(home, 'settings.yaml'), 'utf8'), settings)
  await writeFile(join(profile, 'cordis.patch.yml'), next)
  assert.equal(await legacyPresetPatch({ home, profile, runtime }), undefined)
  await writeFile(join(profile, 'cordis.patch.yml'), '- id: agent-preset-registry\n  config:\n    default: custom-fallback\n')
  const retained = await legacyPresetPatch({ home, profile, runtime })
  assert.match(retained, /default: custom-fallback/)
  assert.match(retained, /selectedDefault: dsh-security-audit/)
})

test('staged lockfiles preserve local package identity and integrity after moving', async t => {
  const { root } = await fixture(t), profile = join(root, 'stage/profile'), target = join(root, 'source with spaces')
  await mkdir(profile, { recursive: true })
  const path = join(profile, 'pnpm-lock.yaml')
  await writeFile(path, `lockfileVersion: '9.0'\nimporters:\n  .:\n    dependencies:\n      source:\n        specifier: link:${target}\n        version: link:../../source with spaces\n      bundle:\n        specifier: file:${root}/bundle.tgz\n        version: file:../../bundle.tgz\npackages:\n  bundle@file:../../bundle.tgz:\n    resolution: {integrity: sha512-fixture, tarball: file:../../bundle.tgz}\nsnapshots:\n  bundle@file:../../bundle.tgz: {}\n`)
  await stabilizeProfileLock(profile, runtime)
  const text = await readFile(path, 'utf8')
  assert.ok(!text.includes('file:../') && !text.includes('link:../'))
  const value = createRequire(join(runtime, 'package.json'))('yaml').parse(text)
  assert.equal(value.importers['.'].dependencies.source.version, 'link:' + target)
  const bundle = 'file:' + root + '/bundle.tgz'
  assert.equal(value.importers['.'].dependencies.bundle.version, bundle)
  assert.deepEqual(value.packages['bundle@' + bundle].resolution, { integrity: 'sha512-fixture', tarball: bundle })
  assert.deepEqual(value.snapshots['bundle@' + bundle], {})
})
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-compat-')), home = join(root, 'home')
  await mkdir(home)
  t.after(() => rm(root, { recursive: true, force: true }))
  return { root, home }
}

test('a missing replacement catalog entry cannot retire installed IM packages', async t => {
  const f = await fixture(t), profile = join(f.home, 'profiles/web'), candidate = join(f.root, 'candidate')
  await mkdir(profile, { recursive: true }); await mkdir(candidate)
  const path = join(profile, 'package.json'), original = JSON.stringify({ dependencies: { '@shamcleren/dsh-wechat': '0.7.1' } })
  await writeFile(path, original); await writeFile(join(candidate, 'marketplace.json'), JSON.stringify({ plugins: [] }))
  await assert.rejects(homeProfileNeedsUpdate({ home: f.home, repo: candidate, release: { dshVersion: '0.2.1-rc.5' } }), /Missing catalog replacement/)
  assert.equal(await readFile(path, 'utf8'), original)
})

test('engine-only third-party plugins must support the selected runtime before staging', async t => {
  const { home } = await fixture(t), profile = join(home, 'profiles/web')
  await mkdir(join(profile, 'node_modules/third-party'), { recursive: true })
  await writeFile(join(profile, 'package.json'), JSON.stringify({ dependencies: { 'third-party': '1.0.0' } }))
  const path = join(profile, 'node_modules/third-party/package.json')
  for (const engine of ['0.1.7-rc.2', 42, 'invalid']) {
    await writeFile(path, JSON.stringify({ engines: { dsh: engine } }))
    await assert.rejects(verifyProfilePeers(profile, runtime), /third-party: engines.dsh requires/)
  }
  const version = JSON.parse(await readFile(join(runtime, 'package.json'))).dependencies['@deepseek-ai/dsh']
  await writeFile(path, JSON.stringify({ engines: { dsh: version } }))
  await verifyProfilePeers(profile, runtime)
})

test('profile recovery cleanup is repeatable after its staging directory has been removed', async t => {
  const { root, home } = await fixture(t)
  await mkdir(join(home, 'profiles/web'), { recursive: true })
  await writeFile(join(home, 'profiles/web/keep'), 'user profile')
  await writeFile(join(home, '.dhp-profile-update.json'), JSON.stringify({
    owner: 'dhp-profile-update-v1', root, runtimeDigest: 'old', stageName: '.dhp-web-123abc', existed: false, cleanupReady: true,
  }))
  await recoverHomeProfile({ root, home, ready: false })
  await recoverHomeProfile({ root, home, ready: false })
  assert.equal(await readFile(join(home, 'profiles/web/keep'), 'utf8'), 'user profile')
})

test('the official provider reads existing versioned grants and refs without rewriting them', async t => {
  const { home } = await fixture(t)
  const contents = 'version: 1\nrecords:\n  llm-fixture/test:\n    kind: grant\n    payload: {refresh: fixture-only}\nrefs:\n  COMPAT_FIXTURE_KEY: fixture-ref\n'
  const path = join(home, '.credentials.yaml'); await writeFile(path, contents, { mode: 0o600 })
  await checkCredentials({ home, runtime, log() {} })
  const { Context } = await import('../../runtime/node_modules/@deepseek-ai/cordis/lib/index.js')
  const { default: LocalCredentials } = await import('../../runtime/node_modules/@deepseek-ai/dsh-credentials-local/lib/index.js')
  const { credentialRef, credentialKey } = await import('../../runtime/node_modules/@deepseek-ai/dsh-credentials/lib/index.js')
  const ctx = new Context()
  try {
    await ctx.plugin(LocalCredentials, { dshHome: home, watch: false })
    assert.equal((await ctx.credentials.resolve(credentialRef('COMPAT_FIXTURE_KEY'))).value, 'fixture-ref')
    assert.deepEqual(await ctx.credentials.readRecord(credentialKey('llm-fixture', 'test')), { kind: 'grant', payload: { refresh: 'fixture-only' } })
    assert.equal(await readFile(path, 'utf8'), contents)
  } finally { await ctx.fiber.dispose() }
})

test('old flat credentials are backed up once before the official provider migrates them', async t => {
  const { home } = await fixture(t), path = join(home, '.credentials.yaml')
  const contents = '# saved credential\nCOMPAT_FIXTURE_KEY: fixture-only\n'
  await writeFile(path, contents, { mode: 0o600 })
  const logs = []
  for (let i = 0; i < 2; i++) await checkCredentials({ home, runtime, log: value => logs.push(value) })
  const backups = await readdir(join(home, '.dhp-backups'))
  assert.equal(backups.length, 1)
  assert.equal(await readFile(join(home, '.dhp-backups', backups[0]), 'utf8'), contents)
  assert.equal((await stat(join(home, '.dhp-backups', backups[0]))).mode & 0o777, 0o600)
  assert.equal(logs.join().includes('fixture-only'), false)
  assert.equal(await readFile(path, 'utf8'), contents)
  const { Context } = await import('../../runtime/node_modules/@deepseek-ai/cordis/lib/index.js')
  const { default: LocalCredentials } = await import('../../runtime/node_modules/@deepseek-ai/dsh-credentials-local/lib/index.js')
  const ctx = new Context()
  try {
    await ctx.plugin(LocalCredentials, { dshHome: home, watch: false })
    assert.match(await readFile(path, 'utf8'), /^version: 1\n/m)
    assert.equal(await readFile(join(home, '.dhp-backups', backups[0]), 'utf8'), contents)
  } finally { await ctx.fiber.dispose() }
})

for (const contents of ['version: 9\nrecords: {}\n', 'version: 1\nrefs: {TOKEN: [must-not-print]}\n']) test('unsupported credentials fail without conversion or secret logging: ' + contents.slice(0, 10), async t => {
  const { home } = await fixture(t), path = join(home, '.credentials.yaml'); await writeFile(path, contents, { mode: 0o600 })
  await assert.rejects(checkCredentials({ home, runtime, log() {} }), error => /left unchanged/.test(error.message) && !error.message.includes('must-not-print'))
  assert.equal(await readFile(path, 'utf8'), contents)
  assert.deepEqual(await readdir(home), ['.credentials.yaml'])
})

test('shared homes serialize installers and do not follow a credential symlink', async t => {
  const { home, root } = await fixture(t), unlock = await lockDshHome(home)
  await assert.rejects(lockDshHome(home), /Another installer/)
  await unlock()
  await writeFile(join(root, 'outside'), 'COMPAT_FIXTURE_KEY: fixture\n')
  await symlink(join(root, 'outside'), join(home, '.credentials.yaml'))
  await assert.rejects(checkCredentials({ home, runtime }), /regular file/)
})

async function upgrade(t, prepare = async () => {}) {
  const f = await fixture(t), profile = join(f.home, 'profiles/web'), catalog = JSON.parse(await readFile(join(repo, 'marketplace.json')))
  const entry = catalog.plugins.find(item => item.id === 'im')
  await mkdir(join(profile, 'node_modules', entry.package), { recursive: true })
  await writeFile(join(profile, 'node_modules', entry.package, 'package.json'), JSON.stringify({ name: entry.package, version: '0.1.0', peerDependencies: { '@deepseek-ai/dsh-session': '0.1.0-rc.8' } }))
  const original = JSON.stringify({ name: 'existing-profile', dependencies: { [entry.package]: '0.1.0' }, dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', entry.package, '@deepseek-ai/dsh-web-app'] } } })
  await writeFile(join(profile, 'package.json'), original)
  await writeFile(join(profile, 'cordis.yml'), '- id: user-owned\n  disabled: true\n')
  await mkdir(join(profile, '.plugin-manager/logs'), { recursive: true })
  await writeFile(join(profile, '.plugin-manager/logs/previous.log'), 'previous operation\n')
  await prepare(profile, f)
  const release = await releaseInfo(repo)
  const transaction = await prepareHomeProfile({ ...f, repo, runtime, release, nodeExecutable: process.execPath, env: { PATH: process.env.PATH }, execute: fakeInstall, log() {} })
  return { ...f, profile, original, transaction, release, entry }
}

test('compatible local plugins publish together and retain the old profile and user patch', async t => {
  const f = await upgrade(t)
  assert.equal(await readFile(join(f.profile, 'package.json'), 'utf8'), f.original)
  await publishHomeProfile(f.transaction)
  await recoverHomeProfile({ ...f, runtimeDigest: f.release.runtimeDigest, ready: true })
  assert.equal(JSON.parse(await readFile(join(f.profile, 'node_modules', f.entry.package, 'package.json'))).version, f.entry.version)
  assert.equal(await readFile(join(f.profile, 'cordis.yml'), 'utf8'), '- id: user-owned\n  disabled: true\n')
  assert.equal(await readFile(join(f.profile, '.plugin-manager/logs/previous.log'), 'utf8'), 'previous operation\n')
  const backups = await readdir(join(f.home, '.dhp-backups'))
  assert.equal(await readFile(join(f.home, '.dhp-backups', backups[0], 'package.json'), 'utf8'), f.original)
})

test('legacy official module links survive profile publication and backup without following targets', async t => {
  const relative = '.dsh-module-fallback/node_modules/example'
  const f = await upgrade(t, async (profile, fixture) => {
    await mkdir(dirname(join(profile, relative)), { recursive: true })
    await symlink(join(fixture.root, 'absent-package'), join(profile, relative))
  })
  await publishHomeProfile(f.transaction)
  await recoverHomeProfile({ ...f, runtimeDigest: f.release.runtimeDigest, ready: true })
  const [backup] = await readdir(join(f.home, '.dhp-backups'))
  for (const profile of [f.profile, join(f.home, '.dhp-backups', backup)]) {
    assert.equal(await readlink(join(profile, relative)), join(f.root, 'absent-package'))
  }
})

test('legacy module link edits during staging prevent profile replacement', async t => {
  const relative = '.dsh-module-fallback/node_modules/example'
  const f = await upgrade(t, async profile => {
    await mkdir(dirname(join(profile, relative)), { recursive: true })
    await symlink('/missing/original', join(profile, relative))
  })
  await rm(join(f.profile, relative))
  await symlink('/missing/changed', join(f.profile, relative))
  await assert.rejects(publishHomeProfile(f.transaction), /changed during installation/)
  await discardHomeProfile(f.transaction)
  assert.equal(await readlink(join(f.profile, relative)), '/missing/changed')
})

test('external source links keep their meaning after staging and publication', async t => {
  const f = await upgrade(t, async (profile, fixture) => {
    const source = join(fixture.root, 'source')
    await mkdir(source)
    await writeFile(join(source, 'package.json'), JSON.stringify({ name: 'source-plugin', version: '1.0.0' }))
    const path = join(profile, 'package.json'), manifest = JSON.parse(await readFile(path))
    manifest.dependencies['source-plugin'] = 'link:' + source
    await writeFile(path, JSON.stringify(manifest))
    await symlink(relative(join(profile, 'node_modules'), source), join(profile, 'node_modules/source-plugin'))
  })
  const originalLink = await readlink(join(f.profile, 'node_modules/source-plugin'))
  await publishHomeProfile(f.transaction)
  await recoverHomeProfile({ ...f, runtimeDigest: f.release.runtimeDigest, ready: true })
  assert.equal(await readlink(join(f.profile, 'node_modules/source-plugin')), join(f.root, 'source'))
  assert.equal(JSON.parse(await readFile(join(f.profile, 'node_modules/source-plugin/package.json'))).version, '1.0.0')
  const [backup] = await readdir(join(f.home, '.dhp-backups'))
  assert.equal(await readlink(join(f.home, '.dhp-backups', backup, 'node_modules/source-plugin')), originalLink)
})

test('repository source links are replaced by the catalog release even at the same version', async t => {
  const f = await fixture(t), profile = join(f.home, 'profiles/web'), catalog = JSON.parse(await readFile(join(repo, 'marketplace.json')))
  const entry = catalog.plugins.find(item => item.id === 'im')
  const source = join(repo, 'plugins/im')
  const sourceManifest = await readFile(join(source, 'package.json'))
  await mkdir(join(profile, 'node_modules/@shamcleren'), { recursive: true })
  await symlink(source, join(profile, 'node_modules', entry.package))
  await writeFile(join(profile, 'package.json'), JSON.stringify({ dependencies: { [entry.package]: 'link:' + source }, dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', entry.package, '@deepseek-ai/dsh-web-app'] } } }))
  const release = await releaseInfo(repo)
  assert.equal(await homeProfileNeedsUpdate({ home: f.home, repo, release, runtime }), true)
  const transaction = await prepareHomeProfile({ ...f, repo, runtime, release, nodeExecutable: process.execPath, env: { PATH: process.env.PATH }, execute: fakeInstall, log() {} })
  await publishHomeProfile(transaction)
  await recoverHomeProfile({ ...f, runtimeDigest: release.runtimeDigest, ready: true })
  const next = JSON.parse(await readFile(join(profile, 'package.json')))
  assert.match(next.dependencies[entry.package], new RegExp(entry.artifact.sha256 + '\\.tgz$'))
  assert.equal((await lstat(join(profile, 'node_modules', entry.package))).isSymbolicLink(), false)
  assert.deepEqual(await readFile(join(source, 'package.json')), sourceManifest)
  assert.equal(await homeProfileNeedsUpdate({ home: f.home, repo, release, runtime }), false)
})

test('catalog update upgrades older plugins and keeps newer installed releases', async t => {
  const f = await fixture(t)
  const profile = join(f.home, 'profiles/web')
  const catalog = JSON.parse(await readFile(join(repo, 'marketplace.json')))
  const versions = { im: '0.0.1', 'wecom-tools': '9.0.0-rc.1' }
  const dependencies = {}
  for (const [id, version] of Object.entries(versions)) {
    const entry = catalog.plugins.find(entry => entry.id === id)
    const installed = join(profile, 'node_modules', entry.package)
    await mkdir(installed, { recursive: true })
    await writeFile(join(installed, 'package.json'), JSON.stringify({ name: entry.package, version }))
    dependencies[entry.package] = version
  }
  await writeFile(join(profile, 'package.json'), JSON.stringify({ dependencies }))
  const release = await releaseInfo(repo)
  const updates = await homeProfileUpdates({ home: f.home, repo, release, runtime })
  assert.deepEqual(updates.map(({ id, current }) => [id, current]), [['im', '0.0.1']])
})

test('interrupted runtime publication restores the previous compatible profile', async t => {
  const f = await upgrade(t)
  await publishHomeProfile(f.transaction)
  await recoverHomeProfile({ ...f, runtimeDigest: 'old-runtime', ready: true })
  assert.equal(await readFile(join(f.profile, 'package.json'), 'utf8'), f.original)
  assert.equal(JSON.parse(await readFile(join(f.profile, 'node_modules', f.entry.package, 'package.json'))).version, '0.1.0')
})

test('edits during staging are rejected and not overwritten by cleanup', async t => {
  const f = await upgrade(t)
  await writeFile(join(f.profile, 'cordis.yml'), 'user edited this during install\n')
  await assert.rejects(publishHomeProfile(f.transaction), /changed during installation/)
  await discardHomeProfile(f.transaction)
  assert.equal(await readFile(join(f.profile, 'cordis.yml'), 'utf8'), 'user edited this during install\n')
})

for (const committed of [false, true]) test('same-runtime profile recovery checks the transaction identity: ' + committed, async t => {
  const f = await upgrade(t)
  f.transaction.updateId = '.update-fixture'
  await publishHomeProfile(f.transaction)
  await recoverHomeProfile({ ...f, runtimeDigest: f.release.runtimeDigest, profileUpdateId: committed ? '.update-fixture' : '.update-previous', ready: true })
  const current = JSON.parse(await readFile(join(f.profile, 'node_modules', f.entry.package, 'package.json')))
  assert.equal(current.version, committed ? f.entry.version : '0.1.0')
})

test('retired plugins are removed through the staged official CLI while unknown packages and data remain', async t => {
  const f = await fixture(t), profile = join(f.home, 'profiles/web')
  const retired = '@shamcleren/dsh-codex-controller', retained = '@example/private-plugin'
  await mkdir(join(profile, 'node_modules', retained), { recursive: true })
  await writeFile(join(profile, 'node_modules', retained, 'package.json'), JSON.stringify({ name: retained, version: '1.0.0' }))
  await writeFile(join(profile, 'package.json'), JSON.stringify({ dependencies: { [retired]: 'file:/previous.tgz', [retained]: '1.0.0' }, dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', retired, '@deepseek-ai/dsh-web-app', retained] } } }))
  const patch = '- id: retained-settings\n  config:\n    value: keep\n'
  await writeFile(join(profile, 'cordis.patch.yml'), patch)
  const release = await releaseInfo(repo)
  assert.equal(await homeProfileNeedsUpdate({ home: f.home, repo, release, runtime }), true)
  const calls = []
  const transaction = await prepareHomeProfile({ ...f, repo, runtime, release, nodeExecutable: process.execPath, env: { PATH: process.env.PATH },
    execute: async (...args) => { calls.push(args[1]); await fakeInstall(...args) }, log() {} })
  assert.ok(calls.some(args => args.includes('remove') && args.includes(retired)))
  assert.ok(JSON.parse(await readFile(join(profile, 'package.json'))).dependencies[retired], 'live profile stays intact before publication')
  await publishHomeProfile(transaction)
  await recoverHomeProfile({ ...f, runtimeDigest: release.runtimeDigest, ready: true })
  const manifest = JSON.parse(await readFile(join(profile, 'package.json')))
  assert.equal(manifest.dependencies[retired], undefined)
  assert.equal(manifest.dependencies[retained], '1.0.0')
  assert.equal(await readFile(join(profile, 'cordis.patch.yml'), 'utf8'), patch)
  assert.equal(await homeProfileNeedsUpdate({ home: f.home, repo, release, runtime }), false)
})

test('legacy preset migration composes with IM replacement instead of restoring the original patch', async t => {
  const f = await fixture(t), profile = join(f.home, 'profiles/web'), legacy = '@shamcleren/dsh-wechat'
  await mkdir(profile, { recursive: true })
  await writeFile(join(profile, 'package.json'), JSON.stringify({ dependencies: { [legacy]: '0.7.1' }, dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', legacy, '@deepseek-ai/dsh-web-app'] } } }))
  await writeFile(join(f.home, 'settings.yaml'), 'agent-presets:\n  default: standard\n')
  await writeFile(join(profile, 'cordis.patch.yml'), "- id: wechat\n  name: '@shamcleren/dsh-wechat'\n  config:\n    enabled: false\n    agentPreset: minimal\n")
  const release = await releaseInfo(repo)
  const transaction = await prepareHomeProfile({ ...f, repo, runtime, release, nodeExecutable: process.execPath, env: { PATH: process.env.PATH }, execute: fakeInstall, log() {} })
  await publishHomeProfile(transaction)
  await recoverHomeProfile({ ...f, runtimeDigest: release.runtimeDigest, ready: true })
  const rows = createRequire(join(runtime, 'package.json'))('yaml').parse(await readFile(join(profile, 'cordis.patch.yml'), 'utf8'))
  assert.equal(rows.find(row => row.id === 'agent-preset-registry').config.selectedDefault, 'standard')
  assert.deepEqual(rows.find(row => row.id === 'wechat'), { id: 'wechat', config: { enabled: false, agentPreset: 'minimal', connectionEnabled: true } })
  const manifest = JSON.parse(await readFile(join(profile, 'package.json')))
  assert.equal(manifest.dependencies[legacy], undefined)
  assert.ok(manifest.dependencies['@shamcleren/dsh-im'])
})
