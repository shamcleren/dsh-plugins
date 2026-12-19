import { useMemo, useState, useSyncExternalStore } from 'react'
import { ErrorBoundary, GenuiActionContext, GenuiBlock } from '@changfenhuang/dsh-genui/embed'
import type { PresentationSnapshot } from '../agent-contract.js'
import type { AgentTranslate } from '../agent-locales.js'
import { errorHint } from './agent-errors.js'
import { compilePresentationToGenui } from './genui-compiler.js'
import { Icon } from './Icon.js'
import type { workspaceStore } from './workspace-store.js'

type Props = {
  snapshot: PresentationSnapshot
  store?: ReturnType<typeof workspaceStore>
  t: AgentTranslate
  live: boolean
  compact?: boolean
  openPanel?: () => void
  openBrowser?: () => void
}

const emptySnapshot = { state: undefined, connection: 'disconnected' as const, busy: false }
const noopSubscribe = () => () => {}

function extractFields(payload: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {}
  const rawFields = payload.fields && typeof payload.fields === 'object' ? payload.fields as Record<string, unknown> : undefined
  if (rawFields) {
    for (const [k, v] of Object.entries(rawFields).slice(0, 12)) {
      if (v === undefined || v === null) continue
      out[k.slice(0, 64)] = String(v).slice(0, 1000)
    }
  }
  const rawAnswers = payload.answers && typeof payload.answers === 'object' ? payload.answers as Record<string, unknown> : undefined
  if (rawAnswers) {
    for (const [k, v] of Object.entries(rawAnswers).slice(0, 12)) {
      if (v === undefined || v === null || Object.hasOwn(out, k)) continue
      out[k.slice(0, 64)] = Array.isArray(v) ? v.map(String).join(', ').slice(0, 1000) : String(v).slice(0, 1000)
    }
  }
  return out
}

function extractSelected(payload: Record<string, unknown>): string[] {
  const raw = payload.selected
  if (typeof raw === 'string' && raw.trim()) return [raw.trim()]
  if (Array.isArray(raw)) return raw.filter((v): v is string => typeof v === 'string' && !!v.trim()).slice(0, 12)
  return []
}

function firstStringValue(payload: Record<string, unknown>, fields: Record<string, string>): string {
  if (typeof payload.value === 'string' && payload.value.trim()) return payload.value.trim()
  for (const val of Object.values(fields)) if (val.trim()) return val.trim()
  return ''
}

export function GenuiPresentation({ snapshot, store, t, live, compact = false, openPanel, openBrowser }: Props) {
  const storeSnap = useSyncExternalStore(
    store ? store.subscribe : noopSubscribe,
    store ? store.getSnapshot : () => emptySnapshot,
  )
  const [error, setError] = useState('')
  const state = storeSnap.state
  const canAct = live && !!store && storeSnap.connection === 'connected' && !storeSnap.busy
    && state?.phase === 'ready' && !state.agentRunning

  const spec = useMemo(
    () => compilePresentationToGenui(snapshot, {
      t,
      compact,
      selectedId: live ? state?.selectedId : undefined,
    }),
    [snapshot, t, compact, live, state?.selectedId],
  )

  const handleAction = useMemo(() => {
    if (!canAct || !store) return undefined
    const run = (method: string, payload: Record<string, unknown>) => {
      void store.perform(method, payload)
        .catch(cause => setError(errorHint(cause instanceof Error ? cause.message : undefined, t)))
    }
    return (action: string, payload: Record<string, unknown>) => {
      setError('')
      if (action === 'open-panel') { openPanel?.(); return }
      if (action === 'open-browser') { (openBrowser ?? openPanel)?.(); return }
      if (action.startsWith('select:')) {
        const recordId = action.slice('select:'.length)
        if (!snapshot.observationId || !recordId) return
        run('select', { observationId: snapshot.observationId, recordId, locale: t('languageCode') })
        return
      }
      if (action === 'select-records') {
        const selected = extractSelected(payload)
        if (!selected.length) return
        run('followup', {
          ...(snapshot.observationId ? { observationId: snapshot.observationId } : {}),
          action: 'select-records',
          selected,
          locale: t('languageCode'),
        })
        return
      }
      if (action.startsWith('control:')) {
        const ref = action.slice('control:'.length)
        if (!snapshot.observationId || !ref) return
        const control = snapshot.controls.find(c => c.ref === ref)
        if (!control || (!control.canClick && !control.approval?.includes('click'))) return
        run('triggerControl', { observationId: snapshot.observationId, ref, action: 'click' })
        return
      }
      if (action.startsWith('search:')) {
        const ref = action.slice('search:'.length)
        if (!snapshot.observationId || !ref) return
        const fields = extractFields(payload)
        const query = firstStringValue(payload, fields)
        if (!query) return
        run('searchSite', { observationId: snapshot.observationId, ref, query })
        return
      }
      if (action.startsWith('fill:') || action.startsWith('select-option:')) {
        const isSelect = action.startsWith('select-option:')
        const ref = action.slice(isSelect ? 'select-option:'.length : 'fill:'.length)
        if (!snapshot.observationId || !ref) return
        const fields = extractFields(payload)
        const text = firstStringValue(payload, fields)
        if (!text) return
        run('triggerControl', { observationId: snapshot.observationId, ref, action: isSelect ? 'select' : 'fill', text })
        return
      }
      if (action.startsWith('navigate:')) {
        const url = action.slice('navigate:'.length)
        if (url) run('openUrl', { url })
        return
      }
      if (action === 'execute:debug' || action === 'execute:use') {
        run('execute', { mode: action.slice('execute:'.length) })
        return
      }
      if (action.startsWith('followup:')) {
        const fields = extractFields(payload)
        const selected = extractSelected(payload)
        const label = typeof payload.label === 'string' ? payload.label : undefined
        run('followup', {
          ...(snapshot.observationId ? { observationId: snapshot.observationId } : {}),
          action,
          ...(label ? { label } : {}),
          ...(selected.length ? { selected } : {}),
          ...(Object.keys(fields).length ? { fields } : {}),
          locale: t('languageCode'),
        })
      }
    }
  }, [canAct, store, snapshot, t, openPanel, openBrowser])

  return <div className="lw-genui-wrap" data-live={live}>
    {snapshot.subtitle && <p className="lw-caption lw-genui-subtitle">{snapshot.subtitle}</p>}
    {snapshot.truncated && <p className="lw-truncated">{t('truncated')}</p>}
    {error && <p className="lw-agent-error" role="alert">{error}</p>}
    <GenuiActionContext.Provider value={handleAction}>
      <ErrorBoundary>
        <GenuiBlock
          key={snapshot.id}
          spec={spec}
          stateKey={`live-web:${snapshot.sessionId}:${snapshot.id}`}
          animateEntrance={false}
        />
      </ErrorBoundary>
    </GenuiActionContext.Provider>
    {snapshot.url && <details className="lw-source">
      <summary><Icon name="clock" size={14} />{t('scope')}<Icon name="chevron" size={14} /></summary>
      <div>{t('captured')} · <time dateTime={snapshot.capturedAt}>{new Date(snapshot.capturedAt).toLocaleString()}</time></div>
      <div>{t('source')} · {snapshot.url}</div>
    </details>}
  </div>
}
