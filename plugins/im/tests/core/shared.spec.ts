import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import ApprovalService, { type ApprovalRequest } from '@deepseek-ai/dsh-user-approval'
import { describe, expect, it, vi } from 'vitest'
import { installChannelApproval } from '../../src/core/approval.js'
import {
  createChannelIdentity,
  formatChannelTitle,
  isPrefixedChannelSession,
} from '../../src/core/channel-identity.js'
import type { HostApiProxy, HostWorkspace, RpcRequest, RpcResponse } from '../../src/core/host-api.js'
import { IdleSleepAssertion } from '../../src/core/wake.js'
import { ensureChannelWorkspace, resolveChannelDefaultWorkspace } from '../../src/core/workspace.js'

function approvalRequest() {
  const events: Array<{ type: string; data: Record<string, unknown> }> = [{ type: 'turn/start', data: {} }]
  return {
    agent: {
      id: 'session-demo-1',
      session: {
        snapshotEvents: () => events,
        get seq() { return events.length },
        eventAt: (seq: number) => events[seq],
        append(type: string, data: Record<string, unknown>) { events.push({ type, data }) },
      },
    },
    toolName: 'bash',
    callId: 'call-1',
  } as unknown as ApprovalRequest
}

function okResponse<T>(request: RpcRequest<unknown>, value: T): RpcResponse<T> {
  return { rpcId: request.rpcId, result: { ok: true, value } }
}

describe('shared core modules', () => {
  it('returns undefined when IdleSleepAssertion is disabled', async () => {
    await expect(IdleSleepAssertion.start(false)).resolves.toBeUndefined()
  })

  it('provides reusable channel identity helpers and title prefixing', async () => {
    expect(isPrefixedChannelSession('session-demo-', 'session-demo-1')).toBe(true)
    expect(isPrefixedChannelSession('session-demo-', 'session-other-1')).toBe(false)
    expect(formatChannelTitle('【示例】', '任务')).toBe('【示例】任务')
    expect(formatChannelTitle('【示例】', '【示例】任务')).toBe('【示例】任务')
    expect(formatChannelTitle('【示例】', '   ')).toBe('【示例】新会话')

    const identity = createChannelIdentity({
      channelName: 'demo',
      titleMark: '【示例】',
      sessionPrefix: 'session-demo-',
    })
    const ctx = new Context()
    const rename = vi.fn(async ({ title }: { title: string }) => ({ title, seq: 1 }))
    ctx.provide('sessionController', { rename } as never)
    identity.installChannelTitle(ctx, { warn: vi.fn() })
    ctx.emit('session/event', { id: 'session-demo-abc' } as never, {
      type: 'session/title', seq: 1, data: { title: '分析日志' },
    } as never)
    await vi.waitFor(() => {
      expect(rename).toHaveBeenCalledWith(expect.objectContaining({ title: '【示例】分析日志' }))
    })
    await ctx.fiber.dispose()
  })

  it('installs shared channel approval waterfall with scoped ownership and unload cancellation', async () => {
    const ctx = new Context()
    await ctx.plugin(ApprovalService, { policy: 'ask' })
    const present = vi.fn(() => new Promise<undefined>(() => {}))
    const fiber = await ctx.plugin({
      apply(scope: Context) {
        installChannelApproval(scope, id => id === 'session-demo-1', present, 'demo')
      },
    })
    const pending = ctx.approval.request(approvalRequest())
    await vi.waitFor(() => expect(present).toHaveBeenCalledOnce())
    await fiber.dispose()
    await expect(pending).resolves.toBe('cancelled')
    await ctx.fiber.dispose()
  })

  it('bootstraps and resolves channel workspaces through shared core helpers', async () => {
    const home = await mkdtemp(join(tmpdir(), 'im-core-workspace-'))
    const fallbackPath = join(home, 'workspaces', 'demo')
    const workspace: HostWorkspace = { workspaceId: 'ws-demo', path: fallbackPath, title: '示例工作区', sessionIds: [] }
    const list = vi.fn(async (request: RpcRequest<Record<string, never>>) =>
      okResponse(request, { items: [workspace], archivedSessionIds: [] }))
    const create = vi.fn(async (request: RpcRequest<{ path: string }>) =>
      okResponse(request, { workspace, created: true }))
    const rename = vi.fn(async (request: RpcRequest<{ workspaceId: string; title: string }>) =>
      okResponse(request, { workspace }))
    const api = { workspace: { list, create, rename } } as unknown as HostApiProxy

    try {
      await expect(ensureChannelWorkspace(api, {
        rpcPrefix: 'demo-ws', errorPrefix: 'demo', dshHome: home, path: fallbackPath, title: '示例工作区',
      })).resolves.toBe('ws-demo')

      await expect(resolveChannelDefaultWorkspace(api, {
        rpcPrefix: 'demo-ws', errorPrefix: 'demo', dshHome: home, path: fallbackPath, title: '示例工作区',
      })).resolves.toEqual(workspace)

      await expect(resolveChannelDefaultWorkspace(api, {
        rpcPrefix: 'demo-ws', errorPrefix: 'demo', dshHome: home, path: fallbackPath, title: '示例工作区',
        workspaceId: 'ws-missing',
      })).rejects.toThrow('demo: configured workspace "ws-missing" was not found')
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })
})
