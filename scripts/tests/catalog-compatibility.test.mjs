import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { releaseArtifact } from '../plugins.mjs'
import { pluginSourceDigest } from '../release-inputs.mjs'

const repo = fileURLToPath(new URL('../../', import.meta.url))
const json = async path => JSON.parse(await readFile(path, 'utf8'))

const runtime = (await json(join(repo, 'runtime/package.json'))).dependencies['@deepseek-ai/dsh']
const catalog = (await json(join(repo, 'marketplace.json'))).plugins
const names = []
for (const folder of await readdir(join(repo, 'plugins'), { withFileTypes: true })) {
  if (!folder.isDirectory()) continue
  const source = await json(join(repo, 'plugins', folder.name, 'package.json'))
  names.push(source.name)
  test(source.name + ': intact release with pinned DSH contracts and public assets', async () => {
    const entries = catalog.filter(entry => entry.package === source.name)
    assert.equal(entries.length, 1, source.name + ': one catalog entry')
    const entry = entries[0]
    assert.equal(entry.dshVersion, runtime, source.name + ': catalog runtime')
    assert.equal(entry.version, source.version, source.name + ': unpublished source version')
    assert.equal(entry.sourceDigest, await pluginSourceDigest(join(repo, 'plugins', folder.name), repo, entry.sourceLock), source.name + ': sources changed after packing')
    assert.equal(source.engines?.dsh, runtime, source.name + ': official compatibility declaration')
    const bytes = await releaseArtifact(repo, entry)
    let tarball = entry.artifact?.path ? join(repo, entry.artifact.path) : undefined
    let tempDir
    if (!tarball) {
      tempDir = await mkdtemp(join(tmpdir(), 'dsh-catalog-check-'))
      tarball = join(tempDir, entry.id + '.tgz')
      await writeFile(tarball, bytes)
    }
    try {
      const packed = JSON.parse(execFileSync('tar', ['-xOf', tarball, 'package/package.json'], { encoding: 'utf8' }))
      for (const key of ['exports', 'dependencies', 'peerDependencies', 'engines', 'dsh', 'bin', 'files']) {
        assert.deepEqual(packed[key], source[key], source.name + ': release contract ' + key)
      }
      for (const [peer, version] of Object.entries(source.peerDependencies ?? {})) {
        if (peer.startsWith('@deepseek-ai/dsh')) assert.equal(version, runtime, source.name + ': ' + peer)
      }
      const files = new Set(execFileSync('tar', ['-tf', tarball], { encoding: 'utf8' }).trim().split('\n'))
      function checkExports(value) {
        if (typeof value === 'string') {
          assert.ok(files.has('package/' + value.replace(/^\.\//, '')), source.name + ': missing export ' + value)
        } else for (const child of Object.values(value ?? {})) checkExports(child)
      }
      checkExports(packed.exports)
      assert.ok(files.has('package/' + packed.dsh.bundle.patch.replace(/^\.\//, '')))
      for (const name of packed.dsh.client?.inject ?? []) {
        assert.ok(source.peerDependencies?.[name] || source.dependencies?.[name], source.name + ': undeclared browser dependency ' + name)
      }
    } finally {
      if (tempDir) await rm(tempDir, { recursive: true, force: true })
    }
  })
}
test('catalog covers all repository plugins', () => {
  assert.deepEqual(catalog.map(entry => entry.package).sort(), names.sort())
})

test('artifacts directory has no unreferenced tarballs or lockfiles', async () => {
  const referencedTarballs = new Set(catalog.map(entry => entry.artifact?.path).filter(Boolean))
  const entries = await readdir(join(repo, 'artifacts'), { withFileTypes: true })
  const unreferencedTarballs = entries
    .filter(item => item.isFile() && item.name.endsWith('.tgz'))
    .map(item => 'artifacts/' + item.name)
    .filter(path => !referencedTarballs.has(path))
  assert.deepEqual(unreferencedTarballs, [], 'Remove unreferenced tarballs from artifacts/')

  const referencedLocks = new Set(catalog.map(entry => entry.sourceLock).filter(Boolean))
  const lockEntries = await readdir(join(repo, 'artifacts/locks'), { withFileTypes: true })
  const unreferencedLocks = lockEntries
    .filter(item => item.isFile() && item.name.endsWith('.yaml'))
    .map(item => 'artifacts/locks/' + item.name)
    .filter(path => !referencedLocks.has(path))
  assert.deepEqual(unreferencedLocks, [], 'Remove unreferenced lock snapshots from artifacts/locks/')
})
