/** Workspace bootstrap for WeCom-owned Sessions. */

import { join } from 'node:path'
import type { HostApiProxy, HostWorkspace } from './host-api.js'
import { ensureChannelWorkspace, resolveChannelDefaultWorkspace } from '../../core/workspace.js'

function weComWorkspacePath(dshHome: string, botId?: string): string {
  return join(dshHome, 'channels', 'wecom-aibot', ...(botId === undefined ? [] : ['bots', botId]))
}

/** Create or reuse the plugin's private directory-backed Workspace. */
export function ensureWeComWorkspace(
  api: HostApiProxy,
  dshHome: string,
  title: string,
  botId?: string,
  legacyTitles: readonly string[] = [],
): Promise<string> {
  return ensureChannelWorkspace(api, {
    rpcPrefix: 'wecom-workspace',
    errorPrefix: 'wecom-aibot',
    dshHome,
    path: weComWorkspacePath(dshHome, botId),
    title,
    legacyTitles,
  })
}

/** Resolve an explicit default Workspace or create the channel fallback. */
export function resolveDefaultWorkspace(
  api: HostApiProxy,
  dshHome: string,
  workspaceId: string | undefined,
  fallbackTitle: string,
  botId?: string,
  legacyTitles: readonly string[] = [],
): Promise<HostWorkspace> {
  return resolveChannelDefaultWorkspace(api, {
    rpcPrefix: 'wecom-workspace',
    errorPrefix: 'wecom-aibot',
    dshHome,
    path: weComWorkspacePath(dshHome, botId),
    title: fallbackTitle,
    legacyTitles,
    ...(workspaceId === undefined ? {} : { workspaceId }),
  })
}
