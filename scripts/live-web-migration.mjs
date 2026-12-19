/** Live Web package replacement migrates legacy saas-browser-workspace profile overrides without losing config. */
import { lstat, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const legacyPackage = '@shamcleren/dsh-saas-browser-workspace'
const idMappings = [
  { fromId: 'saas-browser-workspace', toId: 'live-web' },
  { fromId: 'saas-browser-runtime', toId: 'live-web-browser' },
]

function yamlFor(runtime) { return createRequire(join(runtime, 'package.json'))('yaml') }
async function document(profile, yaml) {
  const path = join(profile, 'cordis.patch.yml')
  let text = '[]\n'
  try {
    const info = await lstat(path)
    if (!info.isFile() || info.isSymbolicLink()) throw new Error('Live Web migration requires a regular profile patch')
    text = await readFile(path, 'utf8')
  } catch (error) { if (error.code !== 'ENOENT') throw error }
  const parsed = yaml.parseDocument(text)
  if (parsed.errors.length || !yaml.isSeq(parsed.contents)) throw new Error('Live Web migration requires a valid sequence profile patch')
  return { path, parsed }
}
function rows(parsed, yaml, id) { return parsed.contents.items.filter(row => yaml.isMap(row) && row.get('id') === id) }

/** Call only on the owned staged profile, after its original fingerprint was recorded. */
export async function captureLegacyLiveWeb(profile, manifest, runtime) {
  if (!Object.hasOwn(manifest?.dependencies ?? {}, legacyPackage)) return []
  const yaml = yamlFor(runtime), { parsed } = await document(profile, yaml)
  const captured = []
  for (const { fromId, toId } of idMappings) {
    const matches = rows(parsed, yaml, fromId)
    if (matches.length > 1) throw new Error('Ambiguous legacy Live Web configuration: ' + fromId)
    if (!matches.length) continue
    const row = matches[0].clone()
    const config = row.get('config')
    if (config !== undefined && !yaml.isMap(config)) throw new Error('Invalid legacy Live Web configuration: ' + fromId)
    captured.push({ fromId, toId, row })
  }
  return captured
}

export async function applyLegacyLiveWeb(profile, captured, runtime) {
  if (!captured.length) return
  const yaml = yamlFor(runtime), { path, parsed } = await document(profile, yaml)
  for (const legacy of captured) {
    const existingTarget = rows(parsed, yaml, legacy.toId)
    if (existingTarget.length > 1) throw new Error('Ambiguous Live Web replacement configuration: ' + legacy.toId)
    for (const stale of rows(parsed, yaml, legacy.fromId)) {
      const idx = parsed.contents.items.indexOf(stale)
      if (idx >= 0) parsed.contents.items.splice(idx, 1)
    }
    if (existingTarget.length) continue
    const row = legacy.row.clone()
    row.set('id', legacy.toId)
    row.delete('name')
    parsed.contents.add(row)
  }
  parsed.contents.flow = false
  await writeFile(path, parsed.toString(), { mode: 0o600 })
}
