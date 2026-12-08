import type { Context } from '@deepseek-ai/cordis'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import type {} from '@deepseek-ai/dsh-workspace'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-client-connection'
import { WorkspaceService } from './service.js'
import type { GitHubWorkspaceService, ManagedGitHubRepoSummary } from './types.js'
import { registerRpc } from './web.js'

export type { GitHubWorkspaceService, ManagedGitHubRepoSummary } from './types.js'

declare module '@deepseek-ai/cordis' {
  interface Context {
    githubWorkspace: GitHubWorkspaceService
  }
}

export const name = 'github-workspace'
export const inject = ['connection', 'webServer', 'workspaceRegistry']
export async function apply(ctx: Context): Promise<void> {
  const service = await WorkspaceService.create(resolveDshHome(), ctx.workspaceRegistry)
  ctx.effect(() => () => service.stop(), 'github-workspace: commands and login')
  ctx.provide('githubWorkspace', {
    listManagedRepositories: () => service.listManagedRepositories(),
  })
  registerRpc(ctx, service)
}
