/** Inspect and apply reviewed workbench compositions over catalog plugins. */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { defaultDirectory, repositoryRoot, readInstallation } from './installation.mjs'
import { managePlugin } from './plugins.mjs'

export async function readModes(repo = repositoryRoot) {
  const document = JSON.parse(await readFile(join(repo, 'docs/modes.json'), 'utf8'))
  const catalog = JSON.parse(await readFile(join(repo, 'marketplace.json'), 'utf8'))
  if (document.schemaVersion !== 1 || !Array.isArray(document.modes) || document.modes.length > 50) throw new Error('Invalid workbench mode catalog')
  const ids = new Set()
  for (const mode of document.modes) {
    if (!/^[a-z][a-z0-9-]{1,63}$/.test(mode.id) || ids.has(mode.id) || typeof mode.name !== 'string' || typeof mode.description !== 'string' ||
        typeof mode.prompt !== 'string' || !Array.isArray(mode.setup) || !mode.setup.every(s => typeof s === 'string') ||
        !Array.isArray(mode.plugins) || !mode.plugins.every(id => catalog.plugins.some(p => p.id === id))) throw new Error('Invalid workbench mode')
    ids.add(mode.id)
  }
  return document.modes
}

export async function describeModes({ action, id, directory, repo = repositoryRoot, log = console.log }) {
  const modes = await readModes(repo)
  if (action === 'list' && id === undefined) { for (const mode of modes) log(mode.id + ' — ' + mode.name + ': ' + mode.description); return }
  if (action !== 'plan' || !id) throw new Error('Usage: dhp mode list | dhp mode plan <id> | dhp mode apply <id> [--dry-run] [--source]')
  const mode = modes.find(mode => mode.id === id)
  if (!mode) throw new Error('Unknown workbench mode')
  let installed = {}
  try {
    const installation = await readInstallation(directory, repo)
    installed = JSON.parse(await readFile(join(installation.profile, 'package.json'), 'utf8')).dependencies ?? {}
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    log('Installation is not initialized; run make init before preparing plugins.')
  }
  const catalog = JSON.parse(await readFile(join(repo, 'marketplace.json'), 'utf8'))
  log(mode.name + '\n' + mode.description)
  for (const pluginId of mode.plugins) {
    const entry = catalog.plugins.find(p => p.id === pluginId)
    log('  ' + pluginId + ': ' + (installed[entry.package] ? 'installed' : 'prepare with dhp plugin install ' + pluginId))
  }
  for (const step of mode.setup) log('  ' + step)
  log('任务示例：\n' + mode.prompt)
  log('Plan only: run `dhp mode apply ' + mode.id + '` to install missing plugins (models, accounts and schedules remain user-configured).')
}

/**
 * Install any missing catalog plugins required by a reviewed workbench mode.
 * Never modifies user model credentials, accounts, default presets, or schedules.
 * @param {{ id: string, dryRun?: boolean, source?: boolean, directory?: string, repo?: string, execute?: typeof import('./process.mjs').run, log?: (line: string) => void }} options
 */
export async function applyMode({ id, dryRun = false, source = false, directory = defaultDirectory(), repo = repositoryRoot, execute, log = console.log }) {
  const modes = await readModes(repo)
  const mode = modes.find(item => item.id === id)
  if (!mode) throw new Error('Unknown workbench mode: ' + id + '. Run `dhp mode list` to see available modes.')
  const installation = await readInstallation(directory, repo)
  const manifest = JSON.parse(await readFile(join(installation.profile, 'package.json'), 'utf8').catch(error => {
    if (error.code === 'ENOENT') return '{}'
    throw error
  }))
  const installed = manifest.dependencies ?? {}
  const catalog = JSON.parse(await readFile(join(repo, 'marketplace.json'), 'utf8'))
  const missing = []
  const alreadyInstalled = []
  for (const pluginId of mode.plugins) {
    const entry = catalog.plugins.find(p => p.id === pluginId)
    if (Object.hasOwn(installed, entry.package)) alreadyInstalled.push(pluginId)
    else missing.push(pluginId)
  }
  log(mode.name + ' (' + mode.id + ')')
  for (const pluginId of alreadyInstalled) log('  [ok] ' + pluginId + ' (already installed)')
  for (const pluginId of missing) log('  [' + (dryRun ? 'plan' : 'install') + '] ' + pluginId)
  if (dryRun) {
    log('Dry run only: ' + (missing.length ? 'would install ' + missing.join(', ') : 'all required plugins are already installed') + '.')
    return { mode: mode.id, installed: alreadyInstalled, pending: missing, applied: [] }
  }
  const applied = []
  for (const pluginId of missing) {
    await managePlugin({ action: 'install', plugin: pluginId, source, repo, directory, execute, log })
    applied.push(pluginId)
  }
  if (applied.length) log('Installed mode plugins: ' + applied.join(', ') + '. Run `dhp restart` to load them.')
  else log('All plugins for ' + mode.id + ' are already installed.')
  log('Next setup steps:')
  for (const step of mode.setup) log('  - ' + step)
  log('任务示例：\n' + mode.prompt)
  return { mode: mode.id, installed: alreadyInstalled, pending: [], applied }
}
