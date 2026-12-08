import type { Logger } from '@deepseek-ai/cordis'
import type { IMNotifyRequest, IMNotifyResult, IMNotifyTarget } from '../../notify.js'
import type { Config, WeComCredentials, WeComSettingsPatch } from './config.js'
import { configuredBots, resolveRuntimeConfig } from './config.js'
import { WeComBotAccount } from './account.js'
import type { WeComBotClient } from './account.js'
import type { HostApiProxy } from './host-api.js'
import { WeComConversationRouter } from './router.js'
import type { WeComReplyClient } from './router.js'
import type { ChannelApprovalAnswer, ChannelApprovalRequest, RouterRuntimeContext } from './router.js'
import { IdleSleepAssertion } from './wake.js'

type RuntimeClient = WeComBotClient & WeComReplyClient

interface ActiveConnection {
  key: string
  labelKey: string
  account: WeComBotAccount
  router: WeComConversationRouter
  wake: IdleSleepAssertion | undefined
}

export interface WeComRuntimeOptions {
  api: HostApiProxy
  logger: Logger
  resolveCredentials(config: Config): Promise<WeComCredentials | undefined>
  createClient(credentials: WeComCredentials): RuntimeClient
  prepareContext(config: Config & { id?: string }): Promise<RouterRuntimeContext>
  /** Persist a channel policy change made from a chat command. */
  writeSettings(section: WeComSettingsPatch, botId?: string): Promise<void>
}

/** Keep the Bot connection synchronized with live settings and credentials. */
class SingleBotRuntimeController {
  private failed = false
  private desired: Config = {}
  private generation = 0
  private stopped = false
  private active: ActiveConnection | undefined
  private tail: Promise<void> = Promise.resolve()
  /** Keeps one unconfigured streak from repeating the same warning on every reconcile. */
  private warnedUnconfigured = false

  constructor(private readonly options: WeComRuntimeOptions, readonly botId = 'default') {}

  private botLabel(): string {
    const named = this.desired.name?.trim()
    return named ? named : (this.botId === 'default' ? '默认机器人' : this.botId)
  }

  state(): 'waiting' | 'starting' | 'running' | 'failed' { return this.active?.account.state() ?? (this.failed ? 'failed' : 'waiting') }

  notifyTargets(sessionId?: string): Array<{ id: string; conversationId: string; label: string; accountId: string; lastSeenAt: number }> {
    if (this.active === undefined || this.active.account.state() !== 'running') return []
    const botLabel = this.botLabel()
    return this.active.router.recentChatTargets(sessionId).map(target => ({
      id: `wecom:${this.botId}:${target.conversationId}`,
      conversationId: target.conversationId,
      label: target.chatType === 'group'
        ? `WeCom group ${target.conversationId} (${botLabel})`
        : `WeCom ${target.conversationId} (${botLabel})`,
      accountId: this.botId,
      lastSeenAt: target.lastSeenAt,
    }))
  }

  async sendNotification(conversationId: string, text: string, signal?: AbortSignal): Promise<{ receiptId: string }> {
    if (this.active === undefined || this.active.account.state() !== 'running') {
      throw new Error('disconnected')
    }
    return this.active.router.sendNotification(conversationId, text, signal)
  }

  async ready(): Promise<void> { await this.tail }

  update(config: Config): void {
    if (this.stopped) return
    this.failed = false
    this.desired = config
    const generation = ++this.generation
    this.tail = this.tail.then(() => this.reconcile(generation)).catch((error: unknown) => {
      this.failed = true
      this.options.logger.error(error)
    })
  }

  /** Whether the live channel router owns this exact session turn. */
  routesSession(sessionId: string): boolean {
    return this.active?.router.routesSession(sessionId) === true
  }

  observesSession(sessionId: string): boolean {
    return this.active?.router.observesSession(sessionId) === true
  }

  ownsSession(sessionId: string): boolean {
    return this.active?.router.ownsSession(sessionId) === true
  }

  rolePromptForSession(sessionId: string): string | undefined {
    return this.active?.router.rolePromptForSession(sessionId)
  }

  /** Present an approval through the live channel router. */
  async requestApproval(request: ChannelApprovalRequest): Promise<ChannelApprovalAnswer | undefined> {
    return await this.active?.router.requestApproval(request)
  }

  async stop(): Promise<void> {
    if (this.stopped) return
    this.stopped = true
    this.generation += 1
    await this.tail
    await this.stopActive()
  }

  private async reconcile(generation: number): Promise<void> {
    const config = this.desired
    const credentials = await this.options.resolveCredentials(config)
    if (this.stopped || generation !== this.generation) return
    if (credentials === undefined) {
      await this.stopActive()
      if (!this.warnedUnconfigured) {
        this.warnedUnconfigured = true
        this.options.logger.warn('wecom-aibot: Bot ID or secret is not configured; the Bot stays offline')
      }
      return
    }
    this.warnedUnconfigured = false
    // The preset is deliberately outside the key: `/preset` persists through the
    // settings service, which reconciles us back synchronously, and tearing the
    // socket down there would drop the command's own reply mid-flight.
    const { agentPreset, rolePrompt, ...connectionPolicy } = resolveRuntimeConfig(config)
    const key = JSON.stringify([
      credentials,
      connectionPolicy,
      config.workspaceId,
      config.preventIdleSleep,
      config.resolveGroupNames === true,
    ])
    const labelKey = JSON.stringify([config.name, config.workspaceName])
    if (this.active?.key === key) {
      if (this.active.labelKey !== labelKey) {
        const context = await this.options.prepareContext(config)
        if (this.stopped || generation !== this.generation) return
        this.active.router.setDefaultWorkspace(context.defaultWorkspace)
        this.active.labelKey = labelKey
      }
      this.active.router.setAgentPreset(agentPreset)
      this.active.router.setRolePrompt(rolePrompt)
      return
    }
    await this.stopActive()
    if (this.stopped || generation !== this.generation) return
    await this.startActive(key, credentials, config, generation)
  }

  private async startActive(key: string, credentials: WeComCredentials, config: Config, generation: number): Promise<void> {
    const context = await this.options.prepareContext(config)
    if (this.stopped || generation !== this.generation) return
    const client = this.options.createClient(credentials)
    const router = new WeComConversationRouter(
      this.options.api,
      client,
      this.options.logger,
      resolveRuntimeConfig(config),
      context,
      section => this.options.writeSettings(section),
    )
    const account = new WeComBotAccount(
      client,
      this.options.logger,
      frame => { router.accept(frame) },
      frame => { router.acceptTemplateCardEvent(frame) },
    )
    const wake = await IdleSleepAssertion.start(config.preventIdleSleep === true)
    if (this.stopped || generation !== this.generation) { await wake?.stop(); return }
    router.start()
    try {
      account.start()
    } catch (error) {
      await router.stop()
      await wake?.stop()
      throw error
    }
    this.active = { key, labelKey: JSON.stringify([config.name, config.workspaceName]), account, router, wake }
  }

  private async stopActive(): Promise<void> {
    const active = this.active
    if (active === undefined) return
    this.active = undefined
    active.account.stop()
    await active.router.stop()
    await active.wake?.stop()
  }
}

/** Reconcile independent connections; a missing credential only takes its own Bot offline. */
export class WeComRuntimeController {
  private readonly bots = new Map<string, SingleBotRuntimeController>()
  private readonly credentials = new Map<string, WeComCredentials | undefined>()
  private readonly notifyReceipts = new Map<string, { targetId: string; text: string; receiptId: string }>()
  private tail: Promise<void> = Promise.resolve()
  private stopped = false
  constructor(private readonly options: WeComRuntimeOptions) {}

  state(): { status: 'waiting' | 'starting' | 'running' | 'failed'; accounts: number } {
    const states = [...this.bots.values()].map(bot => bot.state())
    const status = states.includes('failed') ? 'failed' : states.includes('running') ? 'running' : states.includes('starting') ? 'starting' : 'waiting'
    return { status, accounts: states.filter(state => state === 'running').length }
  }

  async ready(): Promise<void> {
    await this.tail
    await Promise.all([...this.bots.values()].map(bot => bot.ready()))
  }

  update(config: Config): void {
    if (this.stopped) return
    // Validate the complete roster before retiring any current connection.
    let roster: ReturnType<typeof configuredBots>
    try { roster = config.connectionEnabled === false ? [] : configuredBots(config) }
    catch (error) { this.options.logger.error(error); return }
    const legacy = config.bots === undefined
    this.tail = this.tail.then(async () => {
      if (this.stopped) return
      const keyFor = (id: string) => `${legacy ? 'legacy' : 'bot'}:${id}`
      const ids = new Set(roster.map(bot => keyFor(bot.id)))
      const resolved = await Promise.allSettled(roster.map(entry => this.options.resolveCredentials(entry)))
      if (this.stopped) return
      const counts = new Map<string, number>()
      for (const result of resolved) if (result.status === 'fulfilled' && result.value !== undefined) {
        counts.set(result.value.botId, (counts.get(result.value.botId) ?? 0) + 1)
      }
      for (const [index, entry] of roster.entries()) {
        const result = resolved[index]
        const credentials = result?.status === 'fulfilled' ? result.value : undefined
        const duplicate = credentials !== undefined && (counts.get(credentials.botId) ?? 0) > 1
        if (duplicate) this.options.logger.error('wecom-aibot: the same Bot account cannot be connected twice')
        else if (result?.status === 'rejected') this.options.logger.error('wecom-aibot: credential resolution failed')
        this.credentials.set(keyFor(entry.id), duplicate ? undefined : credentials)
      }
      for (const [id, bot] of this.bots) if (!ids.has(id)) {
        this.bots.delete(id)
        this.credentials.delete(id)
        await bot.stop()
      }
      for (const entry of roster) {
        let bot = this.bots.get(keyFor(entry.id))
        if (bot === undefined) {
          bot = new SingleBotRuntimeController({ ...this.options,
            resolveCredentials: async () => this.credentials.get(keyFor(entry.id)),
            writeSettings: section => this.options.writeSettings(section, legacy ? undefined : entry.id),
          }, entry.id)
          this.bots.set(keyFor(entry.id), bot)
        }
        bot.update(entry)
      }
    }).catch((error: unknown) => { this.options.logger.error(error) })
  }
  routesSession(id: string): boolean { return [...this.bots.values()].some(bot => bot.routesSession(id)) }
  observesSession(id: string): boolean { return [...this.bots.values()].some(bot => bot.observesSession(id)) }
  ownsSession(id: string): boolean { return [...this.bots.values()].some(bot => bot.ownsSession(id)) }
  rolePromptForSession(sessionId: string): string | undefined {
    for (const bot of this.bots.values()) {
      const prompt = bot.rolePromptForSession(sessionId)
      if (prompt !== undefined) return prompt
    }
    return undefined
  }

  async requestApproval(request: ChannelApprovalRequest): Promise<ChannelApprovalAnswer | undefined> {
    for (const bot of this.bots.values()) {
      const answer = await bot.requestApproval(request)
      if (answer !== undefined) return answer
    }
    return undefined
  }

  listNotifyTargets(sessionId?: string): IMNotifyTarget[] {
    return this.activeNotifyCandidates(sessionId).map(({ id, label, accountId }) => ({
      id,
      platform: 'wecom' as const,
      label,
      accountId,
    }))
  }

  ownsNotifyTarget(targetId: string, sessionId?: string): boolean {
    if (targetId.startsWith('wecom:')) return true
    return this.activeNotifyCandidates(sessionId)
      .some(candidate => candidate.id === targetId || candidate.conversationId === targetId)
  }

  async sendNotification(
    request: IMNotifyRequest,
    options?: { sessionId?: string; signal?: AbortSignal },
  ): Promise<IMNotifyResult> {
    if (this.stopped) return { ok: false, platform: 'wecom', error: 'disconnected' }
    if (options?.signal?.aborted) return { ok: false, platform: 'wecom', error: 'aborted' }

    const dedupeKey = request.idempotencyKey === undefined
      ? undefined
      : JSON.stringify([options?.sessionId ?? 'service', request.idempotencyKey])
    if (dedupeKey !== undefined) {
      const previous = this.notifyReceipts.get(dedupeKey)
      if (previous !== undefined) {
        const sameTarget = request.targetId === undefined
          || previous.targetId === request.targetId
          || previous.targetId.endsWith(`:${request.targetId}`)
        if (previous.text !== request.text || !sameTarget) {
          return { ok: false, platform: 'wecom', error: 'idempotency-conflict' }
        }
        return { ok: true, platform: 'wecom', targetId: previous.targetId, receiptId: previous.receiptId }
      }
    }

    const runningBots = [...this.bots.values()].filter(bot => bot.state() === 'running')
    if (runningBots.length === 0) {
      return {
        ok: false,
        platform: 'wecom',
        ...(request.targetId === undefined ? {} : { targetId: request.targetId }),
        error: 'disconnected',
      }
    }

    const candidates = this.activeNotifyCandidates(options?.sessionId)
    let chosen: (typeof candidates)[number] | undefined

    if (request.targetId !== undefined) {
      chosen = candidates.find(candidate => candidate.id === request.targetId)
      if (chosen === undefined) {
        const byConversation = candidates.filter(candidate => candidate.conversationId === request.targetId)
        if (byConversation.length > 1) {
          return { ok: false, platform: 'wecom', targetId: request.targetId, error: 'target-ambiguous' }
        }
        chosen = byConversation[0]
      }
      if (chosen === undefined) {
        const explicitBot = request.targetId.startsWith('wecom:') ? request.targetId.split(':')[1] : undefined
        const disconnectedBot = explicitBot !== undefined
          && [...this.bots.values()].some(bot => bot.botId === explicitBot && bot.state() !== 'running')
        return {
          ok: false,
          platform: 'wecom',
          targetId: request.targetId,
          error: disconnectedBot ? 'disconnected' : 'target-unavailable',
        }
      }
    } else {
      if (options?.sessionId?.startsWith('session-wecom-') && candidates.length === 0) {
        return { ok: false, platform: 'wecom', error: 'unbound-channel-session' }
      }
      chosen = candidates[0]
      if (chosen === undefined) {
        return { ok: false, platform: 'wecom', error: 'no-active-target' }
      }
    }

    try {
      const { receiptId } = await chosen.bot.sendNotification(chosen.conversationId, request.text, options?.signal)
      if (dedupeKey !== undefined) {
        this.notifyReceipts.set(dedupeKey, { targetId: chosen.id, text: request.text, receiptId })
        if (this.notifyReceipts.size > 500) {
          const oldest = this.notifyReceipts.keys().next().value
          if (oldest !== undefined) this.notifyReceipts.delete(oldest)
        }
      }
      return { ok: true, platform: 'wecom', targetId: chosen.id, receiptId }
    } catch (error) {
      return {
        ok: false,
        platform: 'wecom',
        targetId: chosen.id,
        error: error instanceof Error ? error.message : 'send-failed',
      }
    }
  }

  private activeNotifyCandidates(sessionId?: string) {
    const candidates: Array<{
      id: string
      conversationId: string
      label: string
      accountId: string
      lastSeenAt: number
      bot: SingleBotRuntimeController
    }> = []
    for (const bot of this.bots.values()) {
      for (const target of bot.notifyTargets(sessionId)) {
        candidates.push({ ...target, bot })
      }
    }
    candidates.sort((left, right) => right.lastSeenAt - left.lastSeenAt)
    return candidates
  }

  async stop(): Promise<void> {
    if (this.stopped) return
    this.stopped = true
    await this.tail
    await Promise.all([...this.bots.values()].map(bot => bot.stop()))
    this.bots.clear()
    this.credentials.clear()
    this.notifyReceipts.clear()
  }
}
