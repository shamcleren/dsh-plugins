import { useCallback, useEffect, useRef, useState } from 'react'
import type { AgentRemote, ManagedSiteInfo, SiteConfigData, SiteListResponse } from '../agent-contract.js'
import type { AgentTranslate } from '../agent-locales.js'
import { errorHint } from './agent-errors.js'
import { Icon } from './Icon.js'

const recordFields = [
  ['card', 'cardSelector', '.result-card'], ['name', 'name', '.title'], ['description', 'descriptionSelector', '.description'],
  ['type', 'type', '.type'], ['version', 'version', '.version'], ['tags', 'tagSelector', '.tag'],
] as const
const unused = ':not(*)'
const selectors = () => ({
  search: unused, results: unused, card: unused, name: unused, description: unused, type: unused, version: unused, tags: unused,
})

interface FormDraft {
  previousId?: string
  id: string
  name: string
  url: string
  allowedOrigins: string
  loginPaths: string
  readOnlyLabels: string
  promptHint: string
  navigationPaths: string
  navigationQueryKeys: string
  approvalPaths: string
  blockedHosts: string
  screenshotMasks: string
  emptyText: string
  setDefault: boolean
  selectors: NonNullable<SiteConfigData['selectors']>
  execution?: SiteConfigData['execution']
}

const emptyDraft = (setDefault = false): FormDraft => ({
  id: '', name: '', url: '', allowedOrigins: '', loginPaths: '', readOnlyLabels: '',
  promptHint: '', navigationPaths: '', navigationQueryKeys: '', approvalPaths: '',
  blockedHosts: '', screenshotMasks: '', emptyText: '', setDefault, selectors: selectors(),
})

const splitList = (value: string): string[] => value.split(/[\n,]+/).map(item => item.trim()).filter(Boolean)

function draftFromSite(entry: ManagedSiteInfo, isDefault: boolean): FormDraft {
  const { site } = entry
  return {
    previousId: entry.id,
    id: site.id ?? entry.id,
    name: site.name,
    url: site.url,
    allowedOrigins: site.allowedOrigins.join('\n'),
    loginPaths: (site.loginPaths ?? []).join(', '),
    readOnlyLabels: (site.readOnlyLabels ?? []).join(', '),
    promptHint: site.promptHint ?? '',
    navigationPaths: (site.navigationPaths ?? []).join(', '),
    navigationQueryKeys: (site.navigationQueryKeys ?? []).join(', '),
    approvalPaths: (site.approvalPaths ?? []).join(', '),
    blockedHosts: (site.blockedHosts ?? []).join(', '),
    screenshotMasks: (site.screenshotMasks ?? []).join(', '),
    emptyText: site.emptyText ?? '',
    setDefault: isDefault,
    selectors: site.selectors ?? selectors(),
    ...(site.execution ? { execution: site.execution } : {}),
  }
}

export function SiteManager({ sessionId, remote, t, startAdding, initialSite, activeSiteId, disabled, onChanged, onClose }: {
  sessionId: string
  remote: AgentRemote
  t: AgentTranslate
  activeSiteId?: string
  disabled: boolean
  startAdding: boolean
  initialSite?: { name: string; url: string }
  onChanged: () => void
  onClose: () => void
}) {
  const [sites, setSites] = useState<ManagedSiteInfo[]>([])
  const [defaultSiteId, setDefaultSiteId] = useState<string>()
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [draft, setDraft] = useState<FormDraft | null>(() => {
    if (!startAdding) return null
    const base = emptyDraft(true)
    if (!initialSite) return base
    let cleanUrl = initialSite.url
    let origin = ''
    try {
      const parsed = new URL(initialSite.url)
      cleanUrl = `${parsed.origin}${parsed.pathname}`
      origin = parsed.origin
    } catch { /* keep raw */ }
    return { ...base, name: initialSite.name, url: cleanUrl, allowedOrigins: origin }
  })
  const inFlight = useRef(false)

  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      const result = await remote.call('listSites', { sessionId }, signal) as SiteListResponse
      if (signal?.aborted) return
      setSites(result.sites ?? [])
      setDefaultSiteId(result.defaultSiteId)
      setError('')
    } catch (cause) {
      if (!signal?.aborted) setError(errorHint(cause instanceof Error ? cause.message : undefined, t))
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }, [remote, sessionId, t])

  useEffect(() => {
    const abort = new AbortController()
    void refresh(abort.signal)
    return () => abort.abort()
  }, [refresh])

  const run = async (work: () => Promise<void>) => {
    if (inFlight.current || disabled) return
    inFlight.current = true; setBusy(true); setError('')
    try { await work() }
    catch (cause) { setError(errorHint(cause instanceof Error ? cause.message : undefined, t)) }
    finally { inFlight.current = false; setBusy(false) }
  }

  const submitForm = (event: React.FormEvent) => {
    event.preventDefault()
    if (!draft) return
    const url = draft.url.trim()
    const name = draft.name.trim()
    if (!name || !url) { setError(t('requiredHelp')); return }
    let allowedOrigins = splitList(draft.allowedOrigins)
    if (!allowedOrigins.length) {
      try { allowedOrigins = [new URL(url).origin] } catch { setError(t('invalidSiteHelp')); return }
    }
    const mapped = { ...draft.selectors }
    for (const [key] of recordFields) mapped[key] = mapped[key].trim() || unused
    if (recordFields.some(([key]) => mapped[key] !== unused)) {
      try {
        if (mapped.card === unused || mapped.name === unused) throw new Error('missing-selector')
        // Parse on a detached node. A selector must never be evaluated against the host UI.
        const probe = document.createElement('div')
        for (const [key] of recordFields) probe.querySelector(mapped[key])
      } catch { setError(t('invalidSelector')); return }
    }
    const site: SiteConfigData = {
      ...(draft.id.trim() ? { id: draft.id.trim() } : {}),
      name,
      url,
      allowedOrigins,
      blockedHosts: splitList(draft.blockedHosts),
      loginPaths: splitList(draft.loginPaths),
      navigationPaths: splitList(draft.navigationPaths),
      navigationQueryKeys: splitList(draft.navigationQueryKeys),
      approvalPaths: splitList(draft.approvalPaths),
      readOnlyLabels: splitList(draft.readOnlyLabels),
      ...(draft.promptHint.trim() ? { promptHint: draft.promptHint.trim() } : {}),
      ...(draft.emptyText.trim() ? { emptyText: draft.emptyText.trim() } : {}),
      screenshotMasks: splitList(draft.screenshotMasks),
      ...(Object.values(mapped).some(value => value !== unused) ? { selectors: mapped } : {}),
      ...(draft.execution ? { execution: draft.execution } : {}),
    }
    void run(async () => {
      const response = await remote.call('saveSite', {
        sessionId,
        ...(draft.previousId ? { previousId: draft.previousId } : {}),
        site,
        setDefault: draft.setDefault,
        activate: !sites.length,
      }) as SiteListResponse
      setSites(response.sites ?? [])
      setDefaultSiteId(response.defaultSiteId)
      setDraft(null)
      onChanged()
      if (!sites.length) onClose()
    })
  }

  const update = <K extends keyof FormDraft>(key: K, value: FormDraft[K]) => {
    setDraft(current => current ? { ...current, [key]: value } : current)
  }

  return <section className="lw-site-manager" aria-label={t('sitesTitle')}>
    <header className="lw-site-header">
      <div>
        <h3>{t('sitesTitle')}</h3>
        <p className="lw-agent-caption">{t('sitesSubtitle')}</p>
      </div>
      <div className="lw-agent-tools">
        {!draft && <button className="lw-approve" disabled={loading || disabled || busy} onClick={() => { setError(''); setDraft(emptyDraft(!sites.length)) }}><Icon name="plus" />{t('addSite')}</button>}
        <button onClick={onClose}>{t('backToWorkspace')}</button>
      </div>
    </header>
    {error && <p className="lw-agent-error" role="alert">{error}</p>}
    {draft && <form className="lw-site-form" onSubmit={submitForm}>
      <h4>{t(draft.previousId ? 'siteFormEditTitle' : 'siteFormAddTitle')}</h4>
      <label>{t('siteNameLabel')} *<input required maxLength={100} placeholder={t('siteNamePlaceholder')} value={draft.name} onChange={e => update('name', e.target.value)} /></label>
      <label>{t('siteUrlLabel')} *<input required type="url" maxLength={2000} placeholder={t('siteUrlPlaceholder')} value={draft.url} onChange={e => update('url', e.target.value)} /></label>
      <label>{t('siteOriginsLabel')}<textarea rows={2} value={draft.allowedOrigins} onChange={e => update('allowedOrigins', e.target.value)} /></label>
      <label>{t('siteLoginPathsLabel')}<input value={draft.loginPaths} onChange={e => update('loginPaths', e.target.value)} /></label>
      <label>{t('siteReadOnlyLabelsLabel')}<input value={draft.readOnlyLabels} onChange={e => update('readOnlyLabels', e.target.value)} /></label>
      <label>{t('sitePromptHintLabel')}<textarea rows={2} maxLength={2000} value={draft.promptHint} onChange={e => update('promptHint', e.target.value)} /></label>
      <details>
        <summary>{t('mapRecords')}</summary>
        <p className="lw-caption">{t('mapHelp')}</p>
        <div className="lw-selector-grid">
          {recordFields.map(([key, label, placeholder]) => <label key={key}>{t(label)}
            <input maxLength={300} placeholder={placeholder} spellCheck={false}
              value={draft.selectors[key] === unused ? '' : draft.selectors[key]}
              onChange={e => update('selectors', { ...draft.selectors, [key]: e.target.value })} />
          </label>)}
        </div>
      </details>
      <details>
        <summary>{t('siteAdvanced')}</summary>
        <label>{t('siteIdLabel')}<input maxLength={64} value={draft.id} onChange={e => update('id', e.target.value)} /></label>
        <label>{t('siteNavPathsLabel')}<input value={draft.navigationPaths} onChange={e => update('navigationPaths', e.target.value)} /></label>
        <label>{t('siteNavQueryKeysLabel')}<input value={draft.navigationQueryKeys} onChange={e => update('navigationQueryKeys', e.target.value)} /></label>
        <label>{t('siteApprovalPathsLabel')}<input value={draft.approvalPaths} onChange={e => update('approvalPaths', e.target.value)} /></label>
        <label>{t('siteBlockedHostsLabel')}<input value={draft.blockedHosts} onChange={e => update('blockedHosts', e.target.value)} /></label>
        <label>{t('siteMasksLabel')}<input value={draft.screenshotMasks} onChange={e => update('screenshotMasks', e.target.value)} /></label>
        <label>{t('siteEmptyTextLabel')}<input maxLength={100} value={draft.emptyText} onChange={e => update('emptyText', e.target.value)} /></label>
      </details>
      <label className="lw-site-checkbox"><input type="checkbox" checked={draft.setDefault} onChange={e => update('setDefault', e.target.checked)} />{t('siteSetDefaultLabel')}</label>
      <div className="lw-agent-actions">
        <button type="submit" className="lw-approve" disabled={loading || disabled || busy}>{t('saveSite')}</button>
        <button type="button" disabled={busy} onClick={() => { setDraft(null); setError('') }}>{t('cancelEdit')}</button>
      </div>
    </form>}
    {draft ? null : loading ? <p className="lw-agent-caption">{t('loading')}</p> : !sites.length ? <p className="lw-agent-empty">{t('noSitesYet')}</p> : <div className="lw-agent-list">
      {sites.map(entry => {
        const isActive = entry.id === activeSiteId
        const isDefault = entry.id === defaultSiteId
        return <article key={entry.id} data-selected={isActive}>
          <div>
            <span className="lw-agent-eyebrow">
              {t(entry.source === 'config' ? 'siteSourceConfig' : 'siteSourceUser')}
              {isDefault ? ' · ' + t('defaultSite') : ''}
              {isActive ? ' · ' + t('activeSite') : ''}
            </span>
            <h3>{entry.site.name}</h3>
            <p>{entry.site.url}</p>
            {entry.site.promptHint && <p className="lw-agent-caption">{entry.site.promptHint}</p>}
          </div>
          <div className="lw-agent-tools">
            {!isActive && <button disabled={disabled || busy} onClick={() => { void run(async () => { await remote.call('selectSite', { sessionId, siteId: entry.id }); onChanged(); onClose() }) }}>{t('useSite')}</button>}
            {!isDefault && <button disabled={disabled || busy} onClick={() => { void run(async () => { const res = await remote.call('selectSite', { sessionId, siteId: entry.id, setDefault: true, switchSession: false }) as SiteListResponse; setDefaultSiteId(res.defaultSiteId ?? entry.id); onChanged() }) }}>{t('setDefaultSite')}</button>}
            {entry.source === 'user' && <>
              <button disabled={disabled || busy} onClick={() => { setError(''); setDraft(draftFromSite(entry, isDefault)) }}>{t('editSite')}</button>
              <button disabled={disabled || busy} onClick={() => { void run(async () => { const res = await remote.call('deleteSite', { siteId: entry.id }) as SiteListResponse; setSites(res.sites ?? []); setDefaultSiteId(res.defaultSiteId); onChanged() }) }}>{t('deleteSite')}</button>
            </>}
          </div>
        </article>
      })}
    </div>}
  </section>
}
