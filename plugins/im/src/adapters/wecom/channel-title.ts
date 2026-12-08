import type { Context } from '@deepseek-ai/cordis'
import { installPrefixedChannelTitle } from '../../core/channel-identity.js'
import { CHANNEL_SESSION_PREFIX, CHANNEL_TITLE_MARK } from './channel-id.js'

export { CHANNEL_SESSION_PREFIX, CHANNEL_TITLE_MARK, channelTitle, isChannelSession } from './channel-id.js'

/** Keep WeCom channel Sessions marked after DSH writes an automatic title. */
export function installChannelTitle(ctx: Context, logger: { warn(message: string): void }): void {
  installPrefixedChannelTitle(ctx, logger, {
    channelName: 'wecom-aibot',
    titleMark: CHANNEL_TITLE_MARK,
    sessionPrefix: CHANNEL_SESSION_PREFIX,
  })
}
