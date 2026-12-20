import { memo, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { type BlockInteractionState, ErrorBoundary, GenuiActionContext, GenuiBlock } from '@changfenhuang/dsh-genui/embed'
import type { PresentationSnapshot } from '../agent-contract.js'
import type { AgentTranslate } from '../agent-locales.js'
import { errorHint } from './agent-errors.js'
import { choiceLabel, compilePresentationToGenui } from './genui-compiler.js'
import { LiveDataStatus } from './LiveDataStatus.js'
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

function submittedValue(payload: Record<string, unknown>, fieldId?: string): string {
  const fields = extractFields(payload)
  if (fieldId) return fields[fieldId]?.trim() ?? ''
  if (typeof payload.value === 'string' && payload.value.trim()) return payload.value.trim()
  const values = Object.values(fields).map(value => value.trim()).filter(Boolean)
  if (values.length === 1) return values[0]!
  return ''
}

export const GenuiPresentation = memo(function GenuiPresentation({ snapshot, store, t, live, compact = false, openPanel, openBrowser }: Props) {
  const storeSnap = useSyncExternalStore(
    live && store ? store.subscribe : noopSubscribe,
    live && store ? store.getSnapshot : () => emptySnapshot,
  )
  const [error, setError] = useState('')
  const state = storeSnap.state
  const canAct = live && !!store && storeSnap.connection === 'connected' && !storeSnap.busy
    && state?.phase === 'ready' && !state.agentRunning

  // GenUI tracks expanded rows by array position. A new row must never inherit
  // an old expansion. Retain drafts, sliders and tabs through structural changes.
  const interactions = useRef<{ id: string; state: BlockInteractionState }>()
  const rows = snapshot.records.map(row => row.id)
  const columns = JSON.stringify([snapshot.id, snapshot.columns])
  const [layout, setLayout] = useState({ rows, columns, version: 0 })
  const appendOnly = layout.columns === columns && layout.rows.every((id, i) => id === rows[i])
  if (!appendOnly || rows.length !== layout.rows.length) {
    setLayout({ rows, columns, version: layout.version + (appendOnly ? 0 : 1) })
  }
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
        const recordIds = selected.flatMap(label => {
          const matches = snapshot.records.filter(row => choiceLabel(snapshot, row) === label)
          return matches.length === 1 ? [matches[0]!.id] : []
        })
        if (recordIds.length !== selected.length) { setError(t('stale')); return }
        run('followup', {
          ...(snapshot.observationId ? { observationId: snapshot.observationId } : {}),
          action: 'select-records',
          recordIds,
          locale: t('languageCode'),
        })
        return
      }
      if (action.startsWith('control:')) {
        const ref = action.slice('control:'.length)
        if (!snapshot.observationId || !ref) return
        const control = snapshot.controls.find(c => c.ref === ref)
        if (!control || (!control.canClick && !control.approval?.includes('click'))) return
        run('triggerControl', {
          observationId: snapshot.observationId,
          ref,
          action: 'click',
          ...(!compact ? { continueAgent: true } : {}),
        })
        return
      }
      if (action.startsWith('search:')) {
        const [, ref, fieldId] = action.split(':')
        if (!snapshot.observationId || !ref) return
        const query = submittedValue(payload, fieldId)
        if (!query) return
        run('searchSite', { observationId: snapshot.observationId, ref, query })
        return
      }
      if (action.startsWith('fill:') || action.startsWith('select-option:')) {
        const isSelect = action.startsWith('select-option:')
        const [, ref, fieldId] = action.split(':')
        if (!snapshot.observationId || !ref) return
        const text = submittedValue(payload, fieldId)
        if (!text) return
        run('triggerControl', {
          observationId: snapshot.observationId,
          ref,
          action: isSelect ? 'select' : 'fill',
          text,
          ...(!compact ? { continueAgent: true } : {}),
        })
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
    <LiveDataStatus placement={compact ? 'panel' : 'coverage'} source={snapshot} store={store} observationId={snapshot.observationId} canAct={canAct} t={t}
      presentationId={live && state?.observation?.id === snapshot.observationId && state?.presentation?.id === snapshot.id ? snapshot.id : undefined} />
    {error && <p className="lw-agent-error" role="alert">{error}</p>}
    <GenuiActionContext.Provider value={handleAction}>
      <ErrorBoundary>
        <GenuiBlock
          key={layout.version}
          {...(interactions.current?.id === snapshot.id ? { initialState: interactions.current.state } : {})}
          onStateSnapshot={state => { interactions.current = { id: snapshot.id, state } }}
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
})
