/** Shared channel session identity and automatic sidebar title prefixing. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import { SessionId } from '@deepseek-ai/dsh-session/types'

const UNTITLED = '新会话'

export interface ChannelIdentityOptions {
  channelName: string
  titleMark: string
  sessionPrefix: string
}

export interface ChannelIdentity {
  readonly CHANNEL_TITLE_MARK: string
  readonly CHANNEL_SESSION_PREFIX: string
  isChannelSession(sessionId: string): boolean
  channelTitle(title?: string): string
  installChannelTitle(ctx: Context, logger: { warn(message: string): void }): void
}

function titleFromEventData(data: unknown): string {
  if (data !== null && typeof data === 'object' && 'title' in data
    && typeof (data as { title: unknown }).title === 'string') {
    return (data as { title: string }).title
  }
  return ''
}

/** Whether a Session id belongs to a channel with the given prefix. */
export function isPrefixedChannelSession(prefix: string, sessionId: string): boolean {
  return sessionId.startsWith(prefix)
}

/** Prefix a title once with the channel mark, defaulting blank titles. */
export function formatChannelTitle(mark: string, title = ''): string {
  const topic = title.trim()
  if (topic.startsWith(mark)) return topic
  return mark + (topic || UNTITLED)
}

/**
 * Keep channel Sessions marked after DSH writes an automatic title.
 * `sessionController.rename` pins the result, so this waits for a real title
 * instead of naming a blank Session and blocking later titles.
 */
export function installPrefixedChannelTitle(
  ctx: Context,
  logger: { warn(message: string): void },
  options: ChannelIdentityOptions,
): void {
  ctx.on('session/event', (session, event) => {
    if (event?.type !== 'session/title' || !isPrefixedChannelSession(options.sessionPrefix, String(session.id))) return
    const title = titleFromEventData(event.data).trim()
    if (title === '') return
    const next = formatChannelTitle(options.titleMark, title)
    if (next === title) return
    void ctx.sessionController.rename({ sessionId: SessionId(session.id), title: next })
      .catch((error: unknown) => { logger.warn(`${options.channelName}: channel title prefix failed: ${String(error)}`) })
  }, { global: true })
}

/** Bind prefix, mark, and title-listener helpers for one IM channel. */
export function createChannelIdentity(options: ChannelIdentityOptions): ChannelIdentity {
  return {
    CHANNEL_TITLE_MARK: options.titleMark,
    CHANNEL_SESSION_PREFIX: options.sessionPrefix,
    isChannelSession: (sessionId: string) => isPrefixedChannelSession(options.sessionPrefix, sessionId),
    channelTitle: (title = '') => formatChannelTitle(options.titleMark, title),
    installChannelTitle: (ctx: Context, logger: { warn(message: string): void }) => {
      installPrefixedChannelTitle(ctx, logger, options)
    },
  }
}
