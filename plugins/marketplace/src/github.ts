/** Public GitHub reads. Self-hosted GitLab credentials are never attached to these requests. */

import { z } from 'zod'
import { MarketplaceError } from './errors.ts'

const API = 'https://api.github.com'
const ALLOWED_HOSTS = new Set(['api.github.com', 'raw.githubusercontent.com', 'objects.githubusercontent.com'])
const ALLOWED_RELEASE_HOSTS = new Set(['github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com'])
const RELEASE_URL = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/releases\/download\/([^/?#]+)\/([^/?#\\]+\.tgz)$/
const repositorySchema = z.object({ default_branch: z.string().min(1) })
const fileSchema = z.object({
  type: z.literal('file'),
  size: z.number().int().nonnegative(),
  download_url: z.string().url(),
})

function safePath(path: string): string {
  const segments = path.split('/').filter(segment => segment !== '')
  if (segments.length === 0 || segments.some(segment => segment === '.' || segment === '..')) {
    throw new Error('marketplace repository path is invalid')
  }
  return segments.map(segment => encodeURIComponent(segment)).join('/')
}

function safeRef(ref: string): string {
  if (ref.trim() === '' || /[\u0000-\u001f]/u.test(ref) || ref.split('/').some(segment => segment === '.' || segment === '..')) {
    throw new Error('marketplace ref is invalid')
  }
  return ref
}

async function boundedBytes(response: Response, maxBytes: number): Promise<Buffer> {
  const declared = response.headers.get('content-length')
  if (declared !== null && Number(declared) > maxBytes) throw new Error('marketplace GitHub response exceeded its byte limit')
  if (response.body === null) return Buffer.alloc(0)
  const reader = response.body.getReader()
  const chunks: Buffer[] = []
  let total = 0
  while (true) {
    const chunk = await reader.read()
    if (chunk.done) break
    total += chunk.value.byteLength
    if (total > maxBytes) {
      await reader.cancel()
      throw new Error('marketplace GitHub response exceeded its byte limit')
    }
    chunks.push(Buffer.from(chunk.value))
  }
  return Buffer.concat(chunks, total)
}

async function githubFetch(url: URL, maxBytes: number, redirects = 0, allowedHosts: ReadonlySet<string> = ALLOWED_HOSTS): Promise<Response> {
  if (url.protocol !== 'https:' || !allowedHosts.has(url.host)) throw new Error('marketplace refused a GitHub address')
  let response: Response
  try { response = await fetch(url, {
    method: 'GET',
    redirect: 'manual',
    headers: {
      accept: 'application/vnd.github+json',
      'user-agent': 'dsh-plugin-marketplace',
      'x-github-api-version': '2022-11-28',
    },
    signal: AbortSignal.timeout(30_000),
  }) } catch { throw new MarketplaceError('github-unavailable', 'Could not connect to GitHub; check the network and retry') }
  if (response.status >= 300 && response.status < 400) {
    const location = response.headers.get('location')
    if (redirects >= 3 || location === null) throw new Error('marketplace refused a GitHub redirect')
    return githubFetch(new URL(location, url), maxBytes, redirects + 1, allowedHosts)
  }
  if (!response.ok) {
    await response.body?.cancel()
    if (response.status === 404) throw new MarketplaceError('github-not-public', 'GitHub repository or file is not publicly readable')
    if (response.status === 403 || response.status === 429) throw new MarketplaceError('github-rate-limit', 'GitHub API rate limit exceeded; retry later')
    throw new MarketplaceError('github-unavailable', 'GitHub could not serve the repository; retry later')
  }
  return response
}

/** Read the default branch of one public GitHub repository. */
export async function githubRepository(repository: string, catalogPath = 'marketplace.json'): Promise<{ defaultBranch: string }> {
  try {
    const response = await githubFetch(new URL(`${API}/repos/${repository}`), 256 * 1024)
    const body = repositorySchema.parse(JSON.parse((await boundedBytes(response, 256 * 1024)).toString('utf8')))
    return { defaultBranch: safeRef(body.default_branch) }
  } catch (error) {
    if (!(error instanceof MarketplaceError) || error.code !== 'github-rate-limit') throw error
    // Raw HEAD follows the public repository's default branch without consuming
    // REST quota. Prove this catalog is readable before accepting that source.
    await rawFile(repository, catalogPath, 'HEAD', 2 * 1024 * 1024)
    return { defaultBranch: 'HEAD' }
  }
}

async function rawFile(repository: string, path: string, ref: string, maxBytes: number): Promise<Buffer> {
  const url = new URL(`https://raw.githubusercontent.com/${safePath(repository)}/${encodeURIComponent(safeRef(ref))}/${safePath(path)}`)
  return boundedBytes(await githubFetch(url, maxBytes), maxBytes)
}

/** Read one public file, following only GitHub content hosts. */
export async function githubFile(repository: string, path: string, ref: string, maxBytes: number): Promise<Buffer> {
  const metaUrl = new URL(`${API}/repos/${repository}/contents/${safePath(path)}`)
  metaUrl.searchParams.set('ref', safeRef(ref))
  let listed: Response
  try { listed = await githubFetch(metaUrl, 1024 * 1024) }
  catch (error) {
    if (!(error instanceof MarketplaceError) || error.code !== 'github-rate-limit') throw error
    return rawFile(repository, path, ref, maxBytes)
  }
  const file = fileSchema.parse(JSON.parse((await boundedBytes(listed, 1024 * 1024)).toString('utf8')))
  if (file.size > maxBytes) throw new Error('marketplace repository file exceeds its byte limit')
  const download = new URL(file.download_url)
  if (download.protocol !== 'https:' || !ALLOWED_HOSTS.has(download.host)) throw new Error('marketplace refused a GitHub download')
  const body = await githubFetch(download, maxBytes)
  const bytes = await boundedBytes(body, maxBytes)
  if (bytes.length !== file.size) throw new Error('marketplace GitHub file size does not match its metadata')
  return bytes
}

/** Download a public GitHub Release .tgz asset scoped to the configured repository. */
export async function githubReleaseAsset(repository: string, rawUrl: string, maxBytes: number): Promise<Buffer> {
  const match = RELEASE_URL.exec(rawUrl)
  if (match === null) throw new Error('marketplace refused a GitHub release asset address')
  const owner = match[1]
  const repo = match[2]
  if (owner === undefined || repo === undefined || `${owner}/${repo}`.toLowerCase() !== repository.toLowerCase()) {
    throw new Error('marketplace refused a cross-repository GitHub release asset')
  }
  const url = new URL(rawUrl)
  if (url.protocol !== 'https:' || url.host !== 'github.com' || url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') {
    throw new Error('marketplace refused a GitHub release asset address')
  }
  const response = await githubFetch(url, maxBytes, 0, ALLOWED_RELEASE_HOSTS)
  return boundedBytes(response, maxBytes)
}
