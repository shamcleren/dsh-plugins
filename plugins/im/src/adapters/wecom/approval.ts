import type { Context } from '@deepseek-ai/cordis'
import { installChannelApproval as installSharedChannelApproval, type ChannelApproval } from '../../core/approval.js'

export type { ChannelApproval }

/** Route owned WeCom requests to the channel; unrelated sessions delegate to the Host. */
export function installChannelApproval(
  ctx: Context,
  owns: (sessionId: string) => boolean,
  present: (request: ChannelApproval) => Promise<{ outcome: 'allowed-once' | 'rejected' } | undefined>,
): void {
  installSharedChannelApproval(ctx, owns, present, 'wecom-aibot')
}
