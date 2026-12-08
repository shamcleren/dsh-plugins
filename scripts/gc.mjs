/** Safe retention cleanup for installer-owned web-profile backups and stale lock backups. */
import { lstat, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { defaultDirectory, installationBusy, readInstallation, repositoryRoot } from './installation.mjs'

async function optionalStat(path) {
  try { return await lstat(path) } catch (error) { if (error.code !== 'ENOENT') throw error; return undefined }
}

async function pruneStaleLocks(directory, prefix) {
  const removed = []
  const stat = await optionalStat(directory)
  if (!stat?.isDirectory() || stat.isSymbolicLink()) return removed
  for (const name of (await readdir(directory)).sort()) {
    if (!name.startsWith(prefix + '.stale-')) continue
    const target = join(directory, name)
    const info = await optionalStat(target)
    if (!info?.isFile() || info.isSymbolicLink()) continue
    await rm(target, { force: true })
    removed.push(target)
  }
  return removed
}

/**
 * Remove excess web-profile-* backups beyond `keep` and confirmed stale lock backups.
 * Never removes credential backups, settings backups, active locks, or unknown files.
 * @param {{ directory?: string, repo?: string, keep?: number, log?: (line: string) => void }} [options]
 */
export async function gcInstallation({ directory = defaultDirectory(), repo = repositoryRoot, keep = 3, log = console.log } = {}) {
  if (!Number.isInteger(keep) || keep < 0 || keep > 100) throw new Error('--keep must be an integer between 0 and 100')
  const { root, dshHome, profile } = await readInstallation(directory, repo)
  await installationBusy(root, dshHome)
  const removedBackups = []
  const backupRoot = join(dshHome, '.dhp-backups')
  const backupStat = await optionalStat(backupRoot)
  if (backupStat?.isDirectory() && !backupStat.isSymbolicLink()) {
    const candidates = []
    for (const name of await readdir(backupRoot)) {
      if (!/^web-profile-[a-f0-9-]+$/.test(name)) continue
      const target = join(backupRoot, name)
      const info = await optionalStat(target)
      if (!info?.isDirectory() || info.isSymbolicLink()) continue
      candidates.push({ name, target, mtimeMs: info.mtimeMs })
    }
    candidates.sort((left, right) => right.mtimeMs - left.mtimeMs || right.name.localeCompare(left.name))
    for (const old of candidates.slice(keep)) {
      await rm(old.target, { recursive: true, force: true })
      removedBackups.push(old.name)
    }
  }
  const removedLocks = [
    ...await pruneStaleLocks(root, '.bootstrap.lock'),
    ...await pruneStaleLocks(dshHome, '.dhp-install.lock'),
    ...await pruneStaleLocks(profile, '.local-plugin.lock'),
  ]
  log('Removed ' + removedBackups.length + ' old web-profile backup(s) (kept up to ' + keep + ') and ' + removedLocks.length + ' stale lock backup(s).')
  return { removedBackups, removedLocks }
}
