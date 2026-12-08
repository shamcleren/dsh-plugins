/** Workspace bootstrap for WeChat-owned Sessions. */

import { join } from 'node:path'
import type { HostApiProxy, HostWorkspace } from './host-api.js'
import { ensureChannelWorkspace, resolveChannelDefaultWorkspace } from '../../core/workspace.js'

/** Create or reuse the plugin's private directory-backed Workspace. */
export function ensureWeChatWorkspace(
  api: HostApiProxy,
  dshHome: string,
  title: string,
  legacyTitles: readonly string[] = [],
): Promise<string> {
  return ensureChannelWorkspace(api, {
    rpcPrefix: 'wechat-workspace',
    errorPrefix: 'wechat',
    dshHome,
    path: join(dshHome, 'workspaces', 'wechat'),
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
  legacyTitles: readonly string[] = [],
): Promise<HostWorkspace> {
  return resolveChannelDefaultWorkspace(api, {
    rpcPrefix: 'wechat-workspace',
    errorPrefix: 'wechat',
    dshHome,
    path: join(dshHome, 'workspaces', 'wechat'),
    title: fallbackTitle,
    legacyTitles,
    ...(workspaceId === undefined ? {} : { workspaceId }),
  })
}
