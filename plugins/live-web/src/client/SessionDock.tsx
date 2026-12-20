import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ErrorBoundary, GenuiActionContext, GenuiBlock } from '@changfenhuang/dsh-genui/embed'
import type { AgentRemote } from '../agent-contract.js'
import type { AgentTranslate } from '../agent-locales.js'
import { errorHint } from './agent-errors.js'
import { questionSpec } from './AgentPanel.js'
import { ApprovalCard } from './ApprovalCard.js'
import { QuickLogin } from './QuickLogin.js'
import { Icon } from './Icon.js'
import { workspaceStatus, workspaceStore } from './workspace-store.js'

type DockProps = {
  sessionId: string
  remote: AgentRemote
  t: AgentTranslate
  openPanel: () => void
  openBrowser: () => void
}

function hostLabel(url?: string, fallback = ''): string {
  if (!url) return fallback
  try { return new URL(url).host || fallback } catch { return fallback }
}

/**
 * Ambient in-session dock mounted above the chat composer (`conversation.input.dock`).
 * Completely invisible while idle; surfaces a compact status bar when a live webpage is
 * active in this session, and expands inline for login handoff, write approval, or forms
 * so the user never has to hunt for the right sidebar.
 */
export function SessionWebDock({ sessionId, remote, t, openPanel, openBrowser }: DockProps) {
  const store = workspaceStore(remote, sessionId)
  const workspace = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const { state, connection, busy = false, pendingLoginRef } = workspace
  const [error, setError] = useState('')
  const perform = async (method: string, extra: Record<string, unknown>) => {
    setError('')
    try { await store.perform(method, extra) }
    catch (e) { setError(errorHint(e instanceof Error ? e.message : undefined, t)) }
  }

  if (!state) return null
  const human = state.phase === 'human'
  const native = human && state.operation === 'native-browser'
  const login = human && state.humanReason === 'login'
  const hasReview = !!state.review
  const hasQuestion = !!state.question
  const active = state.browserReady || human || hasReview || hasQuestion || state.phase === 'working' || state.phase === 'queued'
  if (!active) return null

  const status = workspaceStatus(workspace)
  const host = hostLabel(state.currentUrl ?? state.observation?.url, state.siteName || t('title'))
  const headline = state.observation?.title || state.siteName || host

  return <section className="lw-agent lw-session-dock" aria-label={t('title')} aria-busy={busy}>
    <div className="lw-dock-strip">
      <div className="lw-dock-info">
        <span role="status" className={'lw-agent-status ' + status}><i />{t(status)}</span>
        <strong className="lw-dock-host" title={state.currentUrl || host}>{headline}</strong>
        {headline !== host && <span className="lw-host-pill">{host}</span>}
      </div>
      <div className="lw-dock-actions">
        {state.nativeAvailable && !state.agentRunning && !hasReview && (human || state.phase === 'ready') &&
          <button type="button" disabled={busy || connection !== 'connected'} title={t('nativeHelp')}
            onClick={() => void perform('focusBrowser', { generation: state.generation, revision: state.revision })}>
            <Icon name="external" size={14} />{t('focusBrowser')}
          </button>}
        {human && <>
          {!native && <button type="button" className="lw-approve" disabled={connection !== 'connected' || busy} onClick={openBrowser}>
            <Icon name="globe" size={14} />{login ? t('dockLoginAction') : t('browser')}
          </button>}
          <button type="button" className={native ? 'lw-approve' : ''} disabled={connection !== 'connected' || busy || hasReview}
            onClick={() => void perform('resume', { revision: state.revision })}>
            {t('resume')}
          </button>
        </>}
        {!human && state.browserReady && <button type="button" className="lw-ghost-btn" onClick={openBrowser} title={t('openLivePage')}>
          <Icon name="globe" size={14} />{t('details')}
        </button>}
        <button type="button" className="lw-ghost-btn" onClick={openPanel} aria-label={t('openPanel')} title={t('openPanel')}>
          <Icon name="panel" size={14} />
        </button>
      </div>
    </div>
    {native && <p className="lw-caption lw-dock-note">{t('nativeHelp')}</p>}
    {login && !native && <QuickLogin state={state} t={t} disabled={connection !== 'connected' || busy}
      pendingRef={pendingLoginRef} onSelect={ref => void perform('loginAction', { ref })} />}
    {login && !native && (!state.loginHandoff || !state.loginHandoff.actions.length) && <p className="lw-caption lw-dock-note">{t('dockLoginNotice')}</p>}
    {(error || state.error) && <p className="lw-agent-error" role="alert">{error || errorHint(state.error, t)}</p>}
    {state.review && <ApprovalCard key={state.review.id} review={state.review} remote={remote} sessionId={sessionId} t={t}
      disabled={busy || connection !== 'connected' || state.agentRunning || state.phase !== 'awaiting_approval'}
      decide={approve => { void perform(approve ? 'approve' : 'cancelApproval', { approvalId: state.review!.id }) }} />}
    {state.question && <div className="lw-agent-prompt">
      <h3>{state.question.title}</h3>
      <p className="lw-caption">{t('requiredHelp')}</p>
      <fieldset disabled={busy || state.phase !== 'awaiting_input' || connection !== 'connected'}>
        <GenuiActionContext.Provider value={(name, payload) => {
          if (name !== 'answer' || busy || state.phase !== 'awaiting_input') return
          const fields = payload.fields && typeof payload.fields === 'object' ? payload.fields as Record<string, unknown> : {}
          if (state.question!.fields.some(field => field.required && !String(fields[field.name] ?? '').trim())) { setError(t('requiredHelp')); return }
          void perform('answer', { questionId: state.question!.id, answers: fields })
        }}>
          <ErrorBoundary>
            <GenuiBlock key={state.question.id} spec={questionSpec(state.question, t)} stateKey={`live-web-dock:${sessionId}:${state.question.id}`} animateEntrance={false} />
          </ErrorBoundary>
        </GenuiActionContext.Provider>
        {state.question.fields.every(field => !field.required) && <button type="button" disabled={busy || state.phase !== 'awaiting_input'}
          onClick={() => void perform('answer', { questionId: state.question!.id, answers: {} })}>{t('skipOptional')}</button>}
      </fieldset>
    </div>}
  </section>
}

/**
 * Compact globe trigger inside the composer toolbar (`conversation.input.left`) so the user
 * can open any HTTPS URL or switch to a saved site without leaving the conversation.
 */
export function ComposerWebTrigger({ sessionId, remote, t, openPanel }: Omit<DockProps, 'openBrowser'>) {
  const store = workspaceStore(remote, sessionId)
  const { state, connection, busy = false } = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const [open, setOpen] = useState(false)
  const [placement, setPlacement] = useState<'top' | 'bottom'>('top')
  const [url, setUrl] = useState('')
  const [error, setError] = useState('')
  const root = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    input.current?.focus()
    const onPointerDown = (event: MouseEvent) => {
      if (root.current && !root.current.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const canAct = connection === 'connected' && !busy && (!state || (state.phase === 'ready' && !state.agentRunning))
  const sites = state?.sites ?? []

  const submitUrl = (event: React.FormEvent) => {
    event.preventDefault()
    const raw = url.trim()
    if (!raw || !canAct) return
    const normalized = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`
    try { new URL(normalized) } catch { setError(t('invalidSiteHelp')); return }
    setError('')
    void store.perform('openUrl', { url: normalized }).then(() => {
      setUrl('')
      setOpen(false)
    }).catch(e => setError(errorHint(e instanceof Error ? e.message : undefined, t)))
  }

  const pickSite = (siteId: string) => {
    if (!canAct) return
    setError('')
    void store.perform('selectSite', { siteId }).then(() => setOpen(false))
      .catch(e => setError(errorHint(e instanceof Error ? e.message : undefined, t)))
  }

  return <div ref={root} className="lw-composer-wrap">
    <button
      type="button"
      className="lw-composer-trigger"
      data-active={!!state?.browserReady}
      aria-expanded={open}
      aria-label={t('quickOpenTrigger')}
      title={t('quickOpenTrigger')}
      onClick={() => {
        setError('')
        setOpen(prev => {
          const next = !prev
          if (next && root.current) {
            const rect = root.current.getBoundingClientRect()
            setPlacement(rect.top < 240 ? 'bottom' : 'top')
          }
          return next
        })
      }}
    >
      <Icon name="globe" size={16} />
    </button>
    {open && <div className="lw-agent lw-composer-popover" data-placement={placement} role="dialog" aria-label={t('quickOpenTrigger')}>
      <form className="lw-quick-url" onSubmit={submitUrl}>
        <Icon name="globe" size={14} />
        <input
          ref={input}
          type="url"
          inputMode="url"
          maxLength={2000}
          disabled={!canAct}
          placeholder={t('quickUrlPlaceholder')}
          aria-label={t('quickUrlLabel')}
          value={url}
          onChange={e => setUrl(e.target.value)}
        />
        <button type="submit" disabled={!canAct || !url.trim()}>{t('quickUrlOpen')}</button>
      </form>
      {error && <p className="lw-agent-error" role="alert">{error}</p>}
      {!!sites.length && <div className="lw-popover-sites">
        <span className="lw-caption">{t('savedSitesShort')}</span>
        <div className="lw-popover-chips">
          {sites.map(site => <button key={site.id} type="button" disabled={!canAct} aria-pressed={site.id === state?.siteId}
            onClick={() => pickSite(site.id)}>{site.name}</button>)}
        </div>
      </div>}
      <div className="lw-popover-foot">
        <span className="lw-caption">{t('quickUrlHelp')}</span>
        <button type="button" className="lw-link" onClick={() => { setOpen(false); openPanel() }}>{t('manageSitesLink')}</button>
      </div>
    </div>}
  </div>
}
