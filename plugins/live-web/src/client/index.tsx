import { useSyncExternalStore } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import { AGENT_CHANNEL, BROWSER_TOOL, VIEW_TOOL, ASK_TOOL, LEGACY_TOOL_NAMES, type AgentRemote } from '../agent-contract.js'
import { agentZh, agentEn, type AgentLocaleKey } from '../agent-locales.js'
import { FRAME_PATH } from '../live-protocol.js'
import { readLiveStream } from './live-stream.js'
import { AgentPanel, BrowserOverlay } from './AgentPanel.js'
import { ComposerWebTrigger, SessionWebDock } from './SessionDock.js'
import { ToolCard, ToolLink, turnPresentation } from './ToolCard.js'
import { readWorkspaceUpdates } from './workspace-updates.js'
import { readWorkspaceState } from './workspace-store.js'
import { agentStyles } from './agent-styles.js'
import { importedStyles } from './styles.js'

const namespace = 'live.web'
const kind = 'live-web'
export const name = '@shamcleren/dsh-live-web'
export const inject = ['slots', 'locale', 'connection', 'sidebarRightTabs', 'sidebarRight']
declare module '@deepseek-ai/dsh-client-ui-slots' { interface LocaleNamespaceMap { 'live.web': AgentLocaleKey } }

export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(namespace, { zh: agentZh, en: agentEn }), 'live-web: locale')
  const t = ctx.locale.bind(namespace)
  ctx.effect(() => {
    const element = document.createElement('style'); element.dataset.liveWeb = ''
    element.textContent = [...importedStyles, agentStyles].join('\n'); document.head.append(element)
    return () => element.remove()
  }, 'live-web: styles')
  const connection = ctx.get('connection') as ConnectionHandle
  const remote: AgentRemote = {
    call: async (method, payload, signal) => {
      const result = await connection.rpc.call(AGENT_CHANNEL, method, payload, signal)
      if (!result.ok) throw new Error(result.error.code)
      return result.value
    },
    state: readWorkspaceState((...args) => remote.call(...args)),
    updates: readWorkspaceUpdates,
    live: readLiveStream,
    frame: async (sessionId, signal, approvalId) => {
      const query = new URLSearchParams({ sessionId, ...(approvalId ? { approvalId } : {}) })
      const response = await fetch(FRAME_PATH + '?' + query, { credentials: 'same-origin', cache: 'no-store', signal })
      if (!response.ok || !response.headers.get('content-type')?.startsWith('image/jpeg')) throw new Error('frame-unavailable')
      return response.blob()
    },
  }
  const requests = new EventTarget()
  const openPanel = (sessionId: string) => {
    if (ctx.sidebarRight.mounted.getSnapshot() === sessionId) ctx.sidebarRight.openTab(kind)
  }
  const openBrowser = (sessionId: string) => {
    requests.dispatchEvent(new CustomEvent('open', { detail: sessionId }))
  }
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({ name: 'shell.overlay', id: `${name}:browser`, locale: namespace }, () => {
    const sessionId = useSyncExternalStore(listener => ctx.sidebarRight.mounted.subscribe(listener), () => ctx.sidebarRight.mounted.getSnapshot())
    return sessionId ? <BrowserOverlay key={sessionId} sessionId={sessionId} remote={remote} requests={requests} t={t} /> : null
  }))
  ctx.effect(() => ctx.sidebarRightTabs.register({ id: name, kind, title: () => t('title'), guide: [{ id: 'browser', order: 35, title: () => t('title'), description: () => t('subtitle') }] }), 'live-web: tab')
  ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({ name: 'sidebar.right.pane.tab', key: name, locale: namespace, inject: sessionId => ({ ownerSessionId: sessionId }) }, props => <AgentPanel key={props.ownerSessionId} sessionId={props.ownerSessionId} remote={remote} t={t} openBrowser={() => openBrowser(props.ownerSessionId)} />))

  // Ambient session integration: dock above composer (hidden when idle; handles live status, login handoff, approval, forms) + subtle globe trigger in composer toolbar.
  ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
    name: 'conversation.input.dock', id: `${name}:dock`, order: 15, locale: namespace, inject: sessionId => ({ ownerSessionId: sessionId }),
  }, props => <SessionWebDock key={props.ownerSessionId} sessionId={props.ownerSessionId} remote={remote} t={t}
    openPanel={() => openPanel(props.ownerSessionId)}
    openBrowser={() => openBrowser(props.ownerSessionId)} />))
  ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
    name: 'conversation.input.left', id: `${name}:trigger`, order: 30, locale: namespace, inject: sessionId => ({ ownerSessionId: sessionId }),
  }, props => <ComposerWebTrigger key={props.ownerSessionId} sessionId={props.ownerSessionId} remote={remote} t={t}
    openPanel={() => openPanel(props.ownerSessionId)} />))

  // DSH folds completed tool steps. Keep a clean link there and the interactive UI card below the answer.
  for (const key of [BROWSER_TOOL, VIEW_TOOL, ASK_TOOL, ...LEGACY_TOOL_NAMES]) ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
    name: 'tool.call.toolview', key, locale: namespace, inject: sessionId => ({ ownerSessionId: sessionId }),
  }, props => <ToolLink tool={key} t={t} openPanel={() => openPanel(props.ownerSessionId)} />))
  ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
    name: 'conversation.chat.turnTail', id: name, locale: namespace, inject: sessionId => ({ ownerSessionId: sessionId }),
  }, props => {
    const source = props.useChat(snapshot => snapshot.nodes.turnDataSource(props.turn.turn, 'tool-call'))
    const calls = useSyncExternalStore(source.subscribe, source.getSnapshot)
    const result = turnPresentation(calls, props.turn.end?.seq ?? props.seq)
    if (!result) return null
    return <ToolCard sessionId={props.ownerSessionId} remote={remote} t={t} result={result}
      openPanel={() => openPanel(props.ownerSessionId)}
      openBrowser={() => openBrowser(props.ownerSessionId)} />
  }))
}
