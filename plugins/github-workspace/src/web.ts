import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import { clientRequestSchema } from '@deepseek-ai/dsh-client-connection'
import { WorkspaceError } from './types.js'
import type { WorkspaceService } from './service.js'

function safeErrorSummary(error: unknown): string {
  if (error instanceof Error) {
    const name = /^[A-Za-z0-9_.-]{1,64}$/.test(error.name) ? error.name : 'Error'
    const parts = [name]
    const errno = error as NodeJS.ErrnoException
    if (typeof errno.code === 'string' && /^[A-Za-z0-9_.-]{1,64}$/.test(errno.code)) parts.push(`code=${errno.code}`)
    if (typeof errno.syscall === 'string' && /^[A-Za-z0-9_.-]{1,32}$/.test(errno.syscall)) parts.push(`syscall=${errno.syscall}`)
    return parts.join(' ')
  }
  return typeof error
}

export function registerRpc(ctx: Context, service: Pick<WorkspaceService, 'request'>): void {
  const send = (response: ServerResponse, code: number, body: unknown) => {
    response.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); response.end(JSON.stringify(body))
  }
  async function handler(request: IncomingMessage, response: ServerResponse) {
    const admission = ctx.connection.admit(request)
    if ('rejection' in admission) { send(response, admission.rejection, { error: 'forbidden' }); return }
    if (admission.peer?.principal?.kind !== 'owner') { send(response, 403, { error: 'forbidden' }); return }
    const pathname = new URL(request.url ?? '/', 'http://127.0.0.1').pathname
    const endpoint = pathname.startsWith('/github-workspace/') ? pathname.slice('/github-workspace/'.length) : ''
    if (request.method !== 'POST' || !/^[a-zA-Z]+$/.test(endpoint)) { send(response, 404, { error: 'notFound' }); return }
    if (request.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== 'application/json') { send(response, 415, { error: 'invalidRequest' }); return }
    const abort = new AbortController()
    const onAbort = () => abort.abort()
    request.once('aborted', onAbort)
    let size = 0, text = '', rpcId = 'invalid-request'
    try {
      const chunks: Buffer[] = []
      for await (const chunk of request) {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array)
        size += bytes.length
        if (size > 64 * 1024) { send(response, 413, { error: 'tooLarge' }); return }
        chunks.push(bytes)
      }
      text = Buffer.concat(chunks).toString('utf8')
      const decoded = clientRequestSchema.safeParse(JSON.parse(text))
      if (!decoded.success) throw new WorkspaceError('invalidRequest')
      rpcId = decoded.data.rpcId
      if (decoded.data.method !== endpoint) throw new WorkspaceError('invalidRequest')
      const value = await service.request(endpoint, decoded.data.payload, abort.signal)
      send(response, 200, { type: 'server-response', rpcId, result: { ok: true, value } })
    } catch (error) {
      const code = error instanceof WorkspaceError ? error.code : error instanceof SyntaxError ? 'invalidRequest' : 'commandFailed'
      if (code === 'commandFailed' && !(error instanceof WorkspaceError)) {
        // Log only non-secret metadata; error messages and command output may contain tokens or repository contents.
        ctx.logger.warn('github-workspace: RPC %s failed unexpectedly (%s)', endpoint, safeErrorSummary(error))
      }
      // Command output may contain credentials or private repository details.
      send(response, 200, { type: 'server-response', rpcId, result: { ok: false, error: { code, message: code, details: {} } } })
    } finally {
      request.removeListener('aborted', onAbort)
    }
  }
  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: '/github-workspace', handler }), 'github-workspace: authenticated RPC')
}
