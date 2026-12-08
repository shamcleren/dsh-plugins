import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { buildMarketIndex, DEFAULT_INDEX_URL } from '../generate-market-index.mjs'

const repo = fileURLToPath(new URL('../../', import.meta.url))

test('buildMarketIndex generates a Format-1 index validated by official @deepseek-ai/dsh-plugin-market-index', async () => {
  const catalog = JSON.parse(await readFile(join(repo, 'marketplace.json'), 'utf8'))
  const index = await buildMarketIndex({
    repo,
    commit: '0123456789abcdef0123456789abcdef01234567',
    publishTimestamp: 1796600000,
    indexUrl: DEFAULT_INDEX_URL,
  })
  assert.equal(index.format, 1)
  assert.equal(index.plugins.length, catalog.plugins.length)
  const names = index.plugins.map(p => p.name).sort()
  assert.deepEqual(names, catalog.plugins.map(p => p.package).sort())
  const sec = index.plugins.find(p => p.name === '@shamcleren/dsh-security-scan')
  assert.equal(sec.versions[0].source.type, 'npm')
  const im = index.plugins.find(p => p.name === '@shamcleren/dsh-im')
  assert.equal(im.versions[0].source.type, 'git')
  assert.equal(im.versions[0].source.path, 'plugins/im')
  assert.ok(im.metadata.labels.includes('remote-ready'))
})

test('committed dsh-market-index.json stays synced with marketplace.json versions and DSH engines', async () => {
  const catalog = JSON.parse(await readFile(join(repo, 'marketplace.json'), 'utf8'))
  const committed = JSON.parse(await readFile(join(repo, 'dsh-market-index.json'), 'utf8'))
  assert.equal(committed.format, 1)
  assert.equal(committed.plugins.length, catalog.plugins.length)
  for (const entry of catalog.plugins) {
    const item = committed.plugins.find(p => p.name === entry.package)
    assert.ok(item, 'missing market index entry for ' + entry.package)
    assert.equal(item.versions[0].version, entry.version, 'stale version for ' + entry.package)
    assert.equal(item.versions[0].engines.dsh, entry.dshVersion, 'stale dsh engine for ' + entry.package)
  }
})
