/** Repository addresses accepted by the Git repository marketplace. */
import { MarketplaceError } from './errors.ts'
export const GITHUB_ORIGIN = 'https://github.com/'
export const DEFAULT_REPOSITORY_URL = 'https://github.com/shamcleren/dsh-plugins'

/**
 * Repository host family.
 * `'gongfeng'` is the wire-compatible identifier for a configured self-hosted GitLab / enterprise Git OAuth origin.
 */
export type RepositoryHost = 'gongfeng' | 'github'

export interface RepositoryAddress {
  readonly host: RepositoryHost
  readonly baseUrl: string
  readonly repository: string
  readonly repositoryUrl: string
}

/** Accept one Host-configured self-hosted GitLab origin, never an arbitrary credential destination. */
export function gitlabOrigin(value: string): string {
  let url: URL
  try { url = new URL(value) }
  catch { throw new MarketplaceError('source-invalid', 'The trusted self-hosted GitLab address must be an HTTPS origin') }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash
    || !['', '/'].includes(url.pathname) || url.hostname === 'github.com') {
    throw new MarketplaceError('source-invalid', 'The trusted self-hosted GitLab address must be an HTTPS origin')
  }
  return url.origin + '/'
}

export function parseRepositoryUrl(value: string, trustedGitlabOrigin?: string): RepositoryAddress {
  const text = value.trim()
  let url: URL
  try { url = new URL(text) }
  catch { throw new MarketplaceError('source-invalid', 'Use a complete HTTPS repository home URL') }
  const trusted = trustedGitlabOrigin === undefined ? undefined : gitlabOrigin(trustedGitlabOrigin)
  const known = url.origin === 'https://github.com' ? { host: 'github' as const, baseUrl: GITHUB_ORIGIN }
    : trusted !== undefined && url.origin + '/' === trusted ? { host: 'gongfeng' as const, baseUrl: trusted } : undefined
  // Tokens for one host must never be attached to the other.
  if (known === undefined || url.username || url.password || url.search || url.hash ||
      /[%\\\u0000-\u0020]/u.test(text)) throw new MarketplaceError('source-untrusted', 'Use GitHub or a self-hosted GitLab origin configured in this plugin')
  const repository = url.pathname.replace(/^\//u, '').replace(/\/$/u, '').replace(/\.git$/u, '')
  const segments = repository.split('/')
  const depth = known.host === 'github' ? segments.length === 2 : segments.length >= 2
  if (!depth || segments.some(segment => !/^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/u.test(segment)) ||
      text.split('/').some(segment => segment === '.' || segment === '..')) throw new MarketplaceError('source-invalid', 'Use the repository home URL, without a file or branch path')
  return { host: known.host, baseUrl: known.baseUrl, repository, repositoryUrl: known.baseUrl + repository }
}

/** Host of a typed address, or undefined while the address is incomplete. */
export function repositoryHost(value: string, trustedGitlabOrigin?: string): RepositoryHost | undefined {
  try { return parseRepositoryUrl(value, trustedGitlabOrigin).host } catch { return undefined }
}
