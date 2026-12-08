import { EventEmitter } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context, type Logger } from '@deepseek-ai/cordis'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import Tools from '@deepseek-ai/dsh-tools'
import type { ToolCallId } from '@deepseek-ai/dsh-llm'
import type { BaseMessage, TemplateCard, WsFrame } from '@wecom/aibot-node-sdk'
import { describe, expect, it, vi } from 'vitest'
import { apply as applyIM } from '../../src/index.js'
import { IMNotifyService, installNotifyTools } from '../../src/notify.js'
import { WeChatDelivery } from '../../src/adapters/wechat/delivery.js'
import { createWeChatNotifySender, WeChatPushService } from '../../src/adapters/wechat/push.js'
import { WeChatAccountStore } from '../../src/adapters/wechat/storage.js'
import type { WeComBotClient } from '../../src/adapters/wecom/account.js'
import type { HostApiProxy, RpcRequest } from '../../src/adapters/wecom/host-api.js'
import { conversationKeyFor, normalizeTextFrame } from '../../src/adapters/wecom/inbound.js'
import type { WeComReplyClient } from '../../src/adapters/wecom/router.js'
import { WeComRuntimeController } from '../../src/adapters/wecom/runtime.js'

class FakeWeComClient extends EventEmitter implements WeComBotClient, WeComReplyClient {
  connect = vi.fn()
  disconnect = vi.fn()
  sendMessage = vi.fn(async (_targetId: string, _body: unknown): Promise<WsFrame> => ({
    headers: { req_id: 'wecom-req-1' },
  } as WsFrame))

  async replyStream(): Promise<WsFrame> { return {} as WsFrame }
  async replyStreamNonBlocking(): Promise<WsFrame | 'skipped'> { return {} as WsFrame }
  async updateTemplateCard(_frame: unknown, _templateCard: TemplateCard): Promise<WsFrame> { return {} as WsFrame }
  async uploadMedia(): Promise<{ media_id: string }> { return { media_id: 'media-1' } }
  async sendMediaMessage(): Promise<WsFrame> { return {} as WsFrame }
}

function logger(): Logger {
  return {
    debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), success: vi.fn(),
  } as unknown as Logger
}

function weComApi(): HostApiProxy {
  return {
    workspace: { list: vi.fn(), create: vi.fn(), rename: vi.fn() },
    presets: { list: vi.fn() },
    sessions: {
      list: vi.fn(), create: vi.fn(), history: vi.fn(), prompt: vi.fn(),
      cancel: vi.fn(), models: vi.fn(), selectModel: vi.fn(),
    },
    events: {
      async *mux(_request: RpcRequest<Record<string, never>>, signal: AbortSignal) {
        await new Promise<void>(resolve => {
          if (signal.aborted) resolve()
          else signal.addEventListener('abort', () => resolve(), { once: true })
        })
      },
    },
    respond: vi.fn(),
  } as unknown as HostApiProxy
}

function inboundWeComFrame(overrides: Partial<{
  msgid: string; userid: string; chattype: 'single' | 'group'; chatid?: string; text: string
}> = {}): WsFrame<BaseMessage> {
  const chattype = overrides.chattype ?? 'single'
  return {
    headers: { req_id: overrides.msgid ?? 'req-1' },
    body: {
      msgid: overrides.msgid ?? 'msg-1',
      aibotid: 'fixture-bot',
      chattype,
      ...(chattype === 'group' ? { chatid: overrides.chatid ?? 'group-1' } : {}),
      from: { userid: overrides.userid ?? 'user-1' },
      msgtype: 'text',
      text: { content: overrides.text ?? '/help' },
    } as unknown as BaseMessage,
  }
}

describe('IMNotifyService and unified IM notification tools', () => {
  it('routes notifications across WeChat and WeCom, detects ambiguity, and surfaces structured errors', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'im-notify-unified-'))
    const store = await WeChatAccountStore.open(directory)
    const wechatAccount = { accountId: 'wx-acc', userId: 'wx-owner', token: 'fixture-token', baseUrl: 'https://example.invalid' }
    await store.saveAccount(wechatAccount)
    await store.saveContextToken('wx-acc', 'wx-owner', 'fixture-context')
    const delivery = await WeChatDelivery.open(directory, store,
      { current: (_key, fallback) => fallback }, () => ['wx-acc'], vi.fn())

    const wecomClient = new FakeWeComClient()
    const wecomRuntime = new WeComRuntimeController({
      api: weComApi(),
      logger: logger(),
      resolveCredentials: async () => ({ botId: 'fixture-bot', secret: 'fixture-secret' }),
      createClient: () => wecomClient,
      prepareContext: async () => ({
        defaultWorkspace: { workspaceId: 'ws-wecom', title: '企微', path: '/tmp/wecom', sessionIds: [] },
        bindings: { current: (_key, fallback) => fallback, list: (_key, fallback) => [fallback], set: async () => undefined },
      }),
      writeSettings: async () => undefined,
    })

    const ctx = new Context()
    try {
      await ctx.plugin(SystemPrompt)
      await ctx.plugin(Tools)
      const imFiber = await ctx.plugin({ apply: applyIM })
      const push = new WeChatPushService(ctx, delivery)
      const removeWeChat = ctx.imNotify.registerSender(createWeChatNotifySender(push))
      const removeWeCom = ctx.imNotify.registerSender({
        platform: 'wecom',
        listTargets: sessionId => wecomRuntime.listNotifyTargets(sessionId),
        ownsTarget: (targetId, sessionId) => wecomRuntime.ownsNotifyTarget(targetId, sessionId),
        send: (request, options) => wecomRuntime.sendNotification(request, options),
      })

      // Invalid requests fail closed without touching adapters.
      await expect(ctx.imNotify.send({ text: '   ' })).resolves.toEqual({ ok: false, error: 'invalid-request' })

      // Before either platform has active targets, WeCom is disconnected and WeChat needs a message.
      expect(ctx.imNotify.listTargets()).toEqual([])
      await expect(ctx.imNotify.send({ text: 'alert', platform: 'wecom' })).resolves.toMatchObject({
        ok: false, platform: 'wecom', error: 'disconnected',
      })
      await expect(ctx.imNotify.send({ text: 'alert', platform: 'wechat' })).resolves.toMatchObject({
        ok: false, platform: 'wechat', error: 'recipient-unavailable',
      })

      // Connect and authenticate WeCom bot — still no active chat target, so never fabricate delivery.
      wecomRuntime.update({ connectionEnabled: true, name: '研发助手', allowedUsers: ['user-1'] })
      await wecomRuntime.ready()
      wecomClient.emit('authenticated')
      await expect(ctx.imNotify.send({ text: 'alert', platform: 'wecom' })).resolves.toMatchObject({
        ok: false, platform: 'wecom', error: 'no-active-target',
      })

      // Unauthorized WeCom user is NOT recorded as an active notify target.
      wecomClient.emit('message.text', inboundWeComFrame({ msgid: 'msg-unauth', userid: 'intruder' }))
      await new Promise(resolve => setTimeout(resolve, 20))
      expect(ctx.imNotify.listTargets()).toEqual([])

      // Authorized WeCom user messages the bot -> becomes an active target!
      const singleFrame = inboundWeComFrame({ msgid: 'msg-ok', userid: 'user-1', text: '/help' })
      wecomClient.emit('message.text', singleFrame)
      await vi.waitFor(() => expect(ctx.imNotify.listTargets()).toHaveLength(1))
      const wecomTarget = ctx.imNotify.listTargets()[0]!
      expect(wecomTarget).toMatchObject({
        id: 'wecom:default:user-1',
        platform: 'wecom',
        accountId: 'default',
      })
      expect(wecomTarget.label).toContain('研发助手')

      // With only WeCom active, omitting platform routes cleanly to WeCom.
      const firstSend = await ctx.imNotify.send({ text: 'Build finished', idempotencyKey: 'job-1', source: 'ci' })
      expect(firstSend).toEqual({
        ok: true, platform: 'wecom', targetId: 'wecom:default:user-1', receiptId: 'wecom-req-1',
      })
      expect(wecomClient.sendMessage).toHaveBeenCalledTimes(1)
      expect(wecomClient.sendMessage).toHaveBeenCalledWith('user-1', {
        msgtype: 'markdown', markdown: { content: 'Build finished' },
      })

      // Reusing the same idempotencyKey returns cached receipt without double-sending; changing text conflicts.
      await expect(ctx.imNotify.send({ text: 'Build finished', platform: 'wecom', idempotencyKey: 'job-1' }))
        .resolves.toEqual(firstSend)
      expect(wecomClient.sendMessage).toHaveBeenCalledTimes(1)
      await expect(ctx.imNotify.send({ text: 'Different text', platform: 'wecom', idempotencyKey: 'job-1' }))
        .resolves.toMatchObject({ ok: false, platform: 'wecom', error: 'idempotency-conflict' })

      // Activate WeChat peer via inbound observation -> now BOTH platforms have active targets!
      await delivery.observe(wechatAccount, 'wx-owner', 'wx-msg-1')
      const allTargets = ctx.imNotify.listTargets()
      expect(allTargets.map(t => t.platform)).toEqual(['wechat', 'wecom'])
      const wechatTarget = allTargets.find(t => t.platform === 'wechat')!

      // Omitting platform/targetId when both platforms are active fails closed as target-ambiguous.
      await expect(ctx.imNotify.send({ text: 'ambiguous' })).resolves.toEqual({
        ok: false, error: 'target-ambiguous',
      })

      // Explicit targetId routes to WeChat through persistent outbox.
      const wxResult = await ctx.imNotify.send({
        text: 'Scan complete', targetId: wechatTarget.id, idempotencyKey: 'scan-1', source: 'security-scan',
      })
      expect(wxResult).toMatchObject({
        ok: true, platform: 'wechat', targetId: wechatTarget.id, receiptId: expect.any(String),
      })
      expect(push.status(wxResult.receiptId!).status).toBe('queued')

      // Model tools `im_targets` and `im_notify` work through the official DSH tools pipeline.
      await vi.waitFor(() => {
        expect(ctx.tools.get('im_targets')).toBeDefined()
        expect(ctx.tools.get('im_notify')).toBeDefined()
      })
      const call = (name: string, args: unknown, callId = name) => ctx.tools.execute({
        name, arguments: args, callId: callId as ToolCallId, signal: new AbortController().signal,
      })

      const listed = await call('im_targets', {})
      expect(listed.isError).toBe(false)
      expect(listed.value).toEqual(allTargets)

      // Channel sessions are scoped strictly to their own conversation and cannot cross platforms.
      const wecomKey = conversationKeyFor(normalizeTextFrame(singleFrame))
      const wecomSession = `session-wecom-${wecomKey}`
      const imTargetsTool = ctx.tools.get('im_targets')!
      const imNotifyTool = ctx.tools.get('im_notify')!
      await expect(imTargetsTool.execute({}, {
        agent: { session: { id: 'child', header: { parentSession: wecomSession } } },
      } as never)).resolves.toEqual([wecomTarget])
      await expect(imTargetsTool.execute({}, {
        agent: { session: { id: 'child', header: { parentSession: 'missing-parent' } } },
      } as never)).rejects.toThrow('session-lineage-unavailable')
      await expect(imNotifyTool.execute({ text: 'cross', platform: 'wechat' }, {
        callId: 'cross-1',
        signal: new AbortController().signal,
        agent: { session: { id: wecomSession, header: {} } },
      } as never)).resolves.toEqual({
        ok: false, platform: 'wechat', error: 'cross-platform-not-allowed',
      })

      // `tools/pre-execute` denial gate blocks `im_notify`.
      const denyGate = ctx.on('tools/pre-execute', async (exec, next) =>
        exec.name === 'im_notify' ? { kind: 'deny' as const, reason: 'policy denied' } : next())
      expect((await call('im_notify', { text: 'blocked', platform: 'wecom' })).isError).toBe(true)
      denyGate()

      // Long WeCom notification splits cleanly across > 4096 UTF-8 bytes.
      wecomClient.sendMessage.mockClear()
      const longText = '中'.repeat(2_000)
      const splitResult = await call('im_notify', { text: longText, platform: 'wecom', idempotencyKey: 'long-1' })
      expect(splitResult.isError).toBe(false)
      expect(splitResult.value).toMatchObject({ ok: true, platform: 'wecom' })
      expect(wecomClient.sendMessage.mock.calls.length).toBeGreaterThan(1)

      // WeCom transport failure returns structured { ok: false, error } without fabricating delivery.
      wecomClient.sendMessage.mockRejectedValueOnce(new Error('ws-send-timeout'))
      await expect(ctx.imNotify.send({ text: 'will fail', platform: 'wecom' })).resolves.toEqual({
        ok: false, platform: 'wecom', targetId: 'wecom:default:user-1', error: 'ws-send-timeout',
      })

      removeWeChat()
      removeWeCom()
      await imFiber.dispose()
      await vi.waitFor(() => {
        expect(ctx.tools.get('im_targets')).toBeUndefined()
        expect(ctx.tools.get('im_notify')).toBeUndefined()
      })
      expect(ctx.get('imNotify')).toBeUndefined()
    } finally {
      await wecomRuntime.stop()
      await ctx.fiber.dispose()
      await delivery.stop()
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('prevents duplicate sender registration and handles absent or broken senders safely', async () => {
    const ctx = new Context()
    const notify = new IMNotifyService(ctx)
    installNotifyTools(ctx, notify)
    try {
      await expect(notify.send({ text: 'hello' })).resolves.toEqual({ ok: false, error: 'no-platform-available' })
      await expect(notify.send({ text: 'hello', platform: 'wechat' })).resolves.toEqual({
        ok: false, platform: 'wechat', error: 'platform-unavailable',
      })

      const remove = notify.registerSender({
        platform: 'wechat',
        listTargets: () => { throw new Error('boom') },
        send: async () => { throw new Error('send-boom') },
      })
      expect(() => notify.registerSender({
        platform: 'wechat',
        listTargets: () => [],
        send: async () => ({ ok: true }),
      })).toThrow(/duplicate/i)

      // Broken listTargets does not throw; broken send returns structured failure.
      expect(notify.listTargets()).toEqual([])
      await expect(notify.send({ text: 'hello', platform: 'wechat' })).resolves.toEqual({
        ok: false, platform: 'wechat', error: 'send-boom',
      })
      await expect(notify.send({ text: 'hello', targetId: 'unknown-id' })).resolves.toEqual({
        ok: false, targetId: 'unknown-id', error: 'target-not-found',
      })

      remove()
      expect(notify.listTargets()).toEqual([])
    } finally {
      await ctx.fiber.dispose()
    }
  })
})
