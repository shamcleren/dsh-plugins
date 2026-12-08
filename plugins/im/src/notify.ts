import { Service, type Context } from '@deepseek-ai/cordis'
import { defineTool, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-session'
import { z } from 'zod'

const platformSchema = z.enum(['wechat', 'wecom'])
const sendRequestSchema = z.object({
  text: z.string().trim().min(1).max(16_000),
  targetId: z.string().trim().min(1).max(512).optional(),
  platform: platformSchema.optional(),
  idempotencyKey: z.string().min(1).max(200).optional(),
  source: z.string().trim().min(1).max(128).optional(),
}).strict()

const PLATFORM_ORDER: readonly IMNotifyPlatform[] = ['wechat', 'wecom']

export type IMNotifyPlatform = z.infer<typeof platformSchema>

export interface IMNotifyTarget {
  id: string
  platform: IMNotifyPlatform
  label: string
  accountId: string
}

export interface IMNotifyRequest {
  text: string
  targetId?: string
  platform?: IMNotifyPlatform
  idempotencyKey?: string
  source?: string
}

export interface IMNotifyResult {
  ok: boolean
  platform?: IMNotifyPlatform
  targetId?: string
  receiptId?: string
  error?: string
}

export interface IMNotifySendOptions {
  sessionId?: string
  signal?: AbortSignal
  defaultIdempotencyKey?: string
}

export interface IMNotifySender {
  readonly platform: IMNotifyPlatform
  listTargets(sessionId?: string): IMNotifyTarget[]
  ownsTarget?(targetId: string, sessionId?: string): boolean
  send(request: IMNotifyRequest, options?: { sessionId?: string; signal?: AbortSignal }): Promise<IMNotifyResult>
}

declare module '@deepseek-ai/cordis' {
  interface Context { imNotify: IMNotifyService }
}

function sessionPlatform(sessionId: string | undefined): IMNotifyPlatform | undefined {
  if (sessionId?.startsWith('session-wechat-')) return 'wechat'
  if (sessionId?.startsWith('session-wecom-')) return 'wecom'
  return undefined
}

/** Unified cross-platform IM notification registry and dispatcher. */
export class IMNotifyService extends Service {
  private readonly senders = new Map<IMNotifyPlatform, IMNotifySender>()

  constructor(ctx: Context) {
    super(ctx, 'imNotify')
    ctx.effect(() => () => { this.senders.clear() }, 'IM notify registry')
  }

  registerSender(sender: IMNotifySender): () => void {
    const platform = platformSchema.parse(sender.platform)
    if (this.senders.has(platform) || typeof sender.listTargets !== 'function' || typeof sender.send !== 'function') {
      throw new Error('Invalid or duplicate IM notify sender')
    }
    const owned: IMNotifySender = {
      platform,
      listTargets: sender.listTargets.bind(sender),
      ...(sender.ownsTarget === undefined ? {} : { ownsTarget: sender.ownsTarget.bind(sender) }),
      send: sender.send.bind(sender),
    }
    this.senders.set(platform, owned)
    return () => {
      if (this.senders.get(platform) === owned) this.senders.delete(platform)
    }
  }

  listTargets(sessionId?: string): IMNotifyTarget[] {
    const scoped = sessionPlatform(sessionId)
    const platforms = scoped === undefined ? PLATFORM_ORDER : [scoped]
    const targets: IMNotifyTarget[] = []
    for (const platform of platforms) {
      const sender = this.senders.get(platform)
      if (sender === undefined) continue
      try {
        for (const target of sender.listTargets(sessionId)) {
          if (target.platform !== platform) continue
          targets.push({
            id: target.id,
            platform: target.platform,
            label: target.label,
            accountId: target.accountId,
          })
        }
      } catch {
        // One adapter failing target enumeration must not break sibling platforms.
      }
    }
    return targets
  }

  async send(request: IMNotifyRequest, options?: IMNotifySendOptions): Promise<IMNotifyResult> {
    const parsed = sendRequestSchema.safeParse(request)
    if (!parsed.success) return { ok: false, error: 'invalid-request' }
    if (options?.signal?.aborted) return { ok: false, error: 'aborted' }

    const data = parsed.data
    const idempotencyKey = data.idempotencyKey
      ?? (options?.defaultIdempotencyKey && options.defaultIdempotencyKey.length <= 200
        ? options.defaultIdempotencyKey
        : undefined)
    const normalized: IMNotifyRequest = {
      text: data.text,
      ...(data.targetId === undefined ? {} : { targetId: data.targetId }),
      ...(data.platform === undefined ? {} : { platform: data.platform }),
      ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
      ...(data.source === undefined ? {} : { source: data.source }),
    }

    const scoped = sessionPlatform(options?.sessionId)
    if (scoped !== undefined && normalized.platform !== undefined && normalized.platform !== scoped) {
      return { ok: false, platform: normalized.platform, error: 'cross-platform-not-allowed' }
    }

    const chosenPlatform = normalized.platform ?? scoped
    if (chosenPlatform !== undefined) {
      const sender = this.senders.get(chosenPlatform)
      if (sender === undefined) {
        return {
          ok: false,
          platform: chosenPlatform,
          ...(normalized.targetId === undefined ? {} : { targetId: normalized.targetId }),
          error: 'platform-unavailable',
        }
      }
      return this.dispatch(sender, normalized, options)
    }

    if (normalized.targetId !== undefined) {
      const activeMatches = new Set(
        this.listTargets(options?.sessionId)
          .filter(target => target.id === normalized.targetId)
          .map(target => target.platform),
      )
      if (activeMatches.size > 1) {
        return { ok: false, targetId: normalized.targetId, error: 'target-ambiguous' }
      }
      if (activeMatches.size === 1) {
        const platform = [...activeMatches][0]!
        return this.dispatch(this.senders.get(platform)!, normalized, options)
      }
      const ownedMatches: IMNotifySender[] = []
      for (const platform of PLATFORM_ORDER) {
        const sender = this.senders.get(platform)
        if (sender?.ownsTarget?.(normalized.targetId, options?.sessionId) === true) {
          ownedMatches.push(sender)
        }
      }
      if (ownedMatches.length > 1) {
        return { ok: false, targetId: normalized.targetId, error: 'target-ambiguous' }
      }
      if (ownedMatches.length === 1) {
        return this.dispatch(ownedMatches[0]!, normalized, options)
      }
      return { ok: false, targetId: normalized.targetId, error: 'target-not-found' }
    }

    if (this.senders.size === 0) return { ok: false, error: 'no-platform-available' }

    const activePlatforms = [...new Set(this.listTargets(options?.sessionId).map(target => target.platform))]
    if (activePlatforms.length === 1) {
      return this.dispatch(this.senders.get(activePlatforms[0]!)!, normalized, options)
    }
    if (activePlatforms.length > 1) {
      return { ok: false, error: 'target-ambiguous' }
    }
    if (this.senders.size === 1) {
      const only = [...this.senders.values()][0]!
      return this.dispatch(only, normalized, options)
    }
    return { ok: false, error: 'no-active-target' }
  }

  private async dispatch(
    sender: IMNotifySender,
    request: IMNotifyRequest,
    options?: IMNotifySendOptions,
  ): Promise<IMNotifyResult> {
    try {
      const sendOptions = {
        ...(options?.sessionId === undefined ? {} : { sessionId: options.sessionId }),
        ...(options?.signal === undefined ? {} : { signal: options.signal }),
      }
      const result = await sender.send(request, sendOptions)
      return {
        ok: result.ok,
        platform: result.platform ?? sender.platform,
        ...(result.targetId === undefined ? {} : { targetId: result.targetId }),
        ...(result.receiptId === undefined ? {} : { receiptId: result.receiptId }),
        ...(result.error === undefined ? {} : { error: result.error }),
      }
    } catch (error) {
      return {
        ok: false,
        platform: sender.platform,
        ...(request.targetId === undefined ? {} : { targetId: request.targetId }),
        error: error instanceof Error ? error.message : 'send-failed',
      }
    }
  }
}

/** Register unified cross-platform model tools `im_targets` and `im_notify`. */
export function installNotifyTools(ctx: Context, notify: IMNotifyService): void {
  ctx.inject(['tools'], scope => {
    const callerSession = (exec: ToolRunContext): string | undefined => {
      let session = exec.agent?.session
      const visited = new Set<string>()
      while (session?.header.parentSession) {
        if (visited.has(session.id) || visited.size >= 64) {
          throw new Error('im: session-lineage-unavailable')
        }
        visited.add(session.id)
        const parent = session.header.parentSession
        if (sessionPlatform(String(parent)) !== undefined) return parent
        session = scope.get('sessions')?.get(parent)
        if (!session) throw new Error('im: session-lineage-unavailable')
      }
      return session?.id
    }
    const output = {
      schema: { type: 'json' as const },
      render: (_args: unknown, value: unknown) => [{ type: 'text' as const, text: JSON.stringify(value) }],
    }
    scope.tools.register(defineTool({
      name: 'im_targets',
      description: 'List active IM notification targets across connected platforms (WeChat and WeCom). Contains target id, platform, label, and accountId, never credentials. Use before im_notify when multiple platforms or targets are active. A channel session sees only its own conversation.',
      parameters: {},
      output,
      async execute(_args, exec) {
        return notify.listTargets(callerSession(exec)).map(target => ({ ...target }))
      },
    }))
    scope.tools.register(defineTool({
      name: 'im_notify',
      description: 'Send a text notification to an active IM target on WeChat or WeCom, for task results or scheduled work explicitly requested by the user. A channel session can notify only its own conversation. Use im_targets first when choosing among multiple platforms or targets. Ordinary channel replies are sent automatically.',
      parameters: {
        text: { type: 'string', required: true, description: 'Nonempty text, at most 16000 UTF-16 code units.' },
        targetId: { type: 'string', description: 'Exact target id returned by im_targets.' },
        platform: { type: 'string', enum: ['wechat', 'wecom'], description: 'Target IM platform ("wechat" or "wecom").' },
        idempotencyKey: { type: 'string', description: 'Stable key for one notification or schedule occurrence; reuse on retries.' },
        source: { type: 'string', description: 'Optional caller label identifying the workflow or feature sending the notification.' },
      },
      output,
      async execute(args, exec) {
        exec.signal.throwIfAborted()
        const sessionId = callerSession(exec)
        return {
          ...await notify.send({
            text: args.text,
            ...(args.targetId === undefined ? {} : { targetId: args.targetId }),
            ...(args.platform === undefined ? {} : { platform: args.platform as IMNotifyPlatform }),
            ...(args.idempotencyKey === undefined ? {} : { idempotencyKey: args.idempotencyKey }),
            ...(args.source === undefined ? {} : { source: args.source }),
          }, {
            ...(sessionId === undefined ? {} : { sessionId }),
            signal: exec.signal,
            defaultIdempotencyKey: String(exec.callId),
          }),
        }
      },
    }))
  })
}
