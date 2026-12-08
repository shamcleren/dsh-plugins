import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { runDhp } from '../dhp.mjs'
import { listOwnedProcesses } from '../installation.mjs'
import { executePlugin } from '../plugins.mjs'
import { controlService } from '../service.mjs'

const repository = fileURLToPath(new URL('../../', import.meta.url))

test('dhp help does not require an installation', async () => {
  const lines = []
  assert.equal(await runDhp(['help'], { log: line => lines.push(line) }), 0)
  const text = lines.join('\n')
  assert.match(text, /plugin exec/)
  assert.match(text, /plugin update --all/)
})

test('Make exposes only init and help, with daily commands documented as dhp', () => {
  const help = spawnSync('/usr/bin/make', ['help'], {
    cwd: repository, encoding: 'utf8', timeout: 5000,
  })
  assert.equal(help.status, 0, help.stderr)
  assert.match(help.stdout, /^ {2}dhp plugin install im$/m)
  const removed = spawnSync('/usr/bin/make', ['plugin-install'], {
    cwd: repository, encoding: 'utf8', timeout: 5000,
  })
  assert.notEqual(removed.status, 0)
})

test('official checkout update follows main and preserves local work', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'dhp-release-checkout-'))
  t.after(() => rm(scratch, { recursive: true, force: true }))
  const upstream = join(scratch, 'upstream'), local = join(scratch, 'local'), bin = join(scratch, 'bin')
  const realGit = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
  const git = (cwd, ...args) => execFileSync(realGit, ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  await mkdir(upstream)
  await mkdir(bin)
  git(upstream, 'init', '--initial-branch', 'main')
  for (const [key, value] of [['user.name', 'Fixture'], ['user.email', 'fixture@example.com'], ['commit.gpgsign', 'false']]) git(upstream, 'config', key, value)
  await writeFile(join(upstream, 'release.txt'), 'old')
  git(upstream, 'add', 'release.txt')
  git(upstream, 'commit', '-m', 'Old release')
  git(scratch, 'clone', upstream, local)
  await writeFile(join(upstream, 'release.txt'), 'new')
  git(upstream, 'commit', '-am', 'New release')
  // Only the origin identity is simulated. The rest of the workflow uses Git
  // against the disposable repository, so it never contacts a remote service.
  await writeFile(join(bin, 'git'), [
    '#!/bin/sh',
    'if [ "$3 $4 $5" = "remote get-url origin" ]; then printf "%s\n" "$FIXTURE_ORIGIN"; exit 0; fi',
    'exec "$FIXTURE_GIT" "$@"',
    '',
  ].join('\n'), { mode: 0o700 })
  const update = origin => spawnSync('/bin/sh', [join(repository, 'scripts/sync-release-checkout.sh'), local], {
    env: { ...process.env, PATH: bin + ':' + process.env.PATH, FIXTURE_GIT: realGit, FIXTURE_ORIGIN: origin },
    encoding: 'utf8',
  })
  const official = 'https://github.com/shamcleren/dsh-plugins.git'
  assert.equal(update('https://example.com/fork.git').status, 0)
  assert.equal(await readFile(join(local, 'release.txt'), 'utf8'), 'old')
  await writeFile(join(local, 'draft.txt'), 'save me')
  const dirty = update(official)
  assert.equal(dirty.status, 1, dirty.stderr)
  assert.match(dirty.stderr, /no local changes/)
  assert.equal(await readFile(join(local, 'draft.txt'), 'utf8'), 'save me')
  assert.equal(await readFile(join(local, 'release.txt'), 'utf8'), 'old')
  await rm(join(local, 'draft.txt'))
  git(local, 'switch', '--detach')
  assert.match(update(official).stderr, /on main/)
  git(local, 'switch', 'main')
  const advanced = update(official)
  assert.equal(advanced.status, 0, advanced.stderr)
  assert.equal(git(local, 'rev-parse', 'HEAD'), git(upstream, 'rev-parse', 'HEAD'))
  assert.equal(await readFile(join(local, 'release.txt'), 'utf8'), 'new')
  git(local, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', '-c', 'commit.gpgsign=false',
    'commit', '--allow-empty', '-m', 'Local commit')
  const localHead = git(local, 'rev-parse', 'HEAD')
  assert.match(update(official).stderr, /commits outside GitHub main/)
  assert.equal(git(local, 'rev-parse', 'HEAD'), localHead)
})

test('listOwnedProcesses ignores other directories and non-DSH commands', async () => {
  const root = '/tmp/dsh-owned'
  const processes = await listOwnedProcesses(root, {
    canonicalize: async () => root,
    inspect: async () => ({ stdout: [
      '  11 /tmp/other/runtime/node_modules/@deepseek-ai/dsh/lib/bin.js web',
      '  12 /tmp/dsh-owned/runtime/node_modules/@deepseek-ai/dsh/lib/bin.js web',
      '  13 /tmp/dsh-owned/DeepSeek Harness.app/Contents/MacOS/DeepSeekHarness',
      '  14 /usr/bin/node /tmp/dsh-owned/unrelated.js',
      '  15 /tmp/dsh-owned/DeepSeek Harness.app/Contents/MacOS/DeepSeekHarnessControl',
      '  16 /usr/bin/node /tmp/backup/tmp/dsh-owned/runtime/node_modules/@deepseek-ai/dsh/lib/bin.js web',
      '  17 /usr/bin/node /tmp/other/runtime/node_modules/@deepseek-ai/dsh/lib/bin.js --workspace /tmp/dsh-owned/project',
      '  18 /tmp/backup/tmp/dsh-owned/DeepSeek Harness.app/Contents/MacOS/DeepSeekHarness',
      '  19 /tmp/dsh-owned/node/bin/node /tmp/dsh-owned/runtime/node_modules/@deepseek-ai/dsh/lib/bin.js web',
    ].join('\n') }),
  })
  assert.deepEqual(processes.map(item => item.pid), [12, 13, 19])
})

async function installed(t, desktop = false) {
  const scratch = await mkdtemp(join(tmpdir(), 'dsh-dhp-test-'))
  t.after(() => rm(scratch, { recursive: true, force: true }))
  const directory = join(scratch, 'installation with spaces')
  const dshHome = join(scratch, 'home')
  await mkdir(join(directory, 'bin'), { recursive: true })
  await mkdir(join(dshHome, 'profiles/web'), { recursive: true })
  await writeFile(join(directory, 'bootstrap-state.json'), JSON.stringify({
    owner: 'shamcleren/dsh-plugin/bootstrap-v1', schemaVersion: 2, status: 'ready', dshHome, desktop,
  }))
  await writeFile(join(directory, 'bin/dsh'), '#!/bin/sh\nexit 0\n', { mode: 0o700 })
  if (desktop) {
    await mkdir(join(directory, 'DeepSeek Harness.app'), { recursive: true })
    await writeFile(join(directory, 'native-app.json'), JSON.stringify({
      app: 'DeepSeek Harness.app', servicePort: 3186, version: '0.2.9',
    }))
  }
  return { scratch, directory, dshHome }
}

test('start opens the recorded app and refuses a second start', async t => {
  const f = await installed(t, true)
  const calls = []
  await controlService({
    action: 'start', directory: f.directory, log() {},
    execute: async (...args) => { calls.push(args) },
    inspect: async () => ({ stdout: '' }),
  })
  assert.deepEqual(calls[0].slice(0, 2), ['open', [join(f.directory, 'DeepSeek Harness.app')]])
  await assert.rejects(controlService({
    action: 'start', directory: f.directory, log() {},
    inspect: async () => ({
      stdout: '  88 ' + f.directory + '/runtime/node_modules/@deepseek-ai/dsh/lib/bin.js web\n',
    }),
  }), /already running/)
})

test('restart signals only this installation then starts Web detached', async t => {
  const f = await installed(t)
  const signals = [], spawned = []
  let live = true
  await controlService({
    action: 'restart', web: true, directory: f.directory, log() {}, waitMs: async () => {},
    inspect: async () => ({
      stdout: live ? '  91 ' + f.directory + '/runtime/node_modules/@deepseek-ai/dsh/lib/bin.js web\n' : '',
    }),
    kill(pid, signal) { signals.push({ pid, signal }); live = false },
    waitReady: async () => {},
    spawnProcess(command, args, options) {
      spawned.push({ command, args, options })
      return { unref() {} }
    },
  })
  assert.deepEqual(signals, [{ pid: 91, signal: 'SIGTERM' }])
  assert.equal(spawned[0].command, join(f.directory, 'bin/dsh'))
  assert.deepEqual(spawned[0].args, ['web', '--host', '127.0.0.1', '--port', '3080', '--no-open'])
  assert.equal(spawned[0].options.detached, true)
})

test('restart delegates to the running native app without killing the caller host', async t => {
  const f = await installed(t, true)
  const calls = [], signals = []
  await controlService({
    action: 'restart', directory: f.directory, log() {}, waitMs: async () => {},
    inspect: async () => ({ stdout: [
      '  90 ' + f.directory + '/DeepSeek Harness.app/Contents/MacOS/DeepSeekHarness',
      '  91 ' + f.directory + '/DeepSeek Harness.app/Contents/Resources/runtime/node_modules/@deepseek-ai/dsh/lib/bin.js',
    ].join('\n') }),
    kill(pid, signal) { signals.push({ pid, signal }); throw new Error('Restart killed its own host') },
    execute: async (...args) => { calls.push(args) },
  })
  assert.deepEqual(signals, [])
  assert.deepEqual(calls[0].slice(0, 2), ['open', [join(f.directory, 'DeepSeek Harness.app')]])
})

test('native restart refuses an installation update before signalling any process', async t => {
  const f = await installed(t, true)
  await writeFile(join(f.directory, '.bootstrap.lock'), 'fixture')
  await assert.rejects(controlService({
    action: 'restart', directory: f.directory, log() {}, waitMs: async () => {},
    inspect: async () => ({ stdout: '  90 ' + f.directory + '/DeepSeek Harness.app/Contents/MacOS/DeepSeekHarness' }),
    kill() { throw new Error('Restart stopped a process while installation was updating') },
    execute: async () => { throw new Error('Restart opened an app while installation was updating') },
  }), /Installation is updating/)
})

test('native restart uses the explicit control executable without reopening the window', async t => {
  const f = await installed(t, true)
  const controller = join(f.directory, 'DeepSeek Harness.app/Contents/MacOS/DeepSeekHarnessControl')
  await mkdir(join(f.directory, 'DeepSeek Harness.app/Contents/MacOS'), { recursive: true })
  await writeFile(controller, '#!/bin/sh\nexit 0\n', { mode: 0o700 })
  const calls = []
  await controlService({
    action: 'restart', directory: f.directory, log() {},
    inspect: async () => ({ stdout: '  90 ' + f.directory + '/DeepSeek Harness.app/Contents/MacOS/DeepSeekHarness' }),
    kill() { throw new Error('Restart must not stop its caller') },
    execute: async (...args) => { calls.push(args) },
  })
  assert.deepEqual(calls, [[controller, [], { cwd: f.directory }]])
})

test('native restart does not silently reopen an app that requires a missing control executable', async t => {
  const f = await installed(t, true)
  for (const version of ['0.2.10', '0.2.11', '0.2.12', undefined]) {
    await writeFile(join(f.directory, 'native-app.json'), JSON.stringify({ app: 'DeepSeek Harness.app', version }))
    await assert.rejects(controlService({
      action: 'restart', directory: f.directory, log() {},
      inspect: async () => ({ stdout: '  90 ' + f.directory + '/DeepSeek Harness.app/Contents/MacOS/DeepSeekHarness' }),
      kill() { throw new Error('Unexpected signal') },
      execute: async () => { throw new Error('Unexpected reopen') },
    }), /Update or rebuild the native App/)
  }
})

test('restart --web explicitly switches a running native installation to Web', async t => {
  const f = await installed(t, true)
  const signals = [], spawned = []
  let live = true
  await runDhp(['--dir', f.directory, 'restart', '--web'], {
    log() {}, waitMs: async () => {},
    inspect: async () => ({ stdout: live ? [
      '  90 ' + f.directory + '/DeepSeek Harness.app/Contents/MacOS/DeepSeekHarness',
      '  91 ' + f.directory + '/runtime/node_modules/@deepseek-ai/dsh/lib/bin.js web',
    ].join('\n') : '' }),
    kill(pid, signal) { signals.push({ pid, signal }); live = false },
    execute: async () => { throw new Error('--web reopened the native app') },
    waitReady: async () => {},
    spawnProcess(command, args, options) { spawned.push({ command, args, options }); return { unref() {} } },
  })
  assert.deepEqual(signals, [{ pid: 90, signal: 'SIGTERM' }, { pid: 91, signal: 'SIGTERM' }])
  assert.equal(spawned[0].command, join(f.directory, 'bin/dsh'))
  assert.deepEqual(spawned[0].args, ['web', '--host', '127.0.0.1', '--port', '3186', '--no-open'])
})

test('update delegates option recovery to bootstrap even when the old launcher is missing', async t => {
  const f = await installed(t)
  const repo = join(f.scratch, 'repository')
  await mkdir(join(repo, 'scripts'), { recursive: true })
  await writeFile(join(repo, 'scripts/bootstrap.mjs'), 'export {}\n')
  await rm(join(f.directory, 'bin/dsh'))
  const calls = []
  await runDhp(['--dir', f.directory, 'update', '--rebuild'], {
    repo, execute: async (...args) => { calls.push(args) },
  })
  assert.deepEqual(calls.map(([command, args]) => [command, args]), [
    ['/bin/sh', [join(repo, 'scripts/sync-release-checkout.sh'), repo]],
    [process.execPath, [join(repo, 'scripts/bootstrap.mjs'), '--dir', f.directory, '--rebuild-app']],
  ])
})

test('plugin exec runs the installed package bin with its DSH home', async t => {
  const f = await installed(t)
  const repo = join(f.scratch, 'repository')
  const packageName = '@shamcleren/dsh-security-scan'
  const packageRoot = join(f.dshHome, 'profiles/web/node_modules', packageName)
  await mkdir(join(packageRoot, 'lib'), { recursive: true })
  await mkdir(repo)
  await writeFile(join(repo, 'marketplace.json'), JSON.stringify({
    schemaVersion: 1,
    plugins: [{
      id: 'security-scan', package: packageName, version: '0.7.0',
      placement: 'after-web-app',
    }],
  }))
  await writeFile(join(f.dshHome, 'profiles/web/package.json'), JSON.stringify({
    dependencies: { [packageName]: '0.7.0' },
  }))
  await writeFile(join(packageRoot, 'package.json'), JSON.stringify({
    name: packageName, version: '0.7.0', bin: { 'dsh-security': 'lib/cli.js' },
  }))
  await writeFile(join(packageRoot, 'lib/cli.js'), 'console.log("scan")\n')
  const calls = []
  await executePlugin({
    plugin: 'security-scan', args: ['scan', '--target', '/tmp/project'],
    repo, directory: f.directory, execute: async (...args) => { calls.push(args) },
  })
  assert.equal(calls[0][0], process.execPath)
  assert.deepEqual(calls[0][1].slice(1), ['scan', '--target', '/tmp/project'])
  assert.equal(calls[0][2].env.DSH_HOME, f.dshHome)
  assert.equal(calls[0][2].cwd, process.cwd())
})

test('update --no-sync skips git checkout sync and --dir= syntax is accepted', async t => {
  const f = await installed(t)
  const repo = join(f.scratch, 'repository')
  await mkdir(join(repo, 'scripts'), { recursive: true })
  await writeFile(join(repo, 'scripts/bootstrap.mjs'), 'export {}\n')
  const calls = []
  await runDhp(['--dir=' + f.directory, 'update', '--no-sync'], {
    repo, execute: async (...args) => { calls.push(args) },
  })
  assert.deepEqual(calls.map(([command, args]) => [command, args]), [
    [process.execPath, [join(repo, 'scripts/bootstrap.mjs'), '--dir', f.directory]],
  ])
})

test('dhp gc prunes old web-profile backups and stale locks while preserving credentials', async t => {
  const f = await installed(t)
  const backups = join(f.dshHome, '.dhp-backups')
  await mkdir(backups, { recursive: true })
  for (const id of ['0001', '0002', '0003', '0004']) {
    await mkdir(join(backups, 'web-profile-' + id), { recursive: true })
  }
  await writeFile(join(backups, 'credentials-abc.yaml'), 'keep\n', { mode: 0o600 })
  await writeFile(join(f.directory, '.bootstrap.lock.stale-999-test'), '999\n', { mode: 0o600 })
  const logs = []
  assert.equal(await runDhp(['--dir=' + f.directory, 'gc', '--keep=2'], { log: line => logs.push(line) }), 0)
  assert.match(logs.join('\n'), /Removed 2 old web-profile backup\(s\).*1 stale lock/)
  assert.equal(await readFile(join(backups, 'credentials-abc.yaml'), 'utf8'), 'keep\n')
})

test('plugin update --all with no installed catalog plugins does nothing', async t => {
  const f = await installed(t)
  const repo = join(f.scratch, 'repository')
  await mkdir(repo)
  await writeFile(join(repo, 'marketplace.json'), await readFile(join(repository, 'marketplace.json')))
  await writeFile(join(f.dshHome, 'profiles/web/package.json'), '{"dependencies":{}}')
  const calls = [], logs = []
  assert.equal(await runDhp(['--dir', f.directory, 'plugin', 'update', '--all'], {
    repo, execute: async (...args) => { calls.push(args) }, log: line => logs.push(line),
  }), 0)
  assert.equal(calls.length, 0)
  assert.match(logs.join('\n'), /No catalog plugins are installed/)
})

test('plugin update requires a name or --all', async t => {
  const f = await installed(t)
  await assert.rejects(runDhp(['--dir', f.directory, 'plugin', 'update'], { repo: f.scratch }), /plugin update/)
  await assert.rejects(runDhp(['--dir', f.directory, 'plugin', 'update', '--all', 'wechat'], { repo: f.scratch }), /plugin update --all/)
})

test('plugin exec requires an installed plugin with exactly one safe bin', async t => {
  const f = await installed(t)
  const repo = join(f.scratch, 'repository')
  await mkdir(repo)
  await writeFile(join(repo, 'marketplace.json'), await readFile(join(repository, 'marketplace.json')))
  await writeFile(join(f.dshHome, 'profiles/web/package.json'), '{"dependencies":{}}')
  await assert.rejects(executePlugin({
    plugin: 'security-scan', repo, directory: f.directory, execute: async () => {},
  }), /not installed/)
})

async function statusFixture(t) {
  const f = await installed(t)
  const { releaseInfo } = await import('../bootstrap.mjs')
  const { installationDigests } = await import('../update-installation.mjs')
  const release = await releaseInfo(repository)
  const marker = join(f.directory, 'bootstrap-state.json')
  const state = JSON.parse(await readFile(marker, 'utf8'))
  await writeFile(marker, JSON.stringify({ ...state, runtimeDigest: release.runtimeDigest,
    ...await installationDigests(repository, false, release.runtimeDigest) }))
  const runtime = join(f.directory, 'runtime/node_modules/@deepseek-ai/dsh')
  await mkdir(runtime, { recursive: true })
  await writeFile(join(runtime, 'package.json'), JSON.stringify({ version: release.dshVersion }))
  await symlink(join(repository, 'runtime/node_modules/semver'), join(f.directory, 'runtime/node_modules/semver'))
  return { ...f, release, runtime, marker }
}

async function statusOutput(f) {
  const lines = []
  await runDhp(['--dir', f.directory, 'status'], {
    repo: repository, log: line => lines.push(line), inspect: async () => ({ stdout: '' }),
    execute() { throw new Error('Status executed a mutation') },
    kill() { throw new Error('Status stopped a process') },
    spawnProcess() { throw new Error('Status started a process') },
  })
  return lines.join('\n')
}

test('status reports aligned pinned versions without modifying installation state', async t => {
  const f = await statusFixture(t)
  const before = await readFile(f.marker, 'utf8')
  const output = await statusOutput(f)
  assert.ok(output.includes('DSH: ' + f.release.dshVersion + ' -> ' + f.release.dshVersion + ' [aligned]'))
  assert.match(output, /Launchers: aligned/)
  assert.match(output, /Catalog plugins: no pending version replacements/)
  assert.match(output, /current checkout’s pinned release/)
  assert.equal(await readFile(f.marker, 'utf8'), before)
})

test('status previews runtime and installed catalog replacements including source links', async t => {
  const f = await statusFixture(t)
  await writeFile(join(f.runtime, 'package.json'), '{"version":"0.1.6-alpha.2"}')
  const catalog = JSON.parse(await readFile(join(repository, 'marketplace.json'), 'utf8'))
  const [old, source, missing] = catalog.plugins
  const profile = join(f.dshHome, 'profiles/web')
  const manifest = JSON.stringify({ dependencies: {
    [old.package]: '0.0.1', [source.package]: 'link:' + join(repository, 'plugins', source.id),
    [missing.package]: '0.0.1', 'third-party': '1.0.0',
  } })
  await writeFile(join(profile, 'package.json'), manifest)
  for (const [entry, version] of [[old, '0.0.1'], [source, source.version]]) {
    await mkdir(join(profile, 'node_modules', entry.package), { recursive: true })
    await writeFile(join(profile, 'node_modules', entry.package, 'package.json'), JSON.stringify({ version }))
  }
  const output = await statusOutput(f)
  assert.match(output, /DSH: 0.1.6-alpha.2 -> .* \[version change\]/)
  assert.match(output, /Catalog plugins: 3 pending/)
  assert.ok(output.includes(old.id + ': 0.0.1 -> ' + old.version))
  assert.match(output, /source link -> release package/)
  assert.ok(output.includes(missing.id + ': missing/unknown'))
  assert.equal(await readFile(join(profile, 'package.json'), 'utf8'), manifest)
})

test('status distinguishes dependency refresh and incomplete preview from alignment', async t => {
  const f = await statusFixture(t)
  const state = JSON.parse(await readFile(f.marker, 'utf8'))
  await writeFile(f.marker, JSON.stringify({ ...state, runtimeDigest: 'old' }))
  assert.match(await statusOutput(f), /\[dependency refresh\]/)
  await writeFile(join(f.dshHome, 'profiles/web/package.json'), '{invalid')
  assert.match(await statusOutput(f), /Update preview incomplete:/)
  await writeFile(join(f.directory, '.bootstrap.lock'), 'in progress')
  assert.match(await statusOutput(f), /Update preview unavailable:/)
})

test('status displays desktop version and pending rebuild', async t => {
  const f = await installed(t, true)
  const output = await statusOutput(f)
  assert.match(output, /App: 0.2.9 -> .* \[rebuild pending\]/)
})
