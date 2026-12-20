import type { GenuiSpec } from '@changfenhuang/dsh-genui/embed'
import {
  MetricBind, RECORD_BATCH,
  type AgentRecord,
  type BlueprintLeafSection,
  type BlueprintSection,
  type ExecutionResult,
  type PageBlock,
  type PageField,
  type PresentationControl,
  type PresentationSnapshot,
} from '../agent-contract.js'
import type { AgentLocaleKey, AgentTranslate } from '../agent-locales.js'
import { aggregateChartData, buildRecordTableModel, documentBlocksOf, resolveMetric } from '../presentation.js'
import { plain } from './spec.js'

type GenuiNode = GenuiSpec['items'][number]
const CHART_PALETTE = ['#4d6bfe', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#06b6d4', '#ec4899', '#64748b']

export interface CompileGenuiOptions {
  t: AgentTranslate
  compact?: boolean
  selectedId?: string | undefined
  includeRecords?: boolean
}

function metricValue(snapshot: PresentationSnapshot, bind: MetricBind, t: AgentTranslate): string {
  const value = resolveMetric(snapshot, bind)
  if (value !== '—' && bind.kind.startsWith('records_') && snapshot.coverage?.partial) {
    return value + ' · ' + t('count') + ' ' + snapshot.records.length + '/' + (snapshot.coverage.unknownTotal ? '?' : snapshot.coverage.available)
  }
  return value
}

function formatFieldValue(field: PageField, t: AgentTranslate): string {
  if (field.state === 'redacted') return t('redacted')
  if (field.state === 'empty') return t('emptyValue')
  if (field.state === 'unread') return t('unread')
  if (field.checked) return t(field.checked)
  return plain(field.value || t('emptyValue'))
}

function controlButtonNode(control: PresentationControl, t: AgentTranslate): GenuiNode {
  const highRisk = !!control.highRisk
  const suffix = highRisk ? ` · ${t('approvalActionHint')}` : ''
  return {
    type: 'button',
    label: plain(control.label.slice(0, 48)) + suffix,
    tone: highRisk ? 'danger' : control.canClick ? 'ghost' : 'primary',
    small: true,
    action: `control:${control.ref}`,
  }
}

function buildRecordDetailNodes(
  row: AgentRecord,
  t: AgentTranslate,
  selectedId?: string,
  shownKeys?: ReadonlySet<string>,
): GenuiNode[] {
  const items: GenuiNode[] = []
  if (row.description.trim()) {
    items.push({ type: 'text', size: 'body', content: plain(row.description) })
  }
  // Only show extra metadata keys not already visible in the table columns above.
  const extraMeta = Object.entries(row.meta ?? {}).filter(([key, val]) => val.trim() && !shownKeys?.has(key))
  if (extraMeta.length) {
    items.push({
      type: 'keyvalue',
      pairs: extraMeta.slice(0, 8).map(([key, value]) => ({ key: plain(key), value: plain(value) })),
    })
  }
  const tags = [...new Set(row.tags.filter(Boolean))]
  if (tags.length) {
    items.push({
      type: 'row',
      wrap: true,
      items: tags.slice(0, 8).map(tag => ({ type: 'badge', label: plain(tag), tone: 'accent' })),
    })
  }
  const actionNodes: GenuiNode[] = []
  if (selectedId === row.id) {
    actionNodes.push({ type: 'badge', label: t('selected'), tone: 'success' })
  } else {
    actionNodes.push({
      type: 'button',
      label: t('inspect'),
      tone: 'primary',
      small: true,
      action: `select:${row.id}`,
    })
  }
  for (const act of row.actions.slice(0, 2)) {
    if (act.label && act.ref) {
      actionNodes.push({
        type: 'button',
        label: plain(act.label.slice(0, 40)),
        tone: 'ghost',
        small: true,
        action: `control:${act.ref}`,
      })
    }
  }
  items.push({ type: 'row', wrap: true, items: actionNodes })
  return items
}

function buildRecordEntityCard(row: AgentRecord, t: AgentTranslate, selectedId?: string): GenuiNode {
  const metadata: Array<{ label: string; value: string }> = []
  if (row.type) metadata.push({ label: t('type'), value: plain(row.type) })
  if (row.version) metadata.push({ label: t('version'), value: plain(row.version) })
  for (const [k, v] of Object.entries(row.meta ?? {})) {
    if (metadata.length >= 4) break
    if (!v.trim() || v === row.name || v === row.type || v === row.version) continue
    metadata.push({ label: plain(k), value: plain(v.slice(0, 60)) })
  }
  if (!metadata.length && row.tags.length) {
    metadata.push({ label: t('tags'), value: plain(row.tags.slice(0, 3).join(' · ')) })
  }
  const actions: Array<{ label: string; action: string; tone?: 'primary' | 'ghost' }> = []
  if (selectedId !== row.id) {
    actions.push({ label: t('inspect'), action: `select:${row.id}`, tone: 'primary' })
  }
  for (const act of row.actions.slice(0, 1)) {
    if (act.label && act.ref) actions.push({ label: plain(act.label.slice(0, 32)), action: `control:${act.ref}`, tone: 'ghost' })
  }
  return {
    type: 'entity-card',
    name: plain(row.name),
    ...(row.description.trim() ? { description: plain(row.description.slice(0, 180)) } : {}),
    ...(metadata.length ? { metadata } : {}),
    ...(actions.length ? { actions } : {}),
  }
}

function buildRecordsCardsNode(
  snapshot: PresentationSnapshot,
  t: AgentTranslate,
  opts: { layout?: 'carousel' | 'grid' | undefined; cols?: number | undefined; limit?: number | undefined; compact?: boolean | undefined; selectedId?: string | undefined },
): GenuiNode | undefined {
  if (!snapshot.records.length) return undefined
  const limit = Math.max(1, Math.min(opts.limit ?? 12, 24))
  const cards = snapshot.records.slice(0, limit).map(row => buildRecordEntityCard(row, t, opts.selectedId))
  if (opts.layout === 'grid') {
    const cols = opts.compact ? 1 : Math.min(opts.cols ?? 2, cards.length, 3)
    return { type: 'grid', cols: Math.max(1, cols), items: cards }
  }
  return {
    type: 'carousel',
    title: t('queryResults'),
    itemWidth: opts.compact ? 250 : 280,
    gap: 3,
    items: cards,
  }
}

export function choiceLabel(snapshot: PresentationSnapshot, row: AgentRecord): string {
  const name = plain(row.name).slice(0, 160)
  return snapshot.records.some(other => other.id !== row.id && plain(other.name).slice(0, 160) === name)
    ? name + ' · ' + row.id : name
}

function buildRecordsChoicesNode(
  snapshot: PresentationSnapshot,
  t: AgentTranslate,
  opts: { title?: string | undefined; prompt?: string | undefined; mode?: 'single' | 'multi' | undefined; submitLabel?: string | undefined; recommendedIndex?: number | undefined; limit?: number | undefined },
): GenuiNode | undefined {
  if (!snapshot.records.length) return undefined
  const limit = Math.max(1, Math.min(opts.limit ?? 6, 10))
  return {
    type: 'choices',
    ...(opts.title ? { title: plain(opts.title) } : {}),
    prompt: opts.prompt ? plain(opts.prompt) : t('pickRecordPrompt'),
    mode: opts.mode ?? 'single',
    submit: opts.submitLabel ? plain(opts.submitLabel) : t('inspectSelected'),
    action: 'select-records',
    items: snapshot.records.slice(0, limit).map((row, idx) => {
      const meta = [...new Set([row.type, row.version, ...row.tags].filter(Boolean))].slice(0, 3).join(' · ')
      return {
        label: choiceLabel(snapshot, row),
        ...(row.description.trim() ? { hint: plain(row.description.slice(0, 120)) } : {}),
        ...(meta ? { meta: plain(meta) } : {}),
        ...(opts.recommendedIndex === idx ? { recommended: true } : {}),
      }
    }),
  }
}

function buildRecordsTableSection(
  snapshot: PresentationSnapshot,
  t: AgentTranslate,
  opts: {
    idPrefix: string
    title?: string | undefined
    columns?: readonly string[] | undefined
    filterId?: string | undefined
    filterable?: boolean | undefined
    expandable?: boolean | undefined
    wrap?: boolean | undefined
    selectedId?: string | undefined
  },
): GenuiNode[] {
  if (!snapshot.records.length) return [{ type: 'text', size: 'muted', content: t(snapshot.recordsState === 'loading' ? 'loading' : snapshot.recordsState === 'empty' ? 'noRows' : 'partialPage') }]
  const model = buildRecordTableModel(
    snapshot.records,
    { name: t('name'), type: t('type'), version: t('version'), tags: t('tags'), description: t('descriptionSelector') },
    opts.columns,
    snapshot.columns,
  )
  const shownKeys = new Set([...model.keys, ...model.columns])
  const ownFilterId = !opts.filterId && opts.filterable !== false ? `${opts.idPrefix}-filter` : undefined
  const filterId = opts.filterId ?? ownFilterId
  const items: GenuiNode[] = []
  if (ownFilterId) {
    items.push({ type: 'input', id: ownFilterId, placeholder: t('filterTable') })
  }
  const details = opts.expandable !== false
    ? snapshot.records.map(row => buildRecordDetailNodes(row, t, opts.selectedId, shownKeys))
    : undefined
  // GenUI caps each table at 50 rows. All batches share a single local filter.
  for (let i = 0; i < model.rows.length; i += RECORD_BATCH) {
    if (i > 0) {
      const end = Math.min(i + RECORD_BATCH, model.rows.length)
      const range = end === i + 1 ? String(end) : `${i + 1}–${end}`
      items.push({ type: 'text', size: 'muted', content: `${t('batchRows')} ${range} / ${model.rows.length} · ${t('batchSort')}` })
    }
    items.push({
      type: 'table',
      columns: model.columns.map(plain),
      rows: model.rows.slice(i, i + RECORD_BATCH).map(row => row.map(plain)),
      types: model.types,
      wrap: opts.wrap ?? true,
      ...(filterId ? { filter: filterId } : {}),
      ...(details ? { details: details.slice(i, i + RECORD_BATCH) } : {}),
    })
  }
  if (opts.title) {
    return [{ type: 'card', title: plain(opts.title), flat: true, items }]
  }
  return items
}

function buildDocTableSection(
  block: Extract<PageBlock, { kind: 'table' }>,
  t: AgentTranslate,
  opts: { idPrefix: string; title?: string | undefined; filterId?: string | undefined; filterable?: boolean | undefined; wrap?: boolean | undefined },
): GenuiNode[] {
  if (!block.rows.length && !block.columns.length) return []
  const colCount = Math.max(block.columns.length, block.rows[0]?.length ?? 0)
  const columns = (block.columns.length ? block.columns : Array.from({ length: colCount }, (_, i) => `#${i + 1}`)).map(plain)
  const rows = block.rows.map(row => Array.from({ length: columns.length }, (_, i) => plain(row[i] ?? '')))
  const actionMap = new Map<number, { ref: string; label: string }>()
  for (const act of block.rowActions ?? []) if (!actionMap.has(act.row)) actionMap.set(act.row, act)
  const details = actionMap.size
    ? rows.map((_, rowIdx) => {
        const act = actionMap.get(rowIdx)
        if (!act) return null
        return [{
          type: 'row',
          wrap: true,
          items: [{
            type: 'button',
            label: `${t('viewDetails')} · ${plain(act.label.slice(0, 40))}`,
            tone: 'primary',
            small: true,
            action: `control:${act.ref}`,
          }],
        }] as GenuiNode[]
      })
    : undefined
  const ownFilterId = !opts.filterId && opts.filterable !== false && rows.length >= 4 ? `${opts.idPrefix}-filter` : undefined
  const filterId = opts.filterId ?? ownFilterId
  const items: GenuiNode[] = []
  if (ownFilterId) items.push({ type: 'input', id: ownFilterId, placeholder: t('filterTable') })
  items.push({
    type: 'table',
    columns,
    rows,
    wrap: opts.wrap ?? true,
    ...(filterId ? { filter: filterId } : {}),
    ...(details ? { details } : {}),
  })
  const title = opts.title ?? block.title
  return title ? [{ type: 'card', title: plain(title), flat: true, items }] : items
}

function buildFieldsCard(block: Extract<PageBlock, { kind: 'fields' }>, t: AgentTranslate, customTitle?: string): GenuiNode | undefined {
  if (!block.fields.length) return undefined
  return {
    type: 'card',
    title: plain(customTitle || block.title || t('fields')),
    flat: true,
    items: [{
      type: 'keyvalue',
      pairs: block.fields.slice(0, 24).map(field => ({
        key: plain(field.label || t(field.state === 'redacted' ? 'privateField' : 'unnamedField')),
        value: formatFieldValue(field, t),
      })),
    }],
  }
}

function buildListCard(block: Extract<PageBlock, { kind: 'list' }>, t: AgentTranslate, customTitle?: string): GenuiNode | undefined {
  if (!block.items.length) return undefined
  return {
    type: 'card',
    title: plain(customTitle || block.title || t('list')),
    flat: true,
    items: [{
      type: 'list',
      items: block.items.slice(0, 20).map(plain),
    }],
  }
}

function buildTextCard(block: Extract<PageBlock, { kind: 'text' }>, customTitle?: string): GenuiNode | undefined {
  if (!block.text.trim()) return undefined
  const title = customTitle ?? block.title
  const node: GenuiNode = { type: 'text', size: 'body', content: plain(block.text.slice(0, 2000)) }
  return title ? { type: 'card', title: plain(title), flat: true, items: [node] } : node
}

function buildGapsNode(snapshot: PresentationSnapshot, t: AgentTranslate): GenuiNode | undefined {
  const gaps = snapshot.document?.gaps ?? []
  if (!gaps.length) return undefined
  const kindKey = (kind: string): AgentLocaleKey => {
    if (kind === 'collapsed' || kind === 'graphic' || kind === 'embedded' || kind === 'editor' || kind === 'unread' || kind === 'unstructured') return kind
    return 'truncated'
  }
  const lines = gaps.slice(0, 6).map(gap => {
    const base = t(kindKey(gap.kind))
    return gap.label ? `${base} · ${plain(gap.label)}` : base
  })
  return {
    type: 'col',
    gap: 8,
    items: [
      { type: 'callout', tone: 'warning', title: t('readingGapsTitle'), content: lines.join('\n') },
      { type: 'row', wrap: true, items: [{ type: 'button', label: t('openLivePage'), tone: 'ghost', small: true, action: 'open-browser' }] },
    ],
  }
}

function executionStatusTone(status: ExecutionResult['status']): 'success' | 'danger' | 'warn' | 'accent' {
  if (status === 'completed') return 'success'
  if (status === 'failed') return 'danger'
  if (status === 'uncertain') return 'warn'
  return 'accent'
}

function buildExecutionsNodes(snapshot: PresentationSnapshot, t: AgentTranslate, customTitle?: string): GenuiNode[] {
  if (!snapshot.executions.length) return []
  const cards: GenuiNode[] = snapshot.executions.slice(0, 8).map(run => ({
    type: 'card',
    title: `${t(run.mode)} · ${new Date(run.startedAt).toLocaleTimeString()}`,
    flat: true,
    items: [
      { type: 'row', wrap: true, items: [{ type: 'badge', label: t(run.status), tone: executionStatusTone(run.status) }] },
      {
        type: 'keyvalue',
        pairs: [
          { key: t('message'), value: plain(run.input.slice(0, 300)) },
          { key: t('response'), value: plain((run.output || t(run.status === 'running' ? 'waitingResponse' : 'noResponse')).slice(0, 600)) },
          ...(run.error ? [{ key: t('executionError'), value: plain(run.error.slice(0, 200)) }] : []),
        ],
      },
    ],
  }))
  return customTitle ? [{ type: 'card', title: plain(customTitle), flat: true, items: cards }] : cards
}

function buildControlsBar(controls: readonly PresentationControl[], t: AgentTranslate, title?: string): GenuiNode | undefined {
  const actionable = controls.filter(c => c.canClick || c.approval?.includes('click')).slice(0, 8)
  if (!actionable.length) return undefined
  const row: GenuiNode = {
    type: 'row',
    wrap: true,
    items: actionable.map(control => controlButtonNode(control, t)),
  }
  return title ? { type: 'card', title: plain(title), flat: true, items: [row] } : row
}

function buildPageSearchNode(
  snapshot: PresentationSnapshot,
  t: AgentTranslate,
  opts: { ref?: string | undefined; placeholder?: string | undefined; submitLabel?: string | undefined; idPrefix: string },
): GenuiNode | undefined {
  const target = opts.ref
    ? snapshot.controls.find(c => c.ref === opts.ref && c.purpose === 'search' && c.canFill)
    : snapshot.controls.find(c => c.purpose === 'search' && c.canFill)
  if (!target) return undefined
  const fieldId = `search_${opts.idPrefix}`
  return {
    type: 'row',
    wrap: true,
    items: [
      { type: 'input', id: fieldId, placeholder: opts.placeholder ? plain(opts.placeholder) : t('siteSearchPlaceholder') },
      { type: 'submit', label: opts.submitLabel ? plain(opts.submitLabel) : t('siteSearchAction'), action: `search:${target.ref}:${fieldId}`, groups: [fieldId] },
    ],
  }
}

function layoutHints(node: Record<string, unknown>): Record<string, unknown> {
  const hints: Record<string, unknown> = {}
  if (typeof node.span === 'number') hints.span = node.span
  if (node.when && typeof node.when === 'object') hints.when = node.when
  if (node.enableWhen && typeof node.enableWhen === 'object') hints.enableWhen = node.enableWhen
  if (typeof node.disabledReason === 'string') hints.disabledReason = node.disabledReason
  return hints
}

function applyHints(nodes: GenuiNode[], hints: Record<string, unknown>): GenuiNode[] {
  if (!Object.keys(hints).length || !nodes.length) return nodes
  if (nodes.length === 1) return [{ ...nodes[0]!, ...hints } as GenuiNode]
  return [{ type: 'col', gap: 10, items: nodes, ...hints } as GenuiNode]
}

function hydrateBindDirective(
  node: Record<string, unknown>,
  snapshot: PresentationSnapshot,
  opts: CompileGenuiOptions,
  pathKey: string,
): GenuiNode[] {
  const { t, compact, selectedId } = opts
  const hints = layoutHints(node)
  const kind = node.$bind
  if (kind === 'records_table') {
    const built = buildRecordsTableSection(snapshot, t, {
      idPrefix: `b-${pathKey}`,
      title: typeof node.title === 'string' ? node.title : undefined,
      columns: Array.isArray(node.columns) ? node.columns.filter((c): c is string => typeof c === 'string') : undefined,
      filterId: typeof node.filterId === 'string' ? node.filterId : undefined,
      filterable: typeof node.filterable === 'boolean' ? node.filterable : undefined,
      expandable: typeof node.expandable === 'boolean' ? node.expandable : undefined,
      wrap: typeof node.wrap === 'boolean' ? node.wrap : undefined,
      selectedId,
    })
    return applyHints(built, hints)
  }
  if (kind === 'records_cards') {
    const built = buildRecordsCardsNode(snapshot, t, {
      layout: node.layout === 'grid' ? 'grid' : 'carousel',
      cols: typeof node.cols === 'number' ? node.cols : undefined,
      limit: typeof node.limit === 'number' ? node.limit : undefined,
      compact,
      selectedId,
    })
    return built ? applyHints([built], hints) : []
  }
  if (kind === 'records_choices') {
    const built = buildRecordsChoicesNode(snapshot, t, {
      title: typeof node.title === 'string' ? node.title : undefined,
      prompt: typeof node.prompt === 'string' ? node.prompt : undefined,
      mode: node.mode === 'multi' ? 'multi' : 'single',
      submitLabel: typeof node.submitLabel === 'string' ? node.submitLabel : undefined,
      recommendedIndex: typeof node.recommendedIndex === 'number' ? node.recommendedIndex : undefined,
      limit: typeof node.limit === 'number' ? node.limit : undefined,
    })
    return built ? applyHints([built], hints) : []
  }
  if (kind === 'records_chart') {
    const data = aggregateChartData(snapshot, {
      source: 'records',
      groupBy: node.groupBy === 'tag' || node.groupBy === 'meta' ? node.groupBy : 'type',
      metaKey: typeof node.metaKey === 'string' ? node.metaKey : undefined,
      limit: typeof node.limit === 'number' ? node.limit : undefined,
    })
    if (!data.length) return []
    const chartKind = node.kind === 'donut' || node.kind === 'line' ? node.kind : 'bars'
    const chart: GenuiNode = {
      type: 'chart',
      kind: chartKind,
      palette: CHART_PALETTE,
      ...(node.horizontal === true ? { horizontal: true } : {}),
      data: data.map(p => ({ label: plain(p.label), value: p.value })),
    }
    const wrapped: GenuiNode = typeof node.title === 'string' && node.title.trim()
      ? { type: 'card', title: plain(node.title), flat: true, items: [chart] }
      : chart
    return applyHints([wrapped], hints)
  }
  if (kind === 'doc_table') {
    const block = documentBlocksOf(snapshot, 'table')[typeof node.index === 'number' ? node.index : 0]
    if (!block) return []
    return applyHints(buildDocTableSection(block, t, {
      idPrefix: `dt-${pathKey}`,
      title: typeof node.title === 'string' ? node.title : undefined,
      filterId: typeof node.filterId === 'string' ? node.filterId : undefined,
      filterable: typeof node.filterable === 'boolean' ? node.filterable : undefined,
    }), hints)
  }
  if (kind === 'doc_fields') {
    const blocks = documentBlocksOf(snapshot, 'fields')
    const chosen = typeof node.index === 'number' ? [blocks[node.index]].filter((b): b is Extract<PageBlock, { kind: 'fields' }> => !!b) : blocks
    const built = chosen.map(b => buildFieldsCard(b, t, chosen.length === 1 && typeof node.title === 'string' ? node.title : undefined)).filter((n): n is GenuiNode => !!n)
    return applyHints(built, hints)
  }
  if (kind === 'doc_list') {
    const blocks = documentBlocksOf(snapshot, 'list')
    const chosen = typeof node.index === 'number' ? [blocks[node.index]].filter((b): b is Extract<PageBlock, { kind: 'list' }> => !!b) : blocks
    const built = chosen.map(b => buildListCard(b, t, chosen.length === 1 && typeof node.title === 'string' ? node.title : undefined)).filter((n): n is GenuiNode => !!n)
    return applyHints(built, hints)
  }
  if (kind === 'doc_text') {
    const blocks = documentBlocksOf(snapshot, 'text')
    const chosen = typeof node.index === 'number' ? [blocks[node.index]].filter((b): b is Extract<PageBlock, { kind: 'text' }> => !!b) : blocks
    const built = chosen.map(b => buildTextCard(b, chosen.length === 1 && typeof node.title === 'string' ? node.title : undefined)).filter((n): n is GenuiNode => !!n)
    return applyHints(built, hints)
  }
  if (kind === 'page_search') {
    const built = buildPageSearchNode(snapshot, t, {
      idPrefix: pathKey,
      ref: typeof node.ref === 'string' ? node.ref : undefined,
      placeholder: typeof node.placeholder === 'string' ? node.placeholder : undefined,
      submitLabel: typeof node.submitLabel === 'string' ? node.submitLabel : undefined,
    })
    return built ? applyHints([built], hints) : []
  }
  if (kind === 'page_actions') {
    const refs = Array.isArray(node.refs) ? node.refs.filter((r): r is string => typeof r === 'string') : undefined
    const includeApproval = node.includeApproval !== false
    const list = refs
      ? refs.map(ref => snapshot.controls.find(c => c.ref === ref)).filter((c): c is PresentationControl => !!c)
      : snapshot.controls.filter(c => c.canClick || (includeApproval && !!c.approval?.includes('click')))
    const limit = typeof node.limit === 'number' ? Math.max(1, Math.min(node.limit, 12)) : 8
    const built = buildControlsBar(list.slice(0, limit), t, typeof node.title === 'string' ? node.title : undefined)
    return built ? applyHints([built], hints) : []
  }
  if (kind === 'gaps') {
    const built = buildGapsNode(snapshot, t)
    return built ? applyHints([built], hints) : []
  }
  if (kind === 'executions') {
    return applyHints(buildExecutionsNodes(snapshot, t, typeof node.title === 'string' ? node.title : undefined), hints)
  }
  return []
}

function hydrateOpenNode(
  raw: unknown,
  snapshot: PresentationSnapshot,
  opts: CompileGenuiOptions,
  pathKey: string,
): GenuiNode[] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return []
  const node = raw as Record<string, unknown>
  if (typeof node.$bind === 'string') return hydrateBindDirective(node, snapshot, opts, pathKey)

  const out: Record<string, unknown> = { ...node }
  if ((out.type === 'button' || out.type === 'submit') && typeof out.action === 'string' && out.action.startsWith('control:')) {
    const domControl = snapshot.controls.find(c => c.ref === (out.action as string).slice('control:'.length))
    if (domControl) {
      out.label = plain(domControl.label.slice(0, 48)) + (domControl.highRisk ? ` · ${opts.t('approvalActionHint')}` : '')
      if (domControl.highRisk) out.tone = 'danger'
    }
  }
  if (out.type === 'entity-card' && Array.isArray(out.actions)) {
    out.actions = out.actions.map(entry => {
      if (!entry || typeof entry !== 'object') return entry
      const rec = entry as Record<string, unknown>
      if (typeof rec.action === 'string' && rec.action.startsWith('control:')) {
        const domControl = snapshot.controls.find(c => c.ref === (rec.action as string).slice('control:'.length))
        if (domControl) {
          return {
            ...rec,
            label: plain(domControl.label.slice(0, 48)) + (domControl.highRisk ? ` · ${opts.t('approvalActionHint')}` : ''),
            ...(domControl.highRisk ? { tone: 'danger' } : {}),
          }
        }
      }
      return entry
    })
  }
  if (out.type === 'submit' && typeof out.action === 'string' && /^(search|fill|select-option):/.test(out.action)
      && Array.isArray(out.groups) && out.groups.length === 1 && typeof out.groups[0] === 'string') {
    out.action += ':' + out.groups[0]
  }
  if (out.value && typeof out.value === 'object' && !Array.isArray(out.value) && (out.value as Record<string, unknown>).$bind === 'metric') {
    const parsed = MetricBind.safeParse((out.value as Record<string, unknown>).bind)
    out.value = parsed.success ? plain(metricValue(snapshot, parsed.data, opts.t)) : '—'
  }
  if (out.type === 'chart' && !Array.isArray(out.palette)) {
    out.palette = CHART_PALETTE
  }
  if (out.type === 'grid' && typeof out.cols === 'number' && opts.compact && out.cols > 2) {
    out.cols = 2
  }
  if (Array.isArray(out.items)) {
    if (out.type === 'accordion') {
      out.items = out.items.flatMap((entry, idx) => {
        if (!entry || typeof entry !== 'object') return []
        const rec = entry as Record<string, unknown>
        if (typeof rec.title !== 'string' || !Array.isArray(rec.items)) return []
        const children = rec.items.flatMap((c, cIdx) => hydrateOpenNode(c, snapshot, opts, `${pathKey}-a${idx}-${cIdx}`))
        return children.length ? [{ title: rec.title, items: children }] : []
      })
    } else if (out.type === 'list') {
      out.items = out.items.flatMap((entry, idx) => {
        if (entry && typeof entry === 'object' && ('$bind' in entry || 'type' in entry)) {
          return hydrateOpenNode(entry, snapshot, opts, `${pathKey}-l${idx}`)
        }
        return [entry]
      })
    } else if (['row', 'col', 'grid', 'card', 'carousel'].includes(String(out.type))) {
      out.items = out.items.flatMap((c, idx) => hydrateOpenNode(c, snapshot, opts, `${pathKey}-${idx}`))
    }
  }
  if (out.type === 'tabs' && Array.isArray(out.tabs)) {
    out.tabs = out.tabs.flatMap((entry, idx) => {
      if (!entry || typeof entry !== 'object') return []
      const rec = entry as Record<string, unknown>
      if (typeof rec.label !== 'string' || !Array.isArray(rec.items)) return []
      const children = rec.items.flatMap((c, cIdx) => hydrateOpenNode(c, snapshot, opts, `${pathKey}-t${idx}-${cIdx}`))
      return children.length ? [{ label: rec.label, items: children }] : []
    })
  }
  if (out.type === 'table' && Array.isArray(out.details)) {
    out.details = out.details.map((entry, idx) => {
      if (!Array.isArray(entry)) return null
      const children = entry.flatMap((c, cIdx) => hydrateOpenNode(c, snapshot, opts, `${pathKey}-d${idx}-${cIdx}`))
      return children.length ? children : null
    })
  }
  // Defensive runtime guards so neither empty $bind expansions nor historical pre-fix snapshots can trip ErrorBoundary.
  if (out.type === 'keyvalue' && !Array.isArray(out.pairs)) {
    const fallback = Array.isArray(out.items) ? out.items : Array.isArray(out.fields) ? out.fields : []
    const pairs = fallback.flatMap(entry => {
      if (!entry || typeof entry !== 'object') return []
      const rec = entry as Record<string, unknown>
      const k = typeof rec.key === 'string' ? rec.key : typeof rec.label === 'string' ? rec.label : typeof rec.name === 'string' ? rec.name : ''
      const v = rec.value !== undefined && rec.value !== null ? String(rec.value) : '—'
      return k ? [{ key: plain(k), value: plain(v) }] : []
    })
    if (!pairs.length) return []
    out.pairs = pairs; delete out.items; delete out.fields
  }
  if (out.type === 'keyvalue' && (!Array.isArray(out.pairs) || !out.pairs.length)) return []
  if (out.type === 'steps' && (!Array.isArray(out.steps) || !out.steps.length)) return []
  if (out.type === 'tabs' && (!Array.isArray(out.tabs) || !out.tabs.length)) return []
  if (out.type === 'table' && (!Array.isArray(out.columns) || !out.columns.length || !Array.isArray(out.rows))) return []
  if (out.type === 'chart' && (!Array.isArray(out.data) || !out.data.length)) return []
  if (out.type === 'blocks' && (!Array.isArray(out.rows) || !out.rows.length)) return []
  if (['row', 'col', 'grid', 'card', 'carousel', 'accordion', 'list', 'timeline', 'choices', 'breadcrumb'].includes(String(out.type))
    && (!Array.isArray(out.items) || !out.items.length)) return []
  if (['segmented-control', 'select', 'radio'].includes(String(out.type))
    && (!Array.isArray(out.options) || !out.options.length)) return []
  if ((out.type === 'text' || out.type === 'callout') && (typeof out.content !== 'string' || !out.content.trim())) return []
  return [out as unknown as GenuiNode]
}

function compileOpenSpec(snapshot: PresentationSnapshot, opts: CompileGenuiOptions): GenuiSpec | undefined {
  const open = snapshot.spec!
  const items: GenuiNode[] = []
  if (snapshot.summary) {
    items.push({ type: 'text', size: 'muted', content: plain(snapshot.summary) })
  }
  open.items.forEach((raw, idx) => {
    items.push(...hydrateOpenNode(raw, snapshot, opts, `o${idx}`))
  })
  if (!items.length) return undefined
  const computed = open.computed?.map(entry => ({
    id: entry.id,
    expr: entry.expr,
    ...(entry.format ? {
      format: {
        ...(entry.format.locale !== undefined ? { locale: entry.format.locale } : {}),
        ...(entry.format.style !== undefined ? { style: entry.format.style } : {}),
        ...(entry.format.currency !== undefined ? { currency: entry.format.currency } : {}),
        ...(entry.format.minimumFractionDigits !== undefined ? { minimumFractionDigits: entry.format.minimumFractionDigits } : {}),
        ...(entry.format.maximumFractionDigits !== undefined ? { maximumFractionDigits: entry.format.maximumFractionDigits } : {}),
      },
    } : {}),
  }))
  return {
    gap: open.gap ?? 14,
    ...(computed?.length ? { computed } : {}),
    items,
  }
}

function compileLeafSection(
  section: BlueprintLeafSection,
  snapshot: PresentationSnapshot,
  opts: CompileGenuiOptions,
  indexKey: string,
): GenuiNode[] {
  const { t, compact = false } = opts
  switch (section.kind) {
    case 'hero': {
      const value = section.bind ? metricValue(snapshot, section.bind, t) : undefined
      return [{
        type: 'hero',
        title: plain(section.title || snapshot.title),
        ...(section.subtitle ? { subtitle: plain(section.subtitle) } : {}),
        ...(section.label ? { label: plain(section.label) } : {}),
        ...(value !== undefined ? { value: plain(value) } : {}),
        ...(section.tone ? { tone: section.tone } : {}),
      }]
    }
    case 'stats': {
      const cols = Math.min(section.items.length, compact ? 2 : 3)
      return [{
        type: 'grid',
        cols: Math.max(1, cols),
        items: section.items.map(item => ({
          type: 'stat',
          label: plain(item.label),
          value: plain(metricValue(snapshot, item.bind, t)),
        })),
      }]
    }
    case 'chart': {
      const data = aggregateChartData(snapshot, {
        source: section.source,
        groupBy: section.groupBy,
        metaKey: section.metaKey,
        tableIndex: section.tableIndex,
        labelColumn: section.labelColumn,
        valueColumn: section.valueColumn,
        limit: section.limit,
      })
      if (!data.length) return []
      const chart: GenuiNode = {
        type: 'chart',
        kind: section.chartKind,
        palette: CHART_PALETTE,
        data: data.map(point => ({ label: plain(point.label), value: point.value })),
        ...(section.horizontal ? { horizontal: true } : {}),
      }
      return [{ type: 'card', title: plain(section.title || t('distribution')), flat: true, items: [chart] }]
    }
    case 'table': {
      if (section.source === 'doc_table') {
        const block = documentBlocksOf(snapshot, 'table')[section.tableIndex ?? 0]
        return block ? buildDocTableSection(block, t, { idPrefix: `dt-${indexKey}`, title: section.title, filterable: section.filterable, wrap: section.wrap }) : []
      }
      return buildRecordsTableSection(snapshot, t, {
        idPrefix: `rt-${indexKey}`,
        title: section.title,
        columns: section.columns,
        filterable: section.filterable,
        expandable: section.expandable,
        wrap: section.wrap,
        selectedId: opts.selectedId,
      })
    }
    case 'records':
      return buildRecordsTableSection(snapshot, t, { idPrefix: `rec-${indexKey}`, title: section.title, selectedId: opts.selectedId })
    case 'fields': {
      const blocks = documentBlocksOf(snapshot, 'fields')
      const chosen = section.blockIndex !== undefined ? [blocks[section.blockIndex]].filter((b): b is Extract<PageBlock, { kind: 'fields' }> => !!b) : blocks
      return chosen.map(b => buildFieldsCard(b, t, chosen.length === 1 ? section.title : undefined)).filter((n): n is GenuiNode => !!n)
    }
    case 'list': {
      const blocks = documentBlocksOf(snapshot, 'list')
      const chosen = section.blockIndex !== undefined ? [blocks[section.blockIndex]].filter((b): b is Extract<PageBlock, { kind: 'list' }> => !!b) : blocks
      return chosen.map(b => buildListCard(b, t, chosen.length === 1 ? section.title : undefined)).filter((n): n is GenuiNode => !!n)
    }
    case 'text': {
      const blocks = documentBlocksOf(snapshot, 'text')
      const chosen = section.blockIndex !== undefined ? [blocks[section.blockIndex]].filter((b): b is Extract<PageBlock, { kind: 'text' }> => !!b) : blocks
      return chosen.map(b => buildTextCard(b, chosen.length === 1 ? section.title : undefined)).filter((n): n is GenuiNode => !!n)
    }
    case 'callout':
      return [{ type: 'callout', tone: section.tone, ...(section.title ? { title: plain(section.title) } : {}), content: plain(section.text) }]
    case 'gaps': {
      const node = buildGapsNode(snapshot, t)
      return node ? [node] : []
    }
    case 'actions': {
      const controls = section.refs.map(ref => snapshot.controls.find(c => c.ref === ref)).filter((c): c is PresentationControl => !!c)
      const bar = buildControlsBar(controls, t, section.title)
      return bar ? [bar] : []
    }
    case 'executions':
      return buildExecutionsNodes(snapshot, t, section.title)
  }
}

function compileBlueprint(snapshot: PresentationSnapshot, opts: CompileGenuiOptions): GenuiSpec {
  const items: GenuiNode[] = []
  if (snapshot.summary) {
    items.push({ type: 'text', size: 'muted', content: plain(snapshot.summary) })
  }
  const sections: readonly BlueprintSection[] = snapshot.blueprint?.sections ?? []
  sections.forEach((section, idx) => {
    if (section.kind === 'tabs') {
      const tabs = section.tabs
        .map((tab, tIdx) => ({
          label: plain(tab.label),
          items: tab.sections.flatMap((leaf, lIdx) => compileLeafSection(leaf, snapshot, opts, `${idx}-${tIdx}-${lIdx}`)),
        }))
        .filter(tab => tab.items.length > 0)
      if (tabs.length) items.push({ type: 'tabs', tabs })
    } else {
      items.push(...compileLeafSection(section, snapshot, opts, String(idx)))
    }
  })
  return { gap: 14, items }
}

/** Compiles open GenUI spec, declarative blueprint, or adaptive auto-layout from real DOM observations. */
export function compilePresentationToGenui(snapshot: PresentationSnapshot, opts: CompileGenuiOptions): GenuiSpec {
  if (snapshot.spec?.items.length) {
    const compiled = compileOpenSpec(snapshot, opts)
    if (compiled) return compiled
  }
  if (snapshot.blueprint?.sections.length) {
    return compileBlueprint(snapshot, opts)
  }

  const { t, compact = false, selectedId } = opts
  const items: GenuiNode[] = []
  if (snapshot.summary) {
    items.push({ type: 'text', size: 'muted', content: plain(snapshot.summary) })
  }

  if (snapshot.view === 'results' && snapshot.executions.length) {
    const completed = snapshot.executions.filter(r => r.status === 'completed').length
    const failed = snapshot.executions.filter(r => r.status === 'failed' || r.status === 'uncertain').length
    items.push({
      type: 'grid',
      cols: compact ? 2 : 3,
      items: [
        { type: 'stat', label: t('executionTotal'), value: String(snapshot.executions.length) },
        { type: 'stat', label: t('completed'), value: String(completed) },
        ...(failed ? [{ type: 'stat' as const, label: t('failed'), value: String(failed) }] : []),
      ],
    })
    items.push(...buildExecutionsNodes(snapshot, t))
    return { gap: 14, items }
  }

  if (!snapshot.records.length && snapshot.view !== 'details' && ['loading', 'empty'].includes(snapshot.recordsState ?? '')) {
    const search = buildPageSearchNode(snapshot, t, { idPrefix: 'auto' })
    if (search) items.push(search)
    items.push({ type: 'text', content: t(snapshot.recordsState === 'loading' ? 'loading' : 'noRows') })
    const actions = buildControlsBar(snapshot.controls, t)
    if (actions) items.push(actions)
    return { items }
  }
  if (snapshot.view === 'details' || (!snapshot.records.length && snapshot.document)) {
    const fieldBlocks = documentBlocksOf(snapshot, 'fields')
    const tableBlocks = documentBlocksOf(snapshot, 'table')
    const listBlocks = documentBlocksOf(snapshot, 'list')
    const textBlocks = documentBlocksOf(snapshot, 'text')
    const totalFields = fieldBlocks.reduce((sum, b) => sum + b.fields.length, 0)
    const stats: GenuiNode[] = []
    if (totalFields) stats.push({ type: 'stat', label: t('fieldsCount'), value: String(totalFields) })
    if (tableBlocks.length) stats.push({ type: 'stat', label: t('tablesCount'), value: String(tableBlocks.length) })
    const navCount = snapshot.controls.filter(c => c.canClick).length
    if (navCount) stats.push({ type: 'stat', label: t('pageActions'), value: String(navCount) })
    if (stats.length >= 2) {
      items.push({ type: 'grid', cols: Math.min(stats.length, compact ? 2 : 3), items: stats })
    }

    const fieldNodes = fieldBlocks.map(b => buildFieldsCard(b, t)).filter((n): n is GenuiNode => !!n)
    const tableNodes = tableBlocks.flatMap((b, i) => buildDocTableSection(b, t, { idPrefix: `doc-t-${i}` }))
    const contentNodes = [
      ...listBlocks.map(b => buildListCard(b, t)).filter((n): n is GenuiNode => !!n),
      ...textBlocks.map(b => buildTextCard(b)).filter((n): n is GenuiNode => !!n),
    ]

    const families = [
      ...(fieldNodes.length ? [{ label: t('fieldsTab'), items: fieldNodes }] : []),
      ...(tableNodes.length ? [{ label: t('tableTab'), items: tableNodes }] : []),
      ...(contentNodes.length ? [{ label: t('contentTab'), items: contentNodes }] : []),
    ]
    if (families.length >= 2) {
      items.push({ type: 'tabs', tabs: families })
    } else if (families.length === 1) {
      items.push(...families[0]!.items)
    }

    const gapsNode = buildGapsNode(snapshot, t)
    if (gapsNode) items.push(gapsNode)
    const actionsBar = buildControlsBar(snapshot.controls, t, t('pageActions'))
    if (actionsBar) items.push(actionsBar)
    if (!items.length) {
      items.push({ type: 'callout', tone: 'info', title: plain(snapshot.pageTitle || snapshot.title), content: t('partialPage') })
      items.push({ type: 'row', wrap: true, items: [{ type: 'button', label: t('openLivePage'), tone: 'primary', small: true, action: 'open-browser' }] })
    }
    return { gap: 14, items }
  }

  // Adaptive records workspace: collection cards use airy carousel/entity-cards; structured records use bento + segmented local view switching.
  if (snapshot.records.length) {
    const typeCounts = aggregateChartData(snapshot, { source: 'records', groupBy: 'type', limit: 8 })
    const tagCounts = typeCounts.length >= 2 ? [] : aggregateChartData(snapshot, { source: 'records', groupBy: 'tag', limit: 8 })
    const breakdown = typeCounts.length >= 2 ? typeCounts : tagCounts

    const total = resolveMetric(snapshot, { kind: 'records_count' })
    // Without a breakdown the count can sit alongside the table controls.
    const count: GenuiNode = { type: 'badge', label: t('totalRecords') + ' ' + total }
    const hasBreakdown = breakdown.length >= 2
    if (hasBreakdown) {
      items.push({
        type: 'grid', cols: compact ? 2 : 3, items: [
          { type: 'stat', label: t('totalRecords'), value: total },
          { type: 'stat', label: t('categories'), value: String(breakdown.length) },
          { type: 'stat', label: plain(breakdown[0]!.label), value: String(breakdown[0]!.value) },
        ],
      })
    }

    if (hasBreakdown && ['summary', 'dashboard', 'genui'].includes(snapshot.view)) {
      items.push({
        type: 'card',
        title: t('distribution'),
        flat: true,
        items: [{
          type: 'chart',
          kind: breakdown.length <= 5 ? 'donut' : 'bars',
          palette: CHART_PALETTE,
          horizontal: breakdown.length > 5,
          data: breakdown.map(point => ({ label: plain(point.label), value: point.value })),
        }],
      })
    }

    const liveSearch = buildPageSearchNode(snapshot, t, { idPrefix: 'auto' })
    if (liveSearch) items.push(liveSearch)

    const isCollection = snapshot.recordSource === 'collection'
    const modeId = 'lw_auto_view'
    const tableLabel = t('tableMode')
    const cardsLabel = t('cardsMode')
    const cardsNode = buildRecordsCardsNode(snapshot, t, { layout: 'carousel', compact, selectedId })
    const tableNodes = buildRecordsTableSection(snapshot, t, { idPrefix: 'auto-rec', selectedId })

    if (cardsNode && tableNodes.length) {
      const tableActive = { field: modeId, op: 'eq', value: tableLabel } as const
      const filter = tableNodes[0]?.type === 'input' ? tableNodes.shift() : undefined
      items.push({
        type: 'row', wrap: true,
        items: [
          { type: 'segmented-control', id: modeId,
            options: isCollection ? [cardsLabel, tableLabel] : [tableLabel, cardsLabel],
            value: isCollection ? cardsLabel : tableLabel },
          ...(!hasBreakdown ? [count] : []),
          ...(filter ? [{ ...filter, when: tableActive }] : []),
        ],
      })
      items.push({ type: 'col', gap: 10, when: tableActive, items: tableNodes })
      items.push({
        ...cardsNode,
        when: { field: modeId, op: 'eq', value: cardsLabel },
      } as GenuiNode)
    } else {
      if (!hasBreakdown) items.push(count)
      items.push(...(isCollection && cardsNode ? [cardsNode] : tableNodes))
    }
  }

  const actionsBar = buildControlsBar(
    snapshot.controls.filter(c => !snapshot.records.some(r => r.actions.some(a => a.ref === c.ref))),
    t,
  )
  if (actionsBar) items.push(actionsBar)

  if (!items.length) {
    items.push({ type: 'callout', tone: 'info', content: t('noRows') })
  }
  return { gap: 14, items }
}
