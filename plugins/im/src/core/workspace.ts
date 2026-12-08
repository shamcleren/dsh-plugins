/** Shared Workspace bootstrap for channel-owned Sessions. */

import { mkdir } from 'node:fs/promises'
import type { HostApiProxy, HostWorkspace, RpcRequest } from './host-api.js'
import { unwrap } from './host-api.js'
import { nameManagedWorkspace } from './workspace-title.js'

export interface ChannelWorkspaceOptions {
  rpcPrefix: string
  errorPrefix: string
  dshHome: string
  path: string
  title: string
  legacyTitles?: readonly string[]
}

export interface ResolveChannelWorkspaceOptions extends ChannelWorkspaceOptions {
  workspaceId?: string
}

let requestSequence = 0

function request<T>(rpcPrefix: string, payload: T): RpcRequest<T> {
  requestSequence += 1
  return { rpcId: `${rpcPrefix}-${String(process.pid)}-${String(requestSequence)}`, payload }
}

/** Create or reuse a channel's private directory-backed Workspace. */
export async function ensureChannelWorkspace(
  api: HostApiProxy,
  options: ChannelWorkspaceOptions,
): Promise<string> {
  await mkdir(options.path, { recursive: true, mode: 0o700 })
  const created = unwrap(await api.workspace.create(request(options.rpcPrefix, { path: options.path })))
  return nameManagedWorkspace(api, options.dshHome, created, options.path, options.title, options.legacyTitles ?? [])
}

/** Resolve an explicit default Workspace or create the channel fallback. */
export async function resolveChannelDefaultWorkspace(
  api: HostApiProxy,
  options: ResolveChannelWorkspaceOptions,
): Promise<HostWorkspace> {
  if (options.workspaceId !== undefined) {
    const workspaces = unwrap(await api.workspace.list(request(options.rpcPrefix, {}))).items
    const selected = workspaces.find(workspace => workspace.workspaceId === options.workspaceId)
    if (selected === undefined) {
      throw new Error(`${options.errorPrefix}: configured workspace "${options.workspaceId}" was not found`)
    }
    return selected
  }
  const fallbackId = await ensureChannelWorkspace(api, options)
  const workspaces = unwrap(await api.workspace.list(request(options.rpcPrefix, {}))).items
  const fallback = workspaces.find(workspace => workspace.workspaceId === fallbackId)
  if (fallback === undefined) {
    throw new Error(`${options.errorPrefix}: fallback workspace "${fallbackId}" disappeared after creation`)
  }
  return fallback
}
