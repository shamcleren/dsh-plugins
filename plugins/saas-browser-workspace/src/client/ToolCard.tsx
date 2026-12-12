import { useMemo, useSyncExternalStore } from 'react'
import type { ToolChatData } from '@deepseek-ai/dsh-client-ui-chat/client'
import { AgentState, PageObservation, VIEW_TOOL, ASK_TOOL, type AgentRemote } from '../agent-contract.js'
import type { AgentTranslate } from '../agent-locales.js'
import { errorHint } from './agent-errors.js'
import { Icon } from './Icon.js'
import { QueryResults } from './QueryResults.js'
import { currentListing, workspaceStore } from './workspace-store.js'

const presentation = AgentState.pick({ sessionId: true, generation: true, view: true }).required().extend({
  observation: PageObservation.pick({ id: true }),
})

// Only the last successful presentation belongs under this turn's answer.
export function turnPresentation(calls: readonly ToolChatData[], through: number) {
  for (let i = calls.length - 1; i >= 0; i--) {
    const root = calls[i]?.root
    if (!root || !('content' in root) || root.name !== VIEW_TOOL || root.isError || root.seq > through) continue
    return root.content.find(block => block.type === 'text')?.text
  }
  return undefined
}

function readPresentation(text: string) {
  try {
    const parsed = presentation.safeParse(JSON.parse(text))
    if (parsed.success && ['table', 'list', 'summary'].includes(parsed.data.view)) return parsed.data
  } catch { /* A truncated tool result can still link to the current workspace. */ }
}

type LinkProps = {
  t: AgentTranslate
  openPanel: () => void
}

type Props = LinkProps & { result: string; sessionId: string; remote: AgentRemote }

export function ToolLink({ tool, t, openPanel }: LinkProps & { tool: string }) {
  return <button className="saas-tool-link" onClick={openPanel}>
    <Icon name={tool === ASK_TOOL ? 'file' : 'browser'} />
    {t(tool === ASK_TOOL ? 'taskForm' : tool === VIEW_TOOL ? 'openPanel' : 'title')}
    <Icon name="panel" size={14} />
  </button>
}

export function ToolCard(props: Props) {
  const { result, sessionId } = props
  const reference = useMemo(() => readPresentation(result), [result])
  const link = <ToolLink tool={VIEW_TOOL} t={props.t} openPanel={props.openPanel} />
  if (!reference || reference.sessionId !== sessionId) return link
  return <CurrentResult {...props} reference={reference} fallback={link} />
}

// Transcript data is only a pointer. Never apply a historical row ID to a newer page.
function CurrentResult({ remote, sessionId, reference, t, openPanel, fallback }: Props & {
  reference: NonNullable<ReturnType<typeof readPresentation>>; fallback: React.ReactNode
}) {
  const store = workspaceStore(remote, sessionId)
  const { state, connection, busy } = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const listing = currentListing(state)
  if (!state || state.generation !== reference.generation || listing?.id !== reference.observation.id) return fallback
  const status = state.phase === 'ready' && state.agentRunning ? 'thinking' : state.phase
  return <section className="saas-agent saas-chat" aria-label={t('title')} aria-busy={busy}>
    <header className="saas-masthead">
      <span className="saas-brand"><Icon name="browser" size={22} /></span>
      <div><h2>{state.siteName}</h2>
        {status !== 'ready' && <div className="saas-meta"><span role="status" className={'saas-agent-status ' + status}><i />{t(status)}</span></div>}
      </div>
      <button onClick={openPanel}><Icon name="panel" />{t('openPanel')}</button>
    </header>
    {connection === 'disconnected' && <p role="alert" className="saas-agent-notice">{t('disconnected')}</p>}
    {state.error && <p role="alert" className="saas-agent-error">{errorHint(state.error, t)}</p>}
    <QueryResults key={listing.id} store={store} observation={listing} compact t={t} />
  </section>
}
