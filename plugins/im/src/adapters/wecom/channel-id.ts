import { createChannelIdentity } from '../../core/channel-identity.js'

const identity = createChannelIdentity({
  channelName: 'wecom-aibot',
  titleMark: '【企业微信】',
  sessionPrefix: 'session-wecom-',
})

/** Visible sidebar mark for WeCom sessions. */
export const CHANNEL_TITLE_MARK = identity.CHANNEL_TITLE_MARK
/** Durable Session id prefix owned by this channel. */
export const CHANNEL_SESSION_PREFIX = identity.CHANNEL_SESSION_PREFIX
/** Whether this Session was created by the WeCom channel. */
export const isChannelSession = identity.isChannelSession
/** Prefix a title without duplicating the channel mark. */
export const channelTitle = identity.channelTitle
