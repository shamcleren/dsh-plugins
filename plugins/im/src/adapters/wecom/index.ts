import type {} from '@deepseek-ai/cordis-plugin-loader'
import type {} from '../../hub.js'
import type {} from '../../notify.js'
import type { Config as PlainConfig } from './config.js'
import { type Volatile, type Context } from '@deepseek-ai/cordis'
import { installChannelApproval } from './approval.js'
import { installChannelTitle } from './channel-title.js'
import type {} from '@deepseek-ai/dsh-attachment'
import type {} from '@deepseek-ai/dsh-settings'
import type {} from '@deepseek-ai/dsh-api-workspace-files'
import { WSClient } from '@wecom/aibot-node-sdk'
import { Config as ConfigSchema, configuredBots, DEFAULT_BOT_ID_ENV, DEFAULT_SECRET_ENV, DEFAULT_WORKSPACE_NAME } from './config.js'
import type { WeComSettingsPatch } from './config.js'
import { onCredentialsUpdated, resolveCredentials } from './credentials.js'
import { createHostApi } from './host-api.js'
import { channelWorkspaceTitle } from '../../core/workspace-title.js'
import { WeComRuntimeController } from './runtime.js'
import { WeComGroupDirectory } from './group-directory.js'
import { WeComSessionSources } from './session-source.js'
import { ConversationBindings } from './bindings.js'
import { resolveDefaultWorkspace } from './workspace.js'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { join } from 'node:path'
import { createPresentedFileReader } from './files.js'

export { WeComBotAccount } from './account.js'
export type { WeComBotClient } from './account.js'
export const Config = ConfigSchema.volatile()
export {
  DEFAULT_BOT_ID_ENV,
  DEFAULT_SECRET_ENV,
  DEFAULT_THINKING_TEXT,
  DEFAULT_TURN_TIMEOUT_MS,
  DEFAULT_WORKSPACE_NAME,
} from './config.js'
export type {
  Config as WeComAiBotConfig,
  WeComCredentials,
} from './config.js'

/** Stable Cordis plugin name. */
export const name = 'wecom-aibot'

/** Host gateway required for durable session and turn orchestration. */
export const inject = ['sessionController', 'workspaceRegistry', 'sessions']

/** User-settings namespace that keeps this installed plugin configurable while disconnected. */
export const WECOM_AIBOT_SETTINGS_NAMESPACE = 'wecom-aibot'

/** Connect one configured WeCom Bot for the lifetime of this plugin fiber. */
export function apply(ctx: Context, config: PlainConfig | Volatile<PlainConfig>): void {
  const api = createHostApi(ctx,
    sessionId => runtime.routesSession(sessionId),
    sessionId => runtime.observesSession(sessionId))
  const logger = ctx.logger(name)
  const readPresentedFile = createPresentedFileReader(ctx)
  installChannelTitle(ctx, logger)
  // Cloning detaches the validated readonly snapshot for existing mutable config consumers.
  const settings = (): PlainConfig => ('get' in config) ? structuredClone(config.get()) as PlainConfig : config
  const sources = new WeComSessionSources()
  const directory = new WeComGroupDirectory()
  let bindings: Promise<ConversationBindings> | undefined
  const bindingStore = (): Promise<ConversationBindings> => {
    bindings ??= ConversationBindings.open(join(
      resolveDshHome(), 'channels', 'wecom-aibot', 'bindings.json'))
    return bindings
  }
  // Commands that change channel policy write this plugin's own settings section
  // rather than any global default, so a chat-side switch stays inside WeCom.
  let writeSettings: ((section: WeComSettingsPatch, botId?: string) => Promise<void>) | undefined
  // Outbound images need the stored bytes; a deployment without the store keeps
  // working and reports the images it could not send.
  let attachments: Context['attachments'] | undefined
  const runtime = new WeComRuntimeController({
    api,
    logger,
    writeSettings: async (section, botId) => {
      if (writeSettings === undefined) throw new Error('this deployment has no writable settings provider')
      await writeSettings(section, botId)
    },
    resolveCredentials: next => resolveCredentials(ctx, next),
    createClient: credentials => new WSClient(credentials),
    prepareContext: async current => ({
      bindings: await bindingStore(),
      sources,
      questionNames: message => sources.questionNames(message, current.resolveGroupNames ? directory : undefined),
      defaultWorkspace: await resolveDefaultWorkspace(
        api,
        resolveDshHome(),
        current.workspaceId,
        channelWorkspaceTitle('企业微信', current.name ?? (current.workspaceName !== DEFAULT_WORKSPACE_NAME ? current.workspaceName : undefined),
          current.id === undefined || current.id === 'default' ? '默认机器人' : current.id),
        settings().bots === undefined || current.id === 'default' ? undefined : current.id,
        [DEFAULT_WORKSPACE_NAME, current.workspaceName ?? DEFAULT_WORKSPACE_NAME],
      ),
      readFile: (ref, signal) => {
        if (attachments === undefined) throw new Error('this deployment has no attachment store')
        return attachments.readFileStream(ref, signal)
      },
      readPresentedFile,
      readImage: async ref => {
        if (attachments === undefined) throw new Error('this deployment has no attachment store')
        return (await attachments.readImage(ref)).data
      },
    }),
  })
  ctx.inject(['systemPrompt'], scope => {
    scope.systemPrompt.section({
      name: 'im:wecom-role',
      order: 9500,
      interpolate: false,
      text: ({ agent }) => agent === undefined ? '' : runtime.rolePromptForSession(agent.session.id) ?? '',
    })
  })
  ctx.inject(['attachments'], scope => {
    attachments = scope.attachments
    scope.effect(() => () => { if (attachments === scope.attachments) attachments = undefined },
      'wecom-aibot: attachment store')
  })
  ctx.inject(['approval'], (approvalCtx) => {
    installChannelApproval(approvalCtx,
      sessionId => runtime.ownsSession(sessionId),
      request => runtime.requestApproval(request))
  })
  ctx.inject(['imHub'], scope => {
    scope.effect(() => scope.imHub.register({ id: 'wecom',
      capabilities: ['text', 'image', 'file', 'video', 'approval', 'questions', 'groups', 'notifications'],
      state: () => ({ ...runtime.state(), enabled: settings().connectionEnabled !== false,
        ...(settings().connectionEnabled === false ? { status: 'disabled' as const } : {}) }),
    }), 'WeCom IM adapter')
  })
  ctx.inject(['imNotify'], scope => {
    scope.effect(() => scope.imNotify.registerSender({
      platform: 'wecom',
      listTargets: sessionId => runtime.listNotifyTargets(sessionId),
      ownsTarget: (targetId, sessionId) => runtime.ownsNotifyTarget(targetId, sessionId),
      send: (request, options) => runtime.sendNotification(request, options),
    }), 'WeCom IM notify sender')
  })
  ctx.on('loader/volatile-update', () => { runtime.update(settings()) })
  ctx.inject(['settings'], settingsCtx => {
    // Path ops rather than a wholesale replace: the caller only names the field it
    // changed and cannot drop settings it never read, which a merge patch also
    // cannot express for the reset-to-inherited case.
    writeSettings = async (section, botId) => {
      const index = botId === undefined ? undefined : settings().bots?.findIndex(bot => bot.id === botId)
      if (botId !== undefined && (index === undefined || index < 0)) throw new Error('Bot was removed')
      const prefix: string[] = index === undefined ? [] : ['bots', String(index)]
      await settingsCtx.settings.mutate(WECOM_AIBOT_SETTINGS_NAMESPACE,
        Object.entries(section).map(([key, value]) => value === undefined
          ? { op: 'unset' as const, path: [...prefix, key] }
          : { op: 'set' as const, path: [...prefix, key], value }))
    }
    settingsCtx.effect(() => () => { writeSettings = undefined })
  })
  runtime.update(settings())
  ctx.effect(
    () => onCredentialsUpdated(ctx, (ref) => {
      const current = settings()
      if (configuredBots(current).some(bot => ref === (bot.botIdEnv ?? DEFAULT_BOT_ID_ENV)
        || ref === (bot.secretEnv ?? DEFAULT_SECRET_ENV))) runtime.update(current)
    }),
    'wecom-aibot credentials',
  )
  ctx.effect(() => async () => {
    await runtime.stop()
    await bindings?.then(store => store.drain())
  }, 'wecom-aibot runtime')
}
