import { createChannelIdentity } from '../../core/channel-identity.js'

const identity = createChannelIdentity({
  channelName: 'wechat',
  titleMark: '【微信】',
  sessionPrefix: 'session-wechat-',
})

/** Visible sidebar mark for personal WeChat sessions. */
export const CHANNEL_TITLE_MARK = identity.CHANNEL_TITLE_MARK
/** Durable Session id prefix owned by this channel. */
export const CHANNEL_SESSION_PREFIX = identity.CHANNEL_SESSION_PREFIX
/** Whether this Session was created by the personal WeChat channel. */
export const isChannelSession = identity.isChannelSession
/** Prefix a title without duplicating the channel mark. */
export const channelTitle = identity.channelTitle
