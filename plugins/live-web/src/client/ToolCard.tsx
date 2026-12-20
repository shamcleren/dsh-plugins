import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { ToolChatData } from '@deepseek-ai/dsh-client-ui-chat/client'
import { AgentState, PageObservation, PresentationSnapshot, VIEW_TOOL, ASK_TOOL, LEGACY_VIEW_TOOLS, type AgentRemote } from '../agent-contract.js'
import type { AgentTranslate } from '../agent-locales.js'
import { errorHint } from './agent-errors.js'
import { GenuiPresentation } from './GenuiPresentation.js'
import { LiveDataStatus } from './LiveDataStatus.js'
import { Icon } from './Icon.js'
import { QueryResults } from './QueryResults.js'
import { currentListing, workspaceStore } from './workspace-store.js'

const legacyPresentation = AgentState.pick({ sessionId: true, generation: true, view: true }).required().extend({
  observation: PageObservation.pick({ id: true }),
})
const PRESENT_TOOLS = new Set<string>([VIEW_TOOL, ...LEGACY_VIEW_TOOLS])

// Only the last successful presentation belongs under this turn's answer.
export function turnPresentation(calls: readonly ToolChatData[], through: number) {
  for (let i = calls.length - 1; i >= 0; i--) {
    const root = calls[i]?.root
    if (!root || !('content' in root) || !PRESENT_TOOLS.has(root.name) || root.isError || root.seq > through) continue
    return root.content.find(block => block.type === 'text')?.text
  }
  return undefined
}

type ParsedPresentation =
  | { kind: 'snapshot'; snapshot: PresentationSnapshot }
  | { kind: 'legacy'; reference: NonNullable<ReturnType<typeof parseLegacy>> }

function parseLegacy(raw: unknown) {
  const parsed = legacyPresentation.safeParse(raw)
  if (parsed.success && ['table', 'list', 'summary'].includes(parsed.data.view)) return parsed.data
  return undefined
}

function readPresentation(text: string): ParsedPresentation | undefined {
  try {
    const raw = JSON.parse(text) as Record<string, unknown>
    if (raw && typeof raw === 'object' && 'presentation' in raw) {
      const snap = PresentationSnapshot.safeParse(raw.presentation)
      if (snap.success) return { kind: 'snapshot', snapshot: snap.data }
    }
    const legacy = parseLegacy(raw)
    if (legacy) return { kind: 'legacy', reference: legacy }
  } catch { /* A truncated tool result can still link to the current workspace. */ }
  return undefined
}

type LinkProps = {
  t: AgentTranslate
  openPanel: () => void
}

type Props = LinkProps & { result: string; sessionId: string; remote: AgentRemote; openBrowser?: () => void }

export function ToolLink({ tool, t, openPanel }: LinkProps & { tool: string }) {
  const isAsk = tool === ASK_TOOL || tool === 'saas_ask'
  const isView = PRESENT_TOOLS.has(tool)
  return <button className="lw-tool-link" onClick={openPanel}>
    <Icon name={isAsk ? 'file' : 'globe'} />
    {t(isAsk ? 'taskForm' : isView ? 'openPanel' : 'title')}
    <Icon name="panel" />
  </button>
}

export function ToolCard(props: Props) {
  const { result, sessionId } = props
  const parsed = useMemo(() => readPresentation(result), [result])
  const link = <ToolLink tool={VIEW_TOOL} t={props.t} openPanel={props.openPanel} />
  if (!parsed) return link
  if (parsed.kind === 'snapshot') {
    if (parsed.snapshot.sessionId !== sessionId) return link
    return <SnapshotCard {...props} snapshot={parsed.snapshot} />
  }
  if (parsed.reference.sessionId !== sessionId) return link
  return <LegacyCurrentResult {...props} reference={parsed.reference} fallback={link} />
}

function defaultSnapshotMode(snapshot: PresentationSnapshot, canCompare: boolean): 'genui' | 'compare' {
  if (snapshot.spec?.items.length || snapshot.blueprint || snapshot.recordSource === 'table' || snapshot.recordSource === 'collection'
    || ['genui', 'dashboard', 'summary', 'details', 'results'].includes(snapshot.view)) {
    return 'genui'
  }
  return canCompare ? 'compare' : 'genui'
}

function displayHost(url: string, fallback: string): string {
  try { return new URL(url).host || fallback } catch { return fallback }
}

function SnapshotCard({ remote, sessionId, snapshot: original, t, openPanel, openBrowser }: Props & { snapshot: PresentationSnapshot }) {
  const store = workspaceStore(remote, sessionId)
  // Older cards keep their own interactive snapshot. Do not render every past
  // turn for each new revision or keystroke in the current workspace.
  const workspace = useSyncExternalStore(store.subscribe, () => {
    const value = store.getSnapshot()
    const state = value.state
    return state && state.generation === original.generation && (!state.presentation || state.presentation.id === original.id)
      ? value : undefined
  })
  const { state, connection, busy } = workspace ?? {}
  const listing = currentListing(state)
  const candidate = state?.presentation
  const current = state?.observation ?? listing ?? state?.details
  const isLive = !!state && state.phase !== 'human' && state.generation === original.generation &&
    (!candidate || candidate.id === original.id) &&
    (original.observationId ? current?.id === (candidate ?? original).observationId : state.executions.length > 0)
  const snapshot = isLive && candidate ? candidate : original
  const canCompare = isLive && !!listing && listing.id === snapshot.observationId && listing.records.length > 0
  const preferred = defaultSnapshotMode(snapshot, canCompare)
  const [mode, setMode] = useState<'genui' | 'compare'>(preferred)
  useEffect(() => { setMode(preferred) }, [snapshot.id, preferred])
  const activeMode = canCompare ? mode : 'genui'
  const status = state ? (state.phase === 'ready' && state.agentRunning ? 'thinking' : state.phase) : 'ready'
  const host = displayHost(snapshot.url, snapshot.siteName)
  const attached = isLive && !!snapshot.observationId && state.observation?.id === snapshot.observationId && candidate?.id === snapshot.id
  const online = attached && connection === 'connected' && status === 'ready'

  return <section
    className="lw-agent lw-chat"
    data-snapshot={isLive ? 'live' : 'historical'}
    aria-label={snapshot.title || t('title')}
    aria-busy={isLive && busy}
  >
    <header className="lw-topbar">
      <span className="lw-brand"><Icon name="globe" size={21} /></span>
      <div className="lw-topbar-title">
        <h2>{snapshot.title || snapshot.siteName}</h2>
        <div className="lw-meta">
          {online && <span className="lw-agent-status ready" title={t('liveScope')}><i />{t('ready')}</span>}
          {host && host !== snapshot.title && <span className="lw-host-pill" title={host}>{host}</span>}
          <time dateTime={snapshot.capturedAt} title={t('captured')}>{new Date(snapshot.capturedAt).toLocaleTimeString()}</time>
          {!isLive && <span className="lw-snapshot-badge">{t('historicalSnapshot')}</span>}
          {isLive && status !== 'ready' && <span role="status" className={'lw-agent-status ' + status}><i />{t(status)}</span>}
        </div>
      </div>
      <div className="lw-chat-actions">
        {canCompare && <div className="lw-view-switch" role="group" aria-label={t('pageMode')}>
          <button type="button" aria-pressed={activeMode === 'genui'} onClick={() => setMode('genui')}><Icon name="grid" size={14} />{t('smartView')}</button>
          <button type="button" aria-pressed={activeMode === 'compare'} onClick={() => setMode('compare')}><Icon name="compare" size={15} />{t('cardCompareView')}</button>
        </div>}
        {attached && <LiveDataStatus placement="header" source={snapshot} store={store} presentationId={snapshot.id}
          observationId={snapshot.observationId} canAct={online && !busy} t={t} />}
        {isLive && openBrowser && state?.browserReady && <button type="button" className="lw-ghost-btn" onClick={openBrowser} aria-label={t('details')} title={t('openLivePage')}>
          <Icon name="external" />
        </button>}
        <button type="button" className="lw-ghost-btn" onClick={openPanel} aria-label={t('openPanel')} title={t('openPanel')}>
          <Icon name="panel" size={14} />
        </button>
      </div>
    </header>
    {isLive && connection === 'disconnected' && <p role="alert" className="lw-agent-notice">{t('disconnected')}</p>}
    {isLive && state?.error && <p role="alert" className="lw-agent-error">{errorHint(state.error, t)}</p>}
    {activeMode === 'compare' && listing
      ? <QueryResults key={snapshot.id} store={store} observation={listing} compact t={t} />
      : <GenuiPresentation snapshot={snapshot} store={store} t={t} live={isLive} openPanel={openPanel} {...(openBrowser ? { openBrowser } : {})} />}
  </section>
}

// Legacy transcript data without a presentation snapshot falls back to a panel link when stale.
function LegacyCurrentResult({ remote, sessionId, reference, t, openPanel, fallback }: Props & {
  reference: NonNullable<ReturnType<typeof parseLegacy>>; fallback: React.ReactNode
}) {
  const store = workspaceStore(remote, sessionId)
  const { state, connection, busy } = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const listing = currentListing(state)
  if (!state || state.generation !== reference.generation || listing?.id !== reference.observation.id) return fallback
  const status = state.phase === 'ready' && state.agentRunning ? 'thinking' : state.phase
  return <section className="lw-agent lw-chat" aria-label={t('title')} aria-busy={busy}>
    <header className="lw-masthead">
      <span className="lw-brand"><Icon name="browser" size={22} /></span>
      <div><h2>{state.siteName}</h2>
        {status !== 'ready' && <div className="lw-meta"><span role="status" className={'lw-agent-status ' + status}><i />{t(status)}</span></div>}
      </div>
      <button onClick={openPanel}><Icon name="panel" />{t('openPanel')}</button>
    </header>
    {connection === 'disconnected' && <p role="alert" className="lw-agent-notice">{t('disconnected')}</p>}
    {state.error && <p role="alert" className="lw-agent-error">{errorHint(state.error, t)}</p>}
    <QueryResults key={listing.id} store={store} observation={listing} compact t={t} />
  </section>
}
