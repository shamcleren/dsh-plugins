import { useState } from 'react'
import { MAX_RECORDS, type PageObservation, type PresentationSnapshot } from '../agent-contract.js'
import type { AgentTranslate } from '../agent-locales.js'
import { Icon } from './Icon.js'
import { errorHint } from './agent-errors.js'
import type { workspaceStore } from './workspace-store.js'

type Props = {
  source: PresentationSnapshot | PageObservation
  presentationId?: string | undefined
  observationId?: string | undefined
  store?: ReturnType<typeof workspaceStore> | undefined
  canAct: boolean
  placement?: 'panel' | 'header' | 'coverage'
  t: AgentTranslate
}

export function LiveDataStatus({ source, store, presentationId, observationId, canAct, placement = 'panel', t }: Props) {
  const [error, setError] = useState('')
  const [reading, setReading] = useState(false)
  const refresh = (more: boolean) => {
    if (!canAct || !store || !observationId || !presentationId) return
    setError('')
    setReading(true)
    void store.perform('refreshPresentation', { presentationId, observationId, more })
      .catch(cause => setError(errorHint(cause instanceof Error ? cause.message : undefined, t)))
      .finally(() => setReading(false))
  }
  const { coverage, records, capturedAt } = source
  const partial = coverage?.partial
  const showRefresh = presentationId && placement !== 'coverage'
  const button = showRefresh && <button type="button" className="lw-refresh" disabled={!canAct || reading}
    title={t('refreshData')} aria-label={t('refreshData')} aria-busy={reading} onClick={() => refresh(false)}>
    <Icon name="refresh" />{placement === 'panel' && t('refreshData')}
  </button>
  const failure = error && <span role="alert" className="lw-agent-error">{error}</span>
  if (placement === 'header') return <>{button}{failure}</>
  if (!showRefresh && !source.truncated && !partial && !error) return null
  return <div className="lw-data-status">
    {showRefresh && <>
      <span title={t('liveScope')}>{t(canAct ? 'liveBindings' : 'captured')}</span>
      <time dateTime={capturedAt} title={t('captured')}>{new Date(capturedAt).toLocaleTimeString()}</time>
      {button}
    </>}
    {partial && <div className="lw-truncated" role="status">
      <Icon name="info" /><span>{t('partialRecords')} · {records.length} / {coverage.unknownTotal ? '?' : coverage.available}</span>
      {presentationId && coverage.more && records.length < MAX_RECORDS
        ? <button className="lw-link" disabled={!canAct} onClick={() => refresh(true)}>{t('readMoreRows')} <Icon name="arrow" size={14} /></button>
        : <span>{t('moreOnPage')}</span>}
    </div>}
    {source.truncated && !partial && <span className="lw-truncated"><Icon name="info" /><span>{t('truncated')}</span></span>}
    {failure}
  </div>
}
