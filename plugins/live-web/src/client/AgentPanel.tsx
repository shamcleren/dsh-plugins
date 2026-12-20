import { ApprovalCard } from './ApprovalCard.js'
import { GenuiPresentation } from './GenuiPresentation.js'
import { LiveBrowser } from './LiveBrowser.js'
import { QuickLogin } from './QuickLogin.js'
import { Icon } from './Icon.js'
import { QueryResults } from './QueryResults.js'
import { SiteManager } from './SiteManager.js'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ErrorBoundary, GenuiActionContext, GenuiBlock, type GenuiSpec } from '@changfenhuang/dsh-genui/embed'
import type { AgentRemote, Question, AgentState } from '../agent-contract.js'
import type { AgentTranslate } from '../agent-locales.js'
import { plain } from './spec.js'
import { currentListing, workspaceStatus, workspaceStore } from './workspace-store.js'
import { errorHint } from './agent-errors.js'

type Props = { sessionId: string; remote: AgentRemote; t: AgentTranslate }
function useWorkspace({ sessionId, remote }: Props) {
  const store = workspaceStore(remote, sessionId)
  return { ...useSyncExternalStore(store.subscribe, store.getSnapshot), store, retry: store.retry }
}
export function questionSpec(question: Question, t: AgentTranslate): GenuiSpec {
  return { items: [...question.fields.map(field => ({ type: field.type === 'textarea' ? 'textarea' as const : 'input' as const, id: field.name, label: plain(field.label + (field.required ? ' · ' + t('required') : '')), ...(field.type === 'textarea' ? { rows: 4 } : {}) })), { type: 'submit', action: 'answer', label: t('submit'), groups: question.fields.filter(field => field.required).map(field => field.name) }] }
}
function ExecutionLog({ state, t }: { state: AgentState; t: AgentTranslate }) {
  return <section className="lw-log" aria-label={t('results')}>
    <p className="lw-caption">{t('replyNotice')}</p>
    {state.executions.map(run => <article key={run.id}>
      <header><h3>{t(run.mode)}</h3><span className={'lw-run-status ' + run.status}>{t(run.status)}</span></header>
      <h4>{t('message')}</h4><p>{run.input}</p>
      <h4>{t('response')}</h4><pre>{run.output || t(run.status === 'running' ? 'waitingResponse' : 'noResponse')}</pre>
      {run.error && <p role="alert">{t('executionError')} · {errorHint(run.error, t)}<small>{run.error}</small></p>}
      <footer>{new Date(run.startedAt).toLocaleString()} · {run.url}</footer>
    </article>)}
  </section>
}

export function AgentPanel(props: Props & { openBrowser: () => void }) {
  const { remote, sessionId, t, openBrowser } = props
  const workspace = useWorkspace(props)
  const { state, connection, retry, store, busy = false, pendingLoginRef } = workspace
  const [error, setError] = useState('')
  const [sitesMode, setSitesMode] = useState<'list' | 'add' | 'save-session' | null>(null)
  const [preview, setPreview] = useState<boolean>()
  const [smart, setSmart] = useState<boolean>()
  const [log, setLog] = useState<boolean>()
  const [quickUrl, setQuickUrl] = useState('')
  const perform = async (method: string, extra: Record<string, unknown>) => {
    setError('')
    try { await store.perform(method, extra) }
    catch (e) { setError(errorHint(e instanceof Error ? e.message : undefined, t)) }
  }
  const listing = currentListing(state)
  const details = state?.details ?? (state?.observation?.recordsState === 'unavailable' ? state.observation : undefined)
  const human = state?.phase === 'human'
  const login = human && state.humanReason === 'login'
  const selected = listing && !state?.selectedId && !details ? undefined : state?.selected
  const canAct = connection === 'connected' && !busy && state?.phase === 'ready' && !state.agentRunning
  const status = workspaceStatus(workspace)
  const sites = state?.sites ?? []
  const presentation = state?.presentation?.observationId && state.observation && state.observation.id !== state.presentation.observationId
    ? undefined : state?.presentation
  const smartDefault = !human && !!presentation && (
    !!presentation.spec?.items.length
    || !!presentation.blueprint
    || presentation.recordSource === 'table'
    || presentation.recordSource === 'collection'
    || ['genui', 'dashboard', 'summary'].includes(presentation.view)
    || (presentation.view === 'details' && !listing && !!presentation.document?.blocks.length)
  )
  const smartVisible = !human && !!presentation && (smart ?? smartDefault)
  const pageVisible = human || (preview ?? (!smartVisible && (state?.view === 'details' || !listing && state?.view !== 'results')))
  const logVisible = log ?? state?.view === 'results'
  useEffect(() => { setPreview(undefined); setSmart(undefined) }, [state?.view, state?.generation, presentation?.id ?? state?.details?.id, human])
  useEffect(() => { setLog(undefined) }, [state?.view, state?.generation, state?.executions.length])
  const openQuickUrl = (event: React.FormEvent) => {
    event.preventDefault()
    const raw = quickUrl.trim()
    if (!raw || !canAct) return
    const normalized = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`
    try { new URL(normalized) } catch { setError(t('invalidSiteHelp')); return }
    void perform('openUrl', { url: normalized }).then(() => setQuickUrl(''))
  }
  return <section className="lw-agent lw-workspace" aria-label={t('title')} aria-busy={busy}>
    <header className="lw-masthead">
      <span className="lw-brand"><Icon name="globe" size={22} /></span>
      <div>
        <h2>{state?.siteName || t('title')}</h2>
        <div className="lw-meta">
          <span role="status" className={'lw-agent-status ' + status}><i />{t(status)}</span>
          {state?.siteSource === 'session' && <span className="lw-session-chip">{t('sessionSite')}</span>}
          {state?.configured && <span><Icon name="shield" size={13} />{t(state.approvalEnabled ? 'approvalEnabled' : state.executionEnabled ? 'protected' : 'readonly')}</span>}
        </div>
      </div>
      <button className="lw-settings" aria-pressed={!!sitesMode} onClick={() => setSitesMode(sitesMode ? null : 'list')}>
        <Icon name="settings" />{t('sitesManage')}
      </button>
    </header>
    {!sitesMode && !human && !state?.review && !state?.question && <form className="lw-quick-url" onSubmit={openQuickUrl} aria-label={t('quickUrlLabel')}>
      <Icon name="globe" size={15} />
      <input
        type="url"
        inputMode="url"
        maxLength={2000}
        disabled={!canAct}
        placeholder={t('quickUrlPlaceholder')}
        aria-label={t('quickUrlLabel')}
        value={quickUrl}
        onChange={event => setQuickUrl(event.target.value)}
      />
      <button type="submit" disabled={!canAct || !quickUrl.trim()}>{t('quickUrlOpen')}</button>
    </form>}
    {connection === 'disconnected' && <div className="lw-agent-notice" role="alert"><p>{t('disconnected')}</p><button onClick={retry}>{t('retry')}</button></div>}
    {state?.blockedOrigin && <div className="lw-agent-notice" role="alert">{t('blocked')} <code>{state.blockedOrigin}</code><p>{t('notAuthorized')}</p></div>}
    {(error || state?.error) && <p className="lw-agent-error" role="alert">{error || errorHint(state?.error, t)}</p>}
    {state?.review && <ApprovalCard key={state.review.id} review={state.review} remote={remote} sessionId={sessionId} t={t}
      disabled={busy || connection !== 'connected' || state.agentRunning || state.phase !== 'awaiting_approval'}
      decide={approve => { void perform(approve ? 'approve' : 'cancelApproval', { approvalId: state.review!.id }) }} />}
    {state?.operation === 'approval-cancelled' && <p role="status">{t('approvalCancelled')}</p>}
    {state?.question && <div className="lw-agent-prompt">
      <h3>{state.question.title}</h3><p className="lw-caption">{t('requiredHelp')}</p>
      <fieldset disabled={busy || state.phase !== 'awaiting_input' || connection !== 'connected'}>
        <GenuiActionContext.Provider value={(name, payload) => {
          if (name !== 'answer' || busy || state.phase !== 'awaiting_input') return
          const fields = payload.fields && typeof payload.fields === 'object' ? payload.fields as Record<string, unknown> : {}
          if (state.question!.fields.some(field => field.required && !String(fields[field.name] ?? '').trim())) { setError(t('requiredHelp')); return }
          void perform('answer', { questionId: state.question!.id, answers: fields })
        }}>
          <ErrorBoundary><GenuiBlock key={state.question.id} spec={questionSpec(state.question, t)} stateKey={`live-web:${sessionId}:${state.question.id}`} animateEntrance={false} /></ErrorBoundary>
        </GenuiActionContext.Provider>
        {state.question.fields.every(field => !field.required) && <button disabled={busy || state.phase !== 'awaiting_input'}
          onClick={() => void perform('answer', { questionId: state.question!.id, answers: {} })}>{t('skipOptional')}</button>}
      </fieldset>
    </div>}
    {sitesMode && <SiteManager sessionId={sessionId} remote={remote} t={t} startAdding={sitesMode === 'add' || sitesMode === 'save-session'}
      {...(sitesMode === 'save-session' && state?.siteName ? { initialSite: { name: state.siteName, url: state.currentUrl ?? '' } } : {})}
      {...(state?.siteId ? { activeSiteId: state.siteId } : {})}
      disabled={connection !== 'connected' || busy} onChanged={retry} onClose={() => setSitesMode(null)} />}
    {!sitesMode && sites.length > 1 && state?.siteSource !== 'session' && <select className="lw-site-select" aria-label={t('switchSite')} value={state?.siteId ?? ''} disabled={!canAct}
      onChange={event => { if (event.target.value && event.target.value !== state?.siteId) void perform('selectSite', { siteId: event.target.value }) }}>
      {sites.map(site => <option key={site.id} value={site.id}>{site.name}</option>)}
    </select>}
    {state && !state.configured && !sitesMode && <div className="lw-agent-empty">
      <Icon name="globe" size={30} /><h3>{t('firstSite')}</h3><p>{t('openAnySiteHint')}</p>
      <blockquote>{t('sampleTask')}</blockquote>
    </div>}
    {state?.configured && !sitesMode && !listing && !presentation && !state.browserReady && !state.executions.length && !state.question && !state.review &&
      <div className="lw-agent-empty">
        {state.phase === 'queued' || state.phase === 'working' || state.agentRunning ? <p>{t('loadingRecords')}</p> :
          <><Icon name="search" size={28} /><h3>{t('startTask')}</h3><p>{t('empty')}</p><blockquote>{t('sampleTask')}</blockquote></>}
      </div>}
    {state && (state.browserReady || !!state.executions.length || !!presentation) && <div className="lw-browser-tools">
      {presentation && <button aria-expanded={smartVisible} disabled={human} onClick={() => setSmart(!smartVisible)}>
        <Icon name="layers" />{t('smartView')}<Icon name="chevron" size={13} />
      </button>}
      {state.browserReady && <button aria-expanded={pageVisible} disabled={human} onClick={() => setPreview(!pageVisible)}>
        <Icon name="globe" />{t('details')}<Icon name="chevron" size={13} />
      </button>}
      {!!state.executions.length && <button aria-expanded={logVisible} onClick={() => setLog(!logVisible)}>
        <Icon name="clock" />{t('results')}<Icon name="chevron" size={13} />
      </button>}
      <div>
        {state.siteSource === 'session' && <button disabled={connection !== 'connected' || busy} onClick={() => setSitesMode('save-session')}>{t('saveSessionSite')}</button>}
        {state.browserReady && <>
          {state.nativeAvailable && !state.agentRunning && !state.review && (human || state.phase === 'ready') &&
            <button disabled={connection !== 'connected' || busy} title={t('nativeHelp')}
              onClick={() => void perform('focusBrowser', { generation: state.generation, revision: state.revision })}>{t('focusBrowser')}</button>}
          <button className={human ? 'lw-approve' : ''} disabled={connection !== 'connected' || busy || !!state.review}
            onClick={() => void perform(human ? 'resume' : 'takeover', { revision: state.revision })}>{t(human ? 'resume' : 'takeover')}</button>
          <button aria-label={t('browserExpand')} title={t('browserExpand')} disabled={connection !== 'connected'} onClick={openBrowser}><Icon name="expand" /></button>
        </>}
      </div>
    </div>}
    {login && state.operation !== 'native-browser' && <QuickLogin state={state} t={t} disabled={connection !== 'connected' || busy}
      pendingRef={pendingLoginRef} onSelect={ref => void perform('loginAction', { ref })} />}
    {human && state.operation === 'native-browser' && <p className="lw-caption">{t('nativeHelp')}</p>}
    {login && state.operation !== 'native-browser' && !pendingLoginRef && <p className="lw-caption">{t('loginHelp')}</p>}
    {state?.browserReady && pageVisible && <LiveBrowser {...props} human={human && !busy && connection === 'connected'} keyboard={login} fit={!login && state.operation !== 'native-browser'} />}
    {smartVisible && presentation && <GenuiPresentation snapshot={presentation} store={store} t={t} live={!human} compact openBrowser={openBrowser} />}
    {state && (selected || !state.selected && details && !!state.executionModes.length) && <div className="lw-selection">
      <div><small>{t(selected ? 'currentSelection' : 'details')}</small>
        <strong>{selected ? [selected.name, selected.version].filter(Boolean).join(' · ') : details?.title}</strong></div>
      {state.executionModes.map(mode => <button key={mode} disabled={!canAct} onClick={() => void perform('execute', { mode })}>{t(mode)}<Icon name="arrow" size={14} /></button>)}
    </div>}
    {state && !!state.executions.length && logVisible && <ExecutionLog state={state} t={t} />}
    {listing && !smartVisible && <QueryResults key={presentation?.id ?? listing.id} store={store} observation={listing} t={t} />}
  </section>
}

export function BrowserOverlay(props: Props & { requests: EventTarget; openPanel?: () => void }) {
  const { sessionId, t, requests } = props, { state, connection, store, busy = false } = useWorkspace(props)
  const dialog = useRef<HTMLDialogElement>(null), seen = useRef(false), [opened, setOpened] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    const show = (event: Event) => { if ((event as CustomEvent<string>).detail === sessionId) setOpened(true) }
    requests.addEventListener('open', show); return () => requests.removeEventListener('open', show)
  }, [requests, sessionId])
  const login = state?.phase === 'human' && state.humanReason === 'login'
  const hasQuickLogin = login && !!state?.loginHandoff?.actions.length && !state.loginHandoff.hasPassword
  const native = state?.operation === 'native-browser'
  useEffect(() => {
    if (login && !native && !hasQuickLogin && !seen.current) setOpened(true)
    seen.current = login
  }, [login, native, hasQuickLogin])
  useEffect(() => { if (opened && dialog.current && !dialog.current.open) dialog.current.showModal(); if (!opened) dialog.current?.close() }, [opened])
  const human = state?.phase === 'human'
  const attention = state?.review?.id ?? state?.question?.id
  useEffect(() => {
    if (!attention) return
    setOpened(false)
    props.openPanel?.()
  }, [attention])
  const transfer = async (native = false) => {
    if (!state || busy) return
    setError('')
    try {
      await store.perform(native ? 'focusBrowser' : human ? 'resume' : 'takeover', { generation: state.generation, revision: state.revision })
      if (human || native) setOpened(false)
    } catch (e) { setError(errorHint(e instanceof Error ? e.message : undefined, t)) }
  }
  return <dialog ref={dialog} className="lw-browser-dialog" onCancel={() => setOpened(false)} onClose={() => setOpened(false)} aria-label={t('live')}>
    <header><div><strong>{t(human ? (login ? 'login' : 'human') : 'watch')}</strong><p>{t(human ? 'humanHelp' : 'watchHelp')}</p></div><div>
      {state?.nativeAvailable && !state.agentRunning && !state.review && (human || state.phase === 'ready') &&
        <button disabled={busy || connection !== 'connected'} title={t('nativeHelp')} onClick={() => void transfer(true)}>{t('focusBrowser')}</button>}
      <button disabled={busy || connection !== 'connected' || !state?.browserReady || !!state.review} onClick={() => { void transfer() }}>{t(human ? 'resume' : 'takeover')}</button><button onClick={() => setOpened(false)}>{t('close')}</button></div></header>
    {error && <p role="alert">{error}</p>}{connection === 'disconnected' && <p role="alert">{t('disconnected')}</p>}{state?.blockedOrigin && <p role="alert">{t('blocked')} {state.blockedOrigin}</p>}
    {opened && state?.browserReady && <LiveBrowser {...props} human={human && !busy && connection === 'connected'} keyboard={login} />}
    <footer>{t(human && login ? 'loginInputNotice' : 'readOnlyNotice')}</footer>
  </dialog>
}
