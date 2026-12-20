import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { AgentRecord, PageObservation } from '../agent-contract.js'
import type { AgentTranslate } from '../agent-locales.js'
import { errorHint } from './agent-errors.js'
import { LiveDataStatus } from './LiveDataStatus.js'
import { Icon } from './Icon.js'
import { currentListing, type RecordFilters, type workspaceStore } from './workspace-store.js'

const empty: RecordFilters = { query: '', type: '', tags: [], compare: [] }
const toggle = (values: string[], value: string) => values.includes(value)
  ? values.filter(entry => entry !== value) : [...values, value]
const normalize = (value: string) => value.normalize('NFKC').toLowerCase()
const symbols = ['layers', 'nodes', 'file', 'box'] as const

function Highlight({ text, term }: { text: string; term: string }) {
  const index = term ? text.toLowerCase().indexOf(term) : -1
  if (index < 0) return <>{text}</>
  return <>{text.slice(0, index)}<mark>{text.slice(index, index + term.length)}</mark>{text.slice(index + term.length)}</>
}

function RecordBody({ row, index, term, tags, toggleTag, t }: {
  row: AgentRecord; index: number; term: string; tags: string[]; toggleTag: (tag: string) => void; t: AgentTranslate
}) {
  const [open, setOpen] = useState(false)
  const labels = [...new Set(row.tags.filter(Boolean))]
  const full = row.description
  const brief = full.length > 80 || labels.length > 3
  const start = Math.max(0, full.toLowerCase().indexOf(term) - 22)
  const description = open || full.length <= 80 ? full :
    (start ? '…' : '') + full.slice(start, start + 80) + (start + 80 < full.length ? '…' : '')
  const symbol = symbols[index % symbols.length] ?? 'layers'
  return <>
    <div className="lw-record-head">
      <span className={'lw-symbol ' + symbol}><Icon name={symbol} size={19} /></span>
      <div>
        <h3><Highlight text={row.name} term={term} /></h3>
        {(row.type || row.version) && <div className="lw-caption">{[row.type, row.version].filter(Boolean).join(' · ')}</div>}
      </div>
    </div>
    {description && <p className="lw-description"><Highlight text={description} term={term} /></p>}
    {(!!labels.length || brief) && <div className="lw-tags">
      {(open ? labels : labels.slice(0, 3)).map(tag => <button key={tag} aria-pressed={tags.includes(tag)}
        aria-label={t('filterTag') + ' ' + tag} onClick={() => toggleTag(tag)}>{tag}</button>)}
      {brief && <button className="lw-link" aria-expanded={open} onClick={() => setOpen(!open)}>
        {!open && labels.length > 3 && '+' + (labels.length - 3) + ' '}{t(open ? 'less' : 'more')}<Icon name="chevron" size={13} />
      </button>}
    </div>}
  </>
}

type Props = {
  store: ReturnType<typeof workspaceStore>
  observation: PageObservation
  t: AgentTranslate
  compact?: boolean
}

export function QueryResults({ store, observation, t, compact = false }: Props) {
  const { state, filters = empty, busy, connection } = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const { records, recordsState } = observation
  const input = useRef<HTMLInputElement>(null)
  const comparison = useRef<HTMLElement>(null)
  const revealPair = useRef(false)
  const [more, setMore] = useState(false)
  const [error, setError] = useState('')
  const canAct = connection === 'connected' && !busy && state?.phase === 'ready' && !state.agentRunning
  const update = (patch: Partial<RecordFilters>) => {
    store.setFilters(observation.id, { ...filters, ...patch })
    if (!patch.compare) setMore(false)
  }
  const reset = () => {
    update({ query: '', type: '', tags: [] })
    input.current?.focus()
  }
  const toggleTag = (tag: string) => update({ tags: toggle(filters.tags, tag) })
  const compare = (id: string) => {
    const ids = toggle(filters.compare, id)
    revealPair.current = ids.length === 2
    update({ compare: ids })
  }
  useLayoutEffect(() => {
    // Keep focus where the second pick was made, even if the other surface is also mounted.
    if (revealPair.current && comparison.current) {
      comparison.current.focus({ preventScroll: true })
      comparison.current.scrollIntoView({ block: 'nearest' })
    }
    revealPair.current = false
  }, [filters.compare])
  const select = async (recordId: string) => {
    const latest = store.getSnapshot().state
    if (!canAct || latest?.phase !== 'ready' || latest.agentRunning || currentListing(latest)?.id !== observation.id) return
    setError('')
    try { await store.perform('select', { observationId: observation.id, recordId, locale: t('languageCode') }) }
    catch (cause) { setError(errorHint(cause instanceof Error ? cause.message : undefined, t)) }
  }
  const selectButton = (row: AgentRecord) => state?.selectedId === row.id
    ? <span className="lw-chosen"><Icon name="check" />{t('selected')}</span>
    : <button className="lw-link lw-inspect" disabled={!canAct} aria-label={t('inspect') + ' ' + row.name}
        onClick={() => void select(row.id)}>{t('inspect')}<Icon name="arrow" size={15} /></button>

  const terms = normalize(filters.query).trim().split(/\s+/).filter(Boolean)
  const filtered = !!(filters.query || filters.tags.length || filters.type)
  const candidates = records.filter(row => {
    if (!filters.tags.every(tag => row.tags.includes(tag))) return false
    if (!terms.length) return true
    const text = normalize([row.name, row.type, row.version, row.description, ...row.tags].join(' '))
    return terms.every(term => text.includes(term))
  })
  const matches = candidates.filter(row => !filters.type || row.type === filters.type)
  const types = [...new Set(records.map(row => row.type))]
  const options = types.filter(Boolean).map(type => ({ type, count: candidates.filter(row => row.type === type).length }))
  const pair = filters.compare.flatMap(id => records.filter(row => row.id === id))
  const remaining = pair.length === 2 ? matches.filter(row => !pair.includes(row)) : matches
  const limit = compact ? 3 : 12
  const shown = more ? remaining : remaining.slice(0, limit)
  return <section className="lw-query" aria-label={t('queryResults')}>
    <div className="lw-query-title">
      <h3>{t('queryResults')} <span aria-live="polite" aria-atomic="true">{filtered ? matches.length + ' / ' : ''}{records.length}</span></h3>
      {filtered && <button className="lw-link" onClick={reset}>{t('resetFilters')}</button>}
    </div>
    <LiveDataStatus placement={compact ? 'coverage' : 'panel'} source={observation} store={store} observationId={observation.id} t={t} canAct={canAct}
      presentationId={state?.phase !== 'human' && state?.observation?.id === observation.id && state.presentation?.observationId === observation.id ? state.presentation.id : undefined} />
    {!!records.length && <>
      <div className="lw-filter">
        <div className="lw-search">
          <Icon name="search" size={18} />
          <input ref={input} type="search" aria-label={t('filterRecords')} autoComplete="off" maxLength={200}
            value={filters.query} placeholder={t('filterRecords')} onChange={event => update({ query: event.target.value })}
            onKeyDown={event => {
              if (event.key === 'Escape' && filters.query && !event.nativeEvent.isComposing) {
                event.preventDefault(); event.stopPropagation(); update({ query: '' })
              }
            }} />
          {filters.query && <button aria-label={t('clearSearch')} onClick={() => { update({ query: '' }); input.current?.focus() }}><Icon name="close" /></button>}
        </div>
        {types.length > 1 && (options.length > 4 || options.some(option => option.type.length > 14)
          ? <select aria-label={t('type')} value={filters.type} onChange={event => update({ type: event.target.value })}>
            <option value="">{t('allTypes')} · {candidates.length}</option>
            {options.map(({ type, count }) => <option key={type} value={type}>{type} · {count}</option>)}
          </select>
          : <div className="lw-facets" role="group" aria-label={t('type')}>
            {[{ type: '', count: candidates.length }, ...options].map(({ type, count }) =>
              <button key={type} aria-pressed={type === filters.type} onClick={() => update({ type: filters.type === type ? '' : type })}>
                {type || t('allTypes')}<span>{count}</span>
              </button>)}
          </div>)}
        {!!filters.tags.length && <div className="lw-active-tags">
          {filters.tags.map(tag => <button key={tag} aria-label={t('removeTag') + ' ' + tag} onClick={() => toggleTag(tag)}>{tag}<Icon name="close" size={13} /></button>)}
        </div>}
      </div>
      {!!pair.length && <section className="lw-compare" ref={comparison} tabIndex={-1} aria-label={t('comparison')}>
        <header><strong><Icon name="compare" />{t('comparison')} {pair.length}/2</strong><button className="lw-link" onClick={() => update({ compare: [] })}>{t('clearCompare')}</button></header>
        {pair.length === 1 && <p className="lw-caption">{t('addAnother')}</p>}
        <div>{pair.map(row => <div key={row.id}>
          <button className="lw-remove" aria-label={t('removeCompare') + ' ' + row.name} onClick={() => compare(row.id)}><Icon name="close" size={14} /></button>
          <strong>{row.name}</strong>
          {pair.length === 2 && <>
            <small>{[row.type, row.version, ...row.tags].filter(Boolean).join(' · ')}
              {!matches.includes(row) && <span className="lw-outside">{t('outsideFilter')}</span>}
            </small>
            <p>{row.description || t('noDescription')}</p>
            {selectButton(row)}
          </>}
        </div>)}</div>
      </section>}
    </>}
    {error && <p className="lw-agent-error" role="alert">{error}</p>}
    {!matches.length && <div className="lw-no-matches">
      <Icon name="search" size={22} />
      <p>{t(records.length ? 'noMatches' : recordsState === 'loading' ? 'loadingRecords' : 'noRows')}</p>
      {!!records.length && <button onClick={reset}>{t('showAll')}</button>}
    </div>}
    {pair.length === 2 && remaining.length > 0 && <div className="lw-caption">{t('otherMatches')} · {remaining.length}</div>}
    <div className="lw-records">
      {shown.map(row => {
        const pinned = filters.compare.includes(row.id)
        return <article key={row.id} data-selected={state?.selectedId === row.id} data-compared={pinned}>
          <RecordBody row={row} index={types.indexOf(row.type)} term={terms[0] ?? ''} tags={filters.tags} toggleTag={toggleTag} t={t} />
          {records.length > 1 && pair.length < 2 && <button className="lw-link lw-compare-toggle" aria-pressed={pinned}
            aria-label={t('comparison') + ' ' + row.name} onClick={() => compare(row.id)}>
            <Icon name={pinned ? 'check' : 'compare'} size={15} />{t(pinned ? 'comparing' : 'comparison')}
          </button>}
          {selectButton(row)}
        </article>
      })}
    </div>
    {remaining.length > limit && <button className="lw-load-more" aria-expanded={more} onClick={() => setMore(!more)}>
      {more ? t('less') : t('showMore') + ' (' + (remaining.length - limit) + ')'}<Icon name="chevron" />
    </button>}
    <details className="lw-source">
      <summary><Icon name="clock" size={14} />{t('scope')}<Icon name="chevron" size={14} /></summary>
      <div>{t('captured')} · <time dateTime={observation.capturedAt}>{new Date(observation.capturedAt).toLocaleString()}</time></div>
      <div>{t('source')} · {observation.url}</div>
    </details>
  </section>
}
